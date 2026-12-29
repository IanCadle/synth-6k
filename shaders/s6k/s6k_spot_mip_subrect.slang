// Synth-6K v7.0 Single-Layout Localized Dirty-Subrect Toksvig Mip Kernel (shaders/s6k/s6k_spot_mip_subrect.slang)
// Compiles cleanly to WGSL, SPIR-V 1.5 (Vulkan 1.2+), GLSL 450, and HLSL SM 6.0 (DX12).
// Single-layout bindings: b0 (u_sm), t0..t1 (smSrc0, smSrc1), u0..u1 (smDst0, smDst1).

#include "s6k_common.slang"

struct SpotMipSubCfg {
    uint4 p0; // (dstW, dstH, srcOffX, srcOffY)
    uint4 p1; // (srcMipW, srcMipH, flags[bit0=FLAG_LINEAR_ALBEDO_MIP], normalRangeBits[asuint(f32), 0u => 1.0])
};

[[vk::binding(0, 0)]] ConstantBuffer<SpotMipSubCfg> u_sm;
[[vk::binding(1, 0)]] Texture2D<float4> smSrc0;
[[vk::binding(2, 0)]] Texture2D<float4> smSrc1;
[[vk::binding(3, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> smDst0;
[[vk::binding(4, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> smDst1;

float3 sm_unpack_n_range(float2 nxy_u, float nr) {
    float2 nxy = (nxy_u * 2.0 - 1.0) * nr;
    float nz = sqrt(max(1.0 - dot(nxy, nxy), 0.01));
    return normalize(float3(nxy, nz));
}

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_spot_mip_subrect(uint3 gid : SV_DispatchThreadID) {
    uint dstW = u_sm.p0.x;
    uint dstH = u_sm.p0.y;
    if (gid.x >= dstW || gid.y >= dstH) return;

    uint srcMipW = max(u_sm.p1.x, 1u);
    uint srcMipH = max(u_sm.p1.y, 1u);
    uint fullDstW = max(srcMipW >> 1u, 1u);
    uint fullDstH = max(srcMipH >> 1u, 1u);
    uint gx = (u_sm.p0.z >> 1u) + gid.x;
    uint gy = (u_sm.p0.w >> 1u) + gid.y;

    bool linearAlb = (u_sm.p1.z & 1u) != 0u;
    float nrRaw = (u_sm.p1.w != 0u) ? asfloat(u_sm.p1.w) : 1.0;
    float nr = (nrRaw > 0.0) ? clamp(nrRaw, 0.05, 1.0) : 1.0;
    float tie = (((gx ^ gy) & 1u) == 0u) ? (0.125 / 255.0) : (-0.125 / 255.0);

    float3 alb_acc = float3(0.0, 0.0, 0.0);
    float3 avg_N = float3(0.0, 0.0, 0.0);
    float r_avg = 0.0;
    float ao_avg = 0.0;
    float h_avg = 0.0;

    if (srcMipW == fullDstW * 2u && srcMipH == fullDstH * 2u) {
        int2 maxC = int2(int(srcMipW) - 1, int(srcMipH) - 1);
        int2 b = int2(int(u_sm.p0.z + gid.x * 2u), int(u_sm.p0.w + gid.y * 2u));

        float4 a00 = smSrc0.Load(int3(min(b + int2(0, 0), maxC), 0));
        float4 a10 = smSrc0.Load(int3(min(b + int2(1, 0), maxC), 0));
        float4 a01 = smSrc0.Load(int3(min(b + int2(0, 1), maxC), 0));
        float4 a11 = smSrc0.Load(int3(min(b + int2(1, 1), maxC), 0));

        float4 n00 = smSrc1.Load(int3(min(b + int2(0, 0), maxC), 0));
        float4 n10 = smSrc1.Load(int3(min(b + int2(1, 0), maxC), 0));
        float4 n01 = smSrc1.Load(int3(min(b + int2(0, 1), maxC), 0));
        float4 n11 = smSrc1.Load(int3(min(b + int2(1, 1), maxC), 0));

        if (linearAlb) {
            alb_acc = 0.25 * (a00.rgb + a10.rgb + a01.rgb + a11.rgb);
        } else {
            alb_acc = 0.25 * (srgb_to_linear(a00.rgb) + srgb_to_linear(a10.rgb) + srgb_to_linear(a01.rgb) + srgb_to_linear(a11.rgb));
        }
        avg_N  = 0.25 * (sm_unpack_n_range(n00.xy, nr) + sm_unpack_n_range(n10.xy, nr) + sm_unpack_n_range(n01.xy, nr) + sm_unpack_n_range(n11.xy, nr));
        r_avg  = 0.25 * (a00.a + a10.a + a01.a + a11.a);
        ao_avg = 0.25 * (n00.b + n10.b + n01.b + n11.b);
        h_avg  = 0.25 * (n00.a + n10.a + n01.a + n11.a);
    } else {
        // Exact 1D separable box-filter coverage weights matching cs_mip_joint on odd mip extents!
        float aX = float(gx) * float(srcMipW) / float(fullDstW);
        float bX = float(gx + 1u) * float(srcMipW) / float(fullDstW);
        float aY = float(gy) * float(srcMipH) / float(fullDstH);
        float bY = float(gy + 1u) * float(srcMipH) / float(fullDstH);
        int x0 = int(floor(aX));
        int x1 = min(min(int(ceil(bX)) - 1, int(srcMipW) - 1), x0 + 3);
        int y0 = int(floor(aY));
        int y1 = min(min(int(ceil(bY)) - 1, int(srcMipH) - 1), y0 + 3);
        float wSum = 0.0;
        for (int iy = y0; iy <= y1; iy++) {
            float wy = max(min(float(iy + 1), bY) - max(float(iy), aY), 0.0);
            if (wy <= 1e-6) continue;
            for (int ix = x0; ix <= x1; ix++) {
                float wx = max(min(float(ix + 1), bX) - max(float(ix), aX), 0.0);
                if (wx <= 1e-6) continue;
                float w = wx * wy;
                float4 aT = smSrc0.Load(int3(ix, iy, 0));
                float4 nT = smSrc1.Load(int3(ix, iy, 0));
                alb_acc += w * (linearAlb ? aT.rgb : srgb_to_linear(aT.rgb));
                avg_N   += w * sm_unpack_n_range(nT.xy, nr);
                r_avg   += w * aT.a;
                ao_avg  += w * nT.b;
                h_avg   += w * nT.a;
                wSum    += w;
            }
        }
        float invW = 1.0 / max(wSum, 1e-6);
        alb_acc *= invW;
        avg_N   *= invW;
        r_avg   *= invW;
        ao_avg  *= invW;
        h_avg   *= invW;
    }

    float3 alb_out = linearAlb
        ? clamp(alb_acc + float3(tie, tie, tie), float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0))
        : linear_to_srgb(alb_acc);

    float len_N = clamp(length(avg_N), 0.15, 1.0);
    float2 nxy_c = clamp_normal_disk((avg_N / len_N).xy, 0.96);
    float2 nxy_out = (nr < 0.9999) ? clamp(nxy_c / nr, float2(-1.0, -1.0), float2(1.0, 1.0)) : nxy_c;

    float toksvig_var = max(1.0 - len_N, 0.0) / max(len_N, 0.25);
    float alpha_sq = clamp(
        r_avg * r_avg * r_avg * r_avg + 0.5 * toksvig_var,
        0.045 * 0.045 * 0.045 * 0.045,
        0.98 * 0.98 * 0.98 * 0.98
    );
    float r_mip = clamp(pow(alpha_sq, 0.25), 0.045, 0.98);

    smDst0.Store(gid.xy, float4(alb_out, r_mip));
    smDst1.Store(gid.xy, float4(0.5 + 0.5 * nxy_out.x, 0.5 + 0.5 * nxy_out.y, ao_avg, h_avg));
}
