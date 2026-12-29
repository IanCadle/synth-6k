// Synth-6K v7.0 Single-Layout Normal-Range Rescale Kernel (shaders/s6k/s6k_rescale_normal_range.slang)
// Compiles cleanly to WGSL, SPIR-V 1.5 (Vulkan 1.2+), GLSL 450, and HLSL SM 6.0 (DX12).
// Single-layout bindings: b0 (u_dp), t0 (dpSrc1), u0 (dpRescaleDst).

struct DetailPackCfg {
    uint4 dims;    // (srcW, srcH, 0, 0)
    float4 params; // (normalRange, 0, 0, 0)
};

[[vk::binding(0, 0)]] ConstantBuffer<DetailPackCfg> u_dp;
[[vk::binding(1, 0)]] Texture2D<float4> dpSrc1;
[[vk::binding(2, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> dpRescaleDst;

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_rescale_normal_range(uint3 gid : SV_DispatchThreadID) {
    uint srcW = u_dp.dims.x;
    uint srcH = u_dp.dims.y;
    if (gid.x >= srcW || gid.y >= srcH) return;

    float4 n = dpSrc1.Load(int3(int(gid.x), int(gid.y), 0));
    float nr = clamp(u_dp.params.x, 0.05, 1.0);
    float2 nxy = n.xy * 2.0 - 1.0;
    float2 nEnc = clamp(nxy / nr, float2(-1.0, -1.0), float2(1.0, 1.0));
    dpRescaleDst.Store(gid.xy, float4(0.5 + 0.5 * nEnc.x, 0.5 + 0.5 * nEnc.y, n.b, n.a));
}
