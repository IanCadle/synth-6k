struct DetailPackCfg_std140_0
{
    @align(16) dims_0 : vec4<u32>,
    @align(16) params_0 : vec4<f32>,
};

@binding(0) @group(0) var<uniform> u_dp_0 : DetailPackCfg_std140_0;
@binding(1) @group(0) var dpS0_0 : texture_2d<f32>;

@binding(2) @group(0) var dpS1_0 : texture_2d<f32>;

@binding(3) @group(0) var<storage, read_write> dpOutScalarBuf_0 : array<u32>;

@compute
@workgroup_size(8, 8, 1)
fn cs_detail_pack_scalar_buf(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var srcH_0 : u32 = u_dp_0.dims_0.y;
    var strideU32_0 : u32 = u_dp_0.dims_0.z;
    var mode_0 : u32 = u_dp_0.dims_0.w;
    var _S1 : u32 = gid_0.x;
    var _S2 : bool;
    if((_S1 >= (u_dp_0.dims_0.x)))
    {
        _S2 = true;
    }
    else
    {
        _S2 = ((gid_0.y) >= srcH_0);
    }
    if(_S2)
    {
        return;
    }
    var _S3 : u32 = gid_0.y;
    var _S4 : vec3<i32> = vec3<i32>(i32(_S1), i32(_S3), i32(0));
    const _S5 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
    const _S6 : vec4<f32> = vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f);
    var a_0 : vec4<f32> = clamp((textureLoad((dpS0_0), ((_S4)).xy, ((_S4)).z)), _S5, _S6);
    var n_0 : vec4<f32> = clamp((textureLoad((dpS1_0), ((_S4)).xy, ((_S4)).z)), _S5, _S6);
    var v_0 : vec4<f32>;
    if(mode_0 == u32(0))
    {
        v_0 = vec4<f32>(a_0.w, n_0.z, n_0.w, dot(a_0.xyz, vec3<f32>(0.29899999499320984f, 0.58700001239776611f, 0.11400000005960464f)));
    }
    else
    {
        if(mode_0 == u32(2))
        {
            v_0 = vec4<f32>(n_0.x, n_0.y, a_0.w, n_0.z);
        }
        else
        {
            v_0 = vec4<f32>(n_0.x, n_0.y, a_0.w, n_0.w);
        }
    }
    dpOutScalarBuf_0[_S3 * strideU32_0 + _S1] = (((((u32(clamp(round(v_0.x * 255.0f), 0.0f, 255.0f)) | (((u32(clamp(round(v_0.y * 255.0f), 0.0f, 255.0f)) << (u32(8))))))) | (((u32(clamp(round(v_0.z * 255.0f), 0.0f, 255.0f)) << (u32(16))))))) | (((u32(clamp(round(v_0.w * 255.0f), 0.0f, 255.0f)) << (u32(24))))));
    return;
}

