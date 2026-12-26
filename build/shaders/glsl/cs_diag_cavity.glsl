#[compute]
#version 450
layout(row_major) uniform;
layout(row_major) buffer;

#line 18 0
layout(std430, binding = 2) readonly buffer StructuredBuffer_float_t_0 {
    float _data[];
} u_ultra_0;

#line 19
layout(std430, binding = 3) buffer StructuredBuffer_float_t_1 {
    float _data[];
} outH_0;

#line 207 1
vec4 pack_multibounce_cavity_0(vec3 rho_in_0, float v_in_0, float beta_in_0)
{

#line 208
    const vec3 _S1 = vec3(0.0, 0.0, 0.0);

#line 208
    const vec3 _S2 = vec3(1.0, 1.0, 1.0);

#line 208
    vec3 rho_0 = clamp(rho_in_0, _S1, _S2);
    float V_0 = clamp(v_in_0, 0.0, 1.0);
    float beta_0 = clamp(beta_in_0, 0.0, 0.98000001907348633);
    if(V_0 == 0.0)
    {

#line 211
        return vec4(rho_0, 0.0);
    }
    float occ_0 = (1.0 - V_0) * beta_0;
    float _S3 = max(1.0 - max(rho_0.x, max(rho_0.y, rho_0.z)) * occ_0, V_0);



    return vec4(clamp(rho_0 * (_S3 / max(_S2 - rho_0 * occ_0, vec3(V_0, V_0, V_0))), _S1, rho_0), clamp(V_0 / _S3, V_0, 1.0));
}


#line 595 0
layout(local_size_x = 64, local_size_y = 1, local_size_z = 1) in;
void main()
{

#line 596
    uint i_0 = gl_GlobalInvocationID.x;
    if(i_0 >= 128U)
    {

#line 597
        return;
    }

#line 598
    uint _S4 = i_0 * 8U;


    vec4 res_0 = pack_multibounce_cavity_0(vec3(u_ultra_0._data[uint(_S4)], u_ultra_0._data[uint(_S4 + 1U)], u_ultra_0._data[uint(_S4 + 2U)]), u_ultra_0._data[uint(_S4 + 3U)], u_ultra_0._data[uint(_S4 + 4U)]);
    uint _S5 = i_0 * 4U;

#line 602
    outH_0._data[uint(_S5)] = res_0.x;
    outH_0._data[uint(_S5 + 1U)] = res_0.y;
    outH_0._data[uint(_S5 + 2U)] = res_0.z;
    outH_0._data[uint(_S5 + 3U)] = res_0.w;
    return;
}

