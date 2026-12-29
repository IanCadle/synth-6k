struct DetailPackCfg_std140_0
{
    @align(16) dims_0 : vec4<u32>,
    @align(16) params_0 : vec4<f32>,
};

@binding(0) @group(0) var<uniform> u_dp_0 : DetailPackCfg_std140_0;
@binding(1) @group(0) var dpSrc1_0 : texture_2d<f32>;

@binding(2) @group(0) var dpRescaleDst_0 : texture_storage_2d<rgba8unorm, write>;

@compute
@workgroup_size(8, 8, 1)
fn cs_rescale_normal_range(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var srcH_0 : u32 = u_dp_0.dims_0.y;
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
    var _S3 : vec3<i32> = vec3<i32>(i32(_S1), i32(gid_0.y), i32(0));
    var n_0 : vec4<f32> = (textureLoad((dpSrc1_0), ((_S3)).xy, ((_S3)).z));
    var nEnc_0 : vec2<f32> = clamp((n_0.xy * vec2<f32>(2.0f) - vec2<f32>(1.0f)) / vec2<f32>(clamp(u_dp_0.params_0.x, 0.05000000074505806f, 1.0f)), vec2<f32>(-1.0f, -1.0f), vec2<f32>(1.0f, 1.0f));
    textureStore((dpRescaleDst_0), (gid_0.xy), (vec4<f32>(0.5f + 0.5f * nEnc_0.x, 0.5f + 0.5f * nEnc_0.y, n_0.z, n_0.w)));
    return;
}

