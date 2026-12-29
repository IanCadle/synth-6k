// Synth-6K v7.0 Single-Layout Localized Dirty-Subrect Toksvig Mip Kernel (shaders/s6k/s6k_spot_mip_subrect.slang)
// Compiles cleanly to WGSL, SPIR-V 1.5 (Vulkan 1.2+), GLSL 450, and HLSL SM 6.0 (DX12).
// Single-layout bindings: b0 (u_sm), t0..t1 (smSrc0, smSrc1), u0..u1 (smDst0, smDst1).

#include "s6k_common.slang"

struct SpotMipSubCfg {
    uint4 p0; // (dstW, dstH, srcOffX, srcOffY)
    uint4 p1; // (srcMipW, srcMipH, 0, 0)
};

[[vk::binding(0, 0)]] ConstantBuffer<SpotMipSubCfg> u_sm;
[[vk::binding(1, 0)]] Texture2D<float4> smSrc0;
[[vk::binding(2, 0)]] Texture2D<float4> smSrc1;
[[vk::binding(3, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> smDst0;
[[vk::binding(4, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> smDst1;

float3 sm_unpack_n(float2 nxy_u) {
    float2 nxy = nxy_u * 2.0 - 1.0;
    float nz = sqrt(max(1.0 - dot(nxy, nxy), 0.0025));
    return normalize(float3(nxy, nz));
}

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_spot_mip_subrect(uint3 gid : SV_DispatchThreadID) {
    uint dstW = u_sm.p0.x;
    uint dstH = u_sm.p0.y;
    if (gid.x >= dstW || gid.y >= dstH) return;

    int2 maxC = int2(max(int(u_sm.p1.x) - 1, 0), max(int(u_sm.p1.y) - 1, 0));
    int2 b = int2(int(u_sm.p0.z + gid.x * 2u), int(u_sm.p0.w + gid.y * 2u));

    float4 a00 = smSrc0.Load(int3(min(b + int2(0, 0), maxC), 0));
    float4 a10 = smSrc0.Load(int3(min(b + int2(1, 0), maxC), 0));
    float4 a01 = smSrc0.Load(int3(min(b + int2(0, 1), maxC), 0));
    float4 a11 = smSrc0.Load(int3(min(b + int2(1, 1), maxC), 0));

    float4 n00 = smSrc1.Load(int3(min(b + int2(0, 0), maxC), 0));
    float4 n10 = smSrc1.Load(int3(min(b + int2(1, 0), maxC), 0));
    float4 n01 = smSrc1.Load(int3(min(b + int2(0, 1), maxC), 0));
    float4 n11 = smSrc1.Load(int3(min(b + int2(1, 1), maxC), 0));

    float3 lin_avg = 0.25 * (srgb_to_linear(a00.rgb) + srgb_to_linear(a10.rgb) + srgb_to_linear(a01.rgb) + srgb_to_linear(a11.rgb));
    float3 avg_N = 0.25 * (sm_unpack_n(n00.xy) + sm_unpack_n(n10.xy) + sm_unpack_n(n01.xy) + sm_unpack_n(n11.xy));
    float len_N = clamp(length(avg_N), 0.15, 1.0);
    float2 nxy_c = clamp_normal_disk((avg_N / len_N).xy, 0.995);

    float r_avg = 0.25 * (a00.a + a10.a + a01.a + a11.a);
    float toksvig_var = max(1.0 - len_N, 0.0) / max(len_N, 0.25);
    float alpha_sq = clamp(r_avg * r_avg * r_avg * r_avg + 0.5 * toksvig_var, 0.045 * 0.045, 0.98 * 0.98);
    float r_mip = clamp(pow(alpha_sq, 0.25), 0.045, 0.98);

    float ao_avg = 0.25 * (n00.b + n10.b + n01.b + n11.b);
    float h_avg  = 0.25 * (n00.a + n10.a + n01.a + n11.a);

    smDst0.Store(gid.xy, float4(linear_to_srgb(lin_avg), r_mip));
    smDst1.Store(gid.xy, float4(0.5 + 0.5 * nxy_c.x, 0.5 + 0.5 * nxy_c.y, ao_avg, h_avg));
}
