#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;

#line 9 0
struct NtcCfg_0
{
    uvec4 dims_0;
    uvec4 flags_0;
    vec4 aux_0;
    ivec4 tile_0;
};


#line 36
layout(binding = 0)
layout(std140) uniform block_NtcCfg_0
{
    uvec4 dims_0;
    uvec4 flags_0;
    vec4 aux_0;
    ivec4 tile_0;
}u_cfg_0;

#line 38
layout(binding = 2)
uniform texture2DArray texG0_0;


#line 39
layout(binding = 3)
uniform texture2DArray texG1_0;


#line 40
layout(binding = 4)
uniform sampler smp_0;


#line 37
layout(std430, binding = 1) readonly buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} u_ntc_0;

layout(rgba16f)
writeonly
layout(binding = 5)
uniform image2DArray dstState_0;


#line 71
float ntc_u11_0(uint gx_0, uint gy_0, uint ch_0, uint level_0, uint seed_0)
{

#line 72
    uint h_0 = ((gx_0 * 2654435761U) ^ (gy_0 * 2246822519U)) ^ ((ch_0 + level_0 * 37U + seed_0 * 131U) * 3266489917U);
    uint h_1 = (h_0 ^ (h_0 >> 15U)) * 739982445U;
    uint h_2 = (h_1 ^ (h_1 >> 12U)) * 695872825U;

    return float((h_2 ^ (h_2 >> 15U)) & 65535U) / 32767.5 - 1.0;
}


#line 233
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 234
    uint W_0 = u_cfg_0.dims_0.x;
    uint H_0 = u_cfg_0.dims_0.y;

#line 235
    bool _S1;
    if((gl_GlobalInvocationID.x) >= W_0)
    {

#line 236
        _S1 = true;

#line 236
    }
    else
    {

#line 236
        _S1 = (gl_GlobalInvocationID.y) >= H_0;

#line 236
    }

#line 236
    if(_S1)
    {

#line 236
        return;
    }
    uint _S2 = min(u_cfg_0.dims_0.z, 7U);
    uint _S3 = u_cfg_0.dims_0.w;
    bool _S4 = (u_cfg_0.flags_0.x) != 0U;
    bool borderClamp_0 = (u_cfg_0.flags_0.y) != 0U;
    int fullW_0 = int(max(u_cfg_0.flags_0.z, W_0));
    int fullH_0 = int(max(u_cfg_0.flags_0.w, H_0));
    float _S5 = u_cfg_0.aux_0.x;

    int gx_i_0 = int(gl_GlobalInvocationID.x) + u_cfg_0.tile_0.x;
    int gy_i_0 = int(gl_GlobalInvocationID.y) + u_cfg_0.tile_0.y;

#line 247
    uint gx_1;

    if(borderClamp_0)
    {

#line 249
        gx_1 = uint(clamp(gx_i_0, 0, fullW_0 - 1));

#line 249
    }
    else
    {

#line 250
        int _S6 = gx_i_0 % fullW_0;

#line 250
        int _S7 = (_S6 + fullW_0) % fullW_0;

#line 250
        gx_1 = uint(_S7);

#line 249
    }

#line 249
    uint gy_1;


    if(borderClamp_0)
    {

#line 252
        gy_1 = uint(clamp(gy_i_0, 0, fullH_0 - 1));

#line 252
    }
    else
    {

#line 253
        int _S8 = gy_i_0 % fullH_0;

#line 253
        int _S9 = (_S8 + fullH_0) % fullH_0;

#line 253
        gy_1 = uint(_S9);

#line 252
    }

#line 252
    vec2 uv_0;



    if((u_cfg_0.aux_0.w) > 0.0)
    {

#line 256
        uv_0 = (vec2(gl_GlobalInvocationID.xy) + vec2(0.50019997358322144, 0.50019997358322144) + vec2(u_cfg_0.aux_0.y, u_cfg_0.aux_0.z)) / u_cfg_0.aux_0.w;

#line 256
    }
    else
    {

#line 256
        uv_0 = (vec2(float(gx_1), float(gy_1)) + 0.50019997358322144) / vec2(float(fullW_0), float(fullH_0));

#line 256
    }

#line 262
    uint _S10 = 4U + _S2 * 4U;
    uvec2 _S11 = uvec2(uint(int(gl_GlobalInvocationID.x) + u_cfg_0.tile_0.z), uint(int(gl_GlobalInvocationID.y) + u_cfg_0.tile_0.w));
    const vec4 _S12 = vec4(-4.0, -4.0, -4.0, -4.0);
    const vec4 _S13 = vec4(4.0, 4.0, 4.0, 4.0);

#line 265
    uint g_0 = 0U;

    for(;;)
    {

#line 267
        if(g_0 < 4U)
        {
        }
        else
        {

#line 267
            break;
        }

#line 268
        ivec4 _S14 = ivec4(int(gl_GlobalInvocationID.x), int(gl_GlobalInvocationID.y), int(g_0), 0);

#line 268
        vec4 base_0 = (texelFetch((texG0_0), ((_S14)).xyz, ((_S14)).w));

#line 268
        vec4 prev_0;
        if(_S4)
        {

#line 269
            prev_0 = (textureLod(sampler2DArray(texG1_0,smp_0), (vec3(uv_0, float(g_0))), (0.0)));

#line 269
        }
        else
        {

#line 269
            prev_0 = vec4(0.0, 0.0, 0.0, 0.0);

#line 269
        }
        vec4 ns_0 = u_ntc_0._data[uint(_S10 + g_0)] * _S5;
        uint c0_0 = g_0 * 4U;

#line 278
        imageStore((dstState_0), (ivec3(uvec3(_S11, g_0))), clamp(base_0 + prev_0 + vec4(ns_0.x * ntc_u11_0(gx_1, gy_1, c0_0, _S2, _S3), ns_0.y * ntc_u11_0(gx_1, gy_1, c0_0 + 1U, _S2, _S3), ns_0.z * ntc_u11_0(gx_1, gy_1, c0_0 + 2U, _S2, _S3), ns_0.w * ntc_u11_0(gx_1, gy_1, c0_0 + 3U, _S2, _S3)), _S12, _S13));

#line 267
        g_0 = g_0 + 1U;

#line 267
    }

#line 280
    return;
}

