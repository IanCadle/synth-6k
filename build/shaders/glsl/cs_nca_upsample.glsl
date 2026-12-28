#[compute]
#version 450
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

#line 41
layout(std430, binding = 1) readonly buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} u_weights_0;

#line 42
layout(binding = 2)
uniform texture2DArray srcState_0;


#line 43
layout(binding = 3)
uniform sampler wrapSmp_0;


#line 44
layout(rgba16f)
writeonly
layout(binding = 4)
uniform image2DArray dstState_0;


#line 61
float pick_f4_0(vec4 v_0, uint idx_0)
{

#line 62
    if(idx_0 == 1U)
    {

#line 62
        return v_0.y;
    }

#line 63
    if(idx_0 == 2U)
    {

#line 63
        return v_0.z;
    }

#line 64
    if(idx_0 == 3U)
    {

#line 64
        return v_0.w;
    }

#line 65
    return v_0.x;
}

float nca_anchor_gain_0(uint level_0)
{

#line 69
    uint _S1 = min(level_0, 7U);

#line 69
    vec4 g_0;
    if(_S1 < 4U)
    {

#line 70
        g_0 = u_weights_0._data[uint(36U)];

#line 70
    }
    else
    {

#line 70
        g_0 = u_weights_0._data[uint(37U)];

#line 70
    }
    return pick_f4_0(g_0, _S1 & 3U);
}


#line 53
float nca_u11_0(uint gx_0, uint gy_0, uint ch_0, uint level_1, uint seed_0)
{

#line 54
    uint h_0 = ((gx_0 * 2654435761U) ^ (gy_0 * 2246822519U)) ^ ((ch_0 + level_1 * 37U + seed_0 * 131U) * 3266489917U);
    uint h_1 = (h_0 ^ (h_0 >> 15U)) * 739982445U;
    uint h_2 = (h_1 ^ (h_1 >> 12U)) * 695872825U;

    return float((h_2 ^ (h_2 >> 15U)) & 65535U) / 32767.5 - 1.0;
}


#line 86
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 87
    uint W_0 = u_cfg_0.dims_0.x;

#line 87
    bool _S2;
    if((gl_GlobalInvocationID.x) >= W_0)
    {

#line 88
        _S2 = true;

#line 88
    }
    else
    {

#line 88
        _S2 = (gl_GlobalInvocationID.y) >= W_0;

#line 88
    }

#line 88
    if(_S2)
    {

#line 88
        return;
    }

#line 89
    uint level_2 = u_cfg_0.dims_0.z;
    uint seed_1 = u_cfg_0.flags_0.y;
    bool _S3 = (u_cfg_0.flags_0.z) != 0U;

#line 91
    float _S4;
    if((u_cfg_0.aux_0.w) > 0.0)
    {

#line 92
        _S4 = u_cfg_0.aux_0.w;

#line 92
    }
    else
    {

#line 92
        _S4 = 1.0;

#line 92
    }

#line 92
    int fullW_0;

    if((u_cfg_0.tile_0.z) > 0)
    {

#line 94
        fullW_0 = u_cfg_0.tile_0.z;

#line 94
    }
    else
    {

#line 94
        fullW_0 = int(W_0);

#line 94
    }
    int _S5 = (int(gl_GlobalInvocationID.x) + u_cfg_0.tile_0.x) % fullW_0;

#line 95
    int gx_i_0 = (_S5 + fullW_0) % fullW_0;
    int _S6 = (int(gl_GlobalInvocationID.y) + u_cfg_0.tile_0.y) % fullW_0;

#line 96
    int gy_i_0 = (_S6 + fullW_0) % fullW_0;
    uint gx_1 = uint(gx_i_0);
    uint gy_1 = uint(gy_i_0);

#line 98
    vec2 uv_0;


    if((u_cfg_0.tile_0.w) > 0)
    {

#line 101
        uv_0 = (vec2(gl_GlobalInvocationID.xy) + vec2(0.5, 0.5) + vec2(u_cfg_0.aux_0.y, u_cfg_0.aux_0.z)) / float(u_cfg_0.tile_0.w);

#line 101
    }
    else
    {

#line 101
        uv_0 = (vec2(float(gx_1), float(gy_1)) + 0.5) / float(fullW_0);

#line 101
    }

#line 111
    float aGain_0 = nca_anchor_gain_0(level_2);
    const vec4 _S7 = vec4(0.0, 0.0, 0.0, 0.0);

#line 112
    vec4 anchor3_0 = _S7;

