// Synth-6K v7.0 Single-Layout Uncompressed Detail Scalar / Compact-1Tex Packer (shaders/s6k/s6k_detail_pack_scalar.slang)
// Compiles cleanly to WGSL, SPIR-V 1.5 (Vulkan 1.2+), GLSL 450, and HLSL SM 6.0 (DX12).
// Single-layout bindings: b0 (u_dp), t0 (dpS0), t1 (dpS1), u0 (dpOutScalarBuf).

struct DetailPackCfg {
    uint4 dims;    // (srcW, srcH, strideU32, mode)
    float4 params; // (normalRange, srcOffX, srcOffY, 0)
};

[[vk::binding(0, 0)]] ConstantBuffer<DetailPackCfg> u_dp;
[[vk::binding(1, 0)]] Texture2D<float4> dpS0;
[[vk::binding(2, 0)]] Texture2D<float4> dpS1;
[[vk::binding(3, 0)]] RWStructuredBuffer<uint> dpOutScalarBuf;

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_detail_pack_scalar_buf(uint3 gid : SV_DispatchThreadID) {
    uint srcW = u_dp.dims.x;
    uint srcH = u_dp.dims.y;
    uint strideU32 = u_dp.dims.z;
    uint mode = u_dp.dims.w; // 0=detail-hybrid scalar, 1=compact height, 2=compact ao
    if (gid.x >= srcW || gid.y >= srcH) return;

    float4 a = clamp(dpS0.Load(int3(int(gid.x), int(gid.y), 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0));
    float4 n = clamp(dpS1.Load(int3(int(gid.x), int(gid.y), 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0));
    float4 v;
    if (mode == 0u) {
        float microLuma = dot(a.rgb, float3(0.299, 0.587, 0.114));
        v = float4(a.a, n.b, n.a, microLuma);
    } else if (mode == 2u) {
        v = float4(n.x, n.y, a.a, n.b);
    } else {
        v = float4(n.x, n.y, a.a, n.a);
    }
    uint r = uint(clamp(round(v.x * 255.0), 0.0, 255.0));
    uint g = uint(clamp(round(v.y * 255.0), 0.0, 255.0));
    uint b = uint(clamp(round(v.z * 255.0), 0.0, 255.0));
    uint al = uint(clamp(round(v.w * 255.0), 0.0, 255.0));
    dpOutScalarBuf[gid.y * strideU32 + gid.x] = r | (g << 8u) | (b << 16u) | (al << 24u);
}
