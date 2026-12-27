// Synth-6K v5.0 Module F (Lean Hot Path): Joint Linear-Albedo + Toksvig/LEAN Mip Downsampler
// + Real-Time On-GPU BC7 (Mode 6 + Adaptive Mode 5) & BC5/BC4 Block Compressor!
// - Exact lean v4.0 hot path (ZERO cutout Mode-5 on Tex0, ZERO aniso align) -> fast Chrome Tint->FXC/DXC compile & zero spills!
// - Extended v5 cutout/aniso kernels live in s6k_mip_bcn_ext.slang (lazy-compiled only when needed).

#include "s6k_bcn_common.slang"

struct BcnCfg {
    uint4 dims; // cs_mip_joint: (dstW, dstH, srcW, srcH)
                // cs_encode_bcn_pair: (srcW, srcH, rowStrideVec4, flags: bit0=enableMode5ForTex1, bit1=bc5Mode, bit2=skipTex0, bit3=skipTex1, bit4=uniformWeights, bit8=FLAG_NORMAL_WEIGHTED)
};

[[vk::binding(0, 0)]] ConstantBuffer<BcnCfg> u_bcn;
[[vk::binding(1, 0)]] Texture2D<float4> src0;
[[vk::binding(2, 0)]] Texture2D<float4> src1;
[[vk::binding(3, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> dst0;
[[vk::binding(4, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> dst1;
[[vk::binding(5, 0)]] RWStructuredBuffer<uint4> bcOut0;
[[vk::binding(6, 0)]] RWStructuredBuffer<uint4> bcOut1;

// -----------------------------------------------------------------------------
// Kernel 1: Joint Linear-Albedo + Toksvig/LEAN Roughness Mip Downsampler
// -----------------------------------------------------------------------------
[shader("compute")]
[numthreads(8, 8, 1)]
void cs_mip_joint(uint3 gid : SV_DispatchThreadID) {
    uint dstW = u_bcn.dims.x;
    uint dstH = u_bcn.dims.y;
    if (gid.x >= dstW || gid.y >= dstH) return;
    int2 m = int2(int(u_bcn.dims.z) - 1, int(u_bcn.dims.w) - 1);
    int2 b = int2(gid.xy * 2u);

    float4 a00 = src0.Load(int3(min(b + int2(0, 0), m), 0));
    float4 a10 = src0.Load(int3(min(b + int2(1, 0), m), 0));
    float4 a01 = src0.Load(int3(min(b + int2(0, 1), m), 0));
    float4 a11 = src0.Load(int3(min(b + int2(1, 1), m), 0));

    float4 n00 = src1.Load(int3(min(b + int2(0, 0), m), 0));
    float4 n10 = src1.Load(int3(min(b + int2(1, 0), m), 0));
    float4 n01 = src1.Load(int3(min(b + int2(0, 1), m), 0));
    float4 n11 = src1.Load(int3(min(b + int2(1, 1), m), 0));

    float3 lin_avg = 0.25 * (s2l(a00.rgb) + s2l(a10.rgb) + s2l(a01.rgb) + s2l(a11.rgb));
    float3 avg_N = 0.25 * (unpack_n(n00.xy) + unpack_n(n10.xy) + unpack_n(n01.xy) + unpack_n(n11.xy));
    float len_N = clamp(length(avg_N), 0.15, 1.0);
    float3 n_renorm = avg_N / len_N;
    float2 nxy_c = disk_clamp(n_renorm.xy);

    float r_avg = 0.25 * (a00.a + a10.a + a01.a + a11.a);
    float toksvig_var = max(1.0 - len_N, 0.0) / max(len_N, 0.25);
    float alpha_sq = clamp(r_avg * r_avg * r_avg * r_avg + 0.5 * toksvig_var, 0.045 * 0.045, 0.98 * 0.98);
    float r_mip = clamp(pow(alpha_sq, 0.25), 0.045, 0.98);

    float ao_avg = 0.25 * (n00.b + n10.b + n01.b + n11.b);
    float h_avg  = 0.25 * (n00.a + n10.a + n01.a + n11.a);

    dst0.Store(gid.xy, float4(l2s(lin_avg), r_mip));
    dst1.Store(gid.xy, float4(0.5 + 0.5 * nxy_c.x, 0.5 + 0.5 * nxy_c.y, ao_avg, h_avg));
}

// -----------------------------------------------------------------------------
// Kernel 2: Lean Hot-Path BC7 / BC7+BC5 Pair Compressor (exact v4.0 register footprint!)
// -----------------------------------------------------------------------------
[shader("compute")]
[numthreads(8, 8, 1)]
void cs_encode_bcn_pair(uint3 gid : SV_DispatchThreadID) {
    uint srcW = u_bcn.dims.x;
    uint srcH = u_bcn.dims.y;
    uint blocksX = max((srcW + 3u) >> 2u, 1u);
    uint blocksY = max((srcH + 3u) >> 2u, 1u);
    if (gid.x >= blocksX || gid.y >= blocksY) return;

    uint flags = u_bcn.dims.w;
    bool skipTex0 = (flags & 4u) != 0u;
    bool skipTex1 = (flags & 8u) != 0u;
    if (skipTex0 && skipTex1) return;

    int2 maxC = int2(int(srcW) - 1, int(srcH) - 1);
    int2 base = int2(gid.xy * 4u);
    uint outIdx = gid.y * u_bcn.dims.z + gid.x;
    bool uniW = (flags & 16u) != 0u;

    // Tex0 (Albedo_sRGB + Roughness, or passthrough slice A): BC7 Mode 6
    if (!skipTex0) {
        float4 px0[16];
        for (uint dy = 0u; dy < 4u; dy++) {
            for (uint dx = 0u; dx < 4u; dx++) {
                int2 p = min(base + int2(int(dx), int(dy)), maxC);
                px0[dy * 4u + dx] = round(clamp(src0.Load(int3(p, 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0)) * 255.0);
            }
        }
        float4 w0 = uniW ? float4(1.0, 1.0, 1.0, 1.0) : float4(1.0, 1.25, 0.85, 1.15);
        Bc7Cand c0 = encode_bc7_mode6(px0, w0);
        bcOut0[outIdx] = c0.bits;
    }

    // Tex1 (NormalXY + AO + Height, or passthrough slice B):
    if (!skipTex1) {
        float4 px1[16];
        for (uint dy = 0u; dy < 4u; dy++) {
            for (uint dx = 0u; dx < 4u; dx++) {
                int2 p = min(base + int2(int(dx), int(dy)), maxC);
                px1[dy * 4u + dx] = round(clamp(src1.Load(int3(p, 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0)) * 255.0);
            }
        }
        if ((flags & 2u) != 0u) {
            float nx[16];
            float ny[16];
            for (uint i = 0u; i < 16u; i++) { nx[i] = px1[i].x; ny[i] = px1[i].y; }
            uint2 rBlk = encode_bc4_channel(nx);
            uint2 gBlk = encode_bc4_channel(ny);
            bcOut1[outIdx] = uint4(rBlk.x, rBlk.y, gBlk.x, gBlk.y);
        } else {
            bool normalW = ((flags & 256u) != 0u) && !uniW;
            // Normal-aware channel weighting (bit8=FLAG_NORMAL_WEIGHTED): prioritizes (R=Nx, G=Ny)
            // strongly over (B=AO, A=Height) and unlocks BC7 Mode 4 (2-bit + 3-bit independent planes)
            // so uncorrelated high-relief normal slopes avoid Mode 6 / Mode 5 quantization artifacts!
            float4 wN = uniW
                ? float4(1.0, 1.0, 1.0, 1.0)
                : (normalW ? float4(2.8, 2.8, 0.75, 0.90) : float4(1.45, 1.45, 1.0, 0.85));
            Bc7Cand best1 = encode_bc7_mode6(px1, wN);
            if ((flags & 1u) != 0u) {
                for (uint rot = 1u; rot <= 2u; rot++) {
                    Bc7Cand m5 = encode_bc7_mode5(px1, rot, wN);
                    if (m5.err < best1.err) best1 = m5;
                    if (normalW) {
                        Bc7Cand m4a = encode_bc7_mode4(px1, rot, 0u, wN);
                        if (m4a.err < best1.err) best1 = m4a;
                        Bc7Cand m4b = encode_bc7_mode4(px1, rot, 1u, wN);
                        if (m4b.err < best1.err) best1 = m4b;
                    }
                }
            }
            bcOut1[outIdx] = best1.bits;
        }
    }
}