#line 112
    uint g_1;
    if(aGain_0 > 9.9999997473787516e-06)
    {

        float _S8 = float(fullW_0);

#line 116
        float _S9 = (float(gx_1) + 0.5) / _S8 + (0.5 + 0.5 * nca_u11_0(0U, 0U, 91U, 0U, seed_1));
        float _S10 = (float(gy_1) + 0.5) / _S8 + (0.5 + 0.5 * nca_u11_0(0U, 0U, 97U, 0U, seed_1));
        float _S11 = _S8 * 0.49000000953674316;

#line 118
        g_1 = 0U;

        for(;;)
        {

#line 120
            if(g_1 < 3U)
            {
            }
            else
            {

#line 120
                break;
            }

#line 121
            vec4 hA_0 = u_weights_0._data[uint(38U + g_1)];
            float _S12 = hA_0.z;

#line 122
            if(_S12 > 9.9999997473787516e-06)
            {

#line 122
                if((abs(hA_0.x)) > 0.5)
                {

#line 122
                    _S2 = true;

#line 122
                }
                else
                {

#line 122
                    _S2 = (abs(hA_0.y)) > 0.5;

#line 122
                }

#line 122
            }
            else
            {

#line 122
                _S2 = false;

#line 122
            }

#line 122
            bool _S13;

#line 122
            if(_S2)
            {

#line 122
                _S13 = (abs(hA_0.x)) < _S11;

#line 122
            }
            else
            {

#line 122
                _S13 = false;

#line 122
            }

#line 122
            bool _S14;

#line 122
            if(_S13)
            {

#line 122
                _S14 = (abs(hA_0.y)) < _S11;

#line 122
            }
            else
            {

#line 122
                _S14 = false;

#line 122
            }

#line 122
            if(_S14)
            {

#line 123
                float ph_0 = 6.2831854820251465 * (hA_0.x * _S9 + hA_0.y * _S10) + hA_0.w;
                float sc_0 = aGain_0 * _S12;
                anchor3_0[0] = anchor3_0[0] + sc_0 * cos(ph_0);
                anchor3_0[1] = anchor3_0[1] + sc_0 * sin(ph_0);

#line 122
            }

#line 128
            vec4 hB_0 = u_weights_0._data[uint(41U + g_1)];
            float _S15 = hB_0.z;

#line 129
            bool _S16;

#line 129
            if(_S15 > 9.9999997473787516e-06)
            {

#line 129
                if((abs(hB_0.x)) > 0.5)
                {

#line 129
                    _S16 = true;

#line 129
                }
                else
                {

#line 129
                    _S16 = (abs(hB_0.y)) > 0.5;

#line 129
                }

#line 129
            }
            else
            {

#line 129
                _S16 = false;

#line 129
            }

#line 129
            bool _S17;

#line 129
            if(_S16)
            {

#line 129
                _S17 = (abs(hB_0.x)) < _S11;

#line 129
            }
            else
            {

#line 129
                _S17 = false;

#line 129
            }

#line 129
            bool _S18;

#line 129
            if(_S17)
            {

#line 129
                _S18 = (abs(hB_0.y)) < _S11;

#line 129
            }
            else
            {

#line 129
                _S18 = false;

#line 129
            }

#line 129
            if(_S18)
            {

#line 130
                float ph_1 = 6.2831854820251465 * (hB_0.x * _S9 + hB_0.y * _S10) + hB_0.w;
                float sc_1 = aGain_0 * _S15;
                anchor3_0[2] = anchor3_0[2] + sc_1 * cos(ph_1);
                anchor3_0[3] = anchor3_0[3] + sc_1 * sin(ph_1);

#line 129
            }

#line 120
            g_1 = g_1 + 1U;

#line 120
        }

#line 113
    }

#line 138
    uint _S19 = 4U + min(level_2, 7U) * 4U;

#line 138
    g_1 = 0U;
    for(;;)
    {

#line 139
        if(g_1 < 4U)
        {
        }
        else
        {

#line 139
            break;
        }

#line 139
        vec4 base_0;
        if(_S3)
        {

#line 140
            base_0 = (textureLod(sampler2DArray(srcState_0,wrapSmp_0), (vec3(uv_0, float(g_1))), (0.0)));

#line 140
        }
        else
        {

#line 140
            base_0 = _S7;

#line 140
        }
        vec4 ns_0 = u_weights_0._data[uint(_S19 + g_1)] * _S4;
        uint c0_0 = g_1 * 4U;
        vec4 n_0 = vec4(ns_0.x * nca_u11_0(gx_1, gy_1, c0_0, level_2, seed_1), ns_0.y * nca_u11_0(gx_1, gy_1, c0_0 + 1U, level_2, seed_1), ns_0.z * nca_u11_0(gx_1, gy_1, c0_0 + 2U, level_2, seed_1), ns_0.w * nca_u11_0(gx_1, gy_1, c0_0 + 3U, level_2, seed_1));

#line 143
        vec4 add_0;

#line 149
        if(g_1 == 3U)
        {

#line 149
            add_0 = n_0 + anchor3_0;

#line 149
        }
        else
        {

#line 149
            add_0 = n_0;

#line 149
        }
        imageStore((dstState_0), (ivec3(uvec3(gl_GlobalInvocationID.xy, g_1))), clamp(base_0 + add_0, vec4(-4.0, -4.0, -4.0, -4.0), vec4(4.0, 4.0, 4.0, 4.0)));

#line 139
        g_1 = g_1 + 1U;

#line 139
    }

#line 152
    return;
}

