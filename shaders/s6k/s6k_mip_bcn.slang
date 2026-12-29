// Synth-6K v5.0 Module F (Lean Hot Path): Joint Linear-Albedo + Toksvig/LEAN Mip Downsampler
// + Real-Time On-GPU BC7 (Mode 6 + Adaptive Mode 5) & BC5/BC4 Block Compressor!
// - Exact lean v4.0 hot path (ZERO cutout Mode-5 on Tex0, ZERO aniso align) -> fast Chrome Tint->FXC/DXC compile & zero spills!
// - Extended v5 cutout/aniso kernels live in s6k_mip_bcn_ext.slang (lazy-compiled only when needed).

#include "s6k_bcn_common.slang"

struct BcnCfg {
    uint4 dims;  // cs_mip_joint: (dstW, dstH, srcW, srcH)
                 // cs_encode_bcn_pair: (srcW, srcH, rowStrideVec4, flags:
                 //   bit0=enableMode5ForTex1, bit1=bc5Mode, bit2=skipTex0, bit3=skipTex1,
                 //   bit4=uniformWeights, bit8=FLAG_NORMAL_WEIGHTED,
                 //   bit9=FLAG_DETAIL_HYBRID, bit10=FLAG_DETAIL_COMPACT_1TEX, bit11=FLAG_DETAIL_ALPHA_AO)
    float4 meta; // cs_mip_joint: (normalRange [<=0 => 1.0], mipFlags [bit0=FLAG_LINEAR_ALBEDO_MIP], 0, 0)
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
    uint srcW = u_bcn.dims.z;
    uint srcH = u_bcn.dims.w;
    float nr = u_bcn.meta.x > 0.0 ? clamp(u_bcn.meta.x, 0.05, 1.0) : 1.0;
    bool linearAlb = u_bcn.meta.y >= 0.5;
    float tie = (((gid.x ^ gid.y) & 1u) == 0u) ? (0.125 / 255.0) : (-0.125 / 255.0);

    float3 alb_acc = float3(0.0, 0.0, 0.0);
    float3 avg_N = float3(0.0, 0.0, 0.0);
    float r_avg = 0.0;
    float ao_avg = 0.0;
    float h_avg = 0.0;

    if (srcW == dstW * 2u && srcH == dstH * 2u) {
        int2 m = int2(int(srcW) - 1, int(srcH) - 1);
        int2 b = int2(gid.xy * 2u);

        float4 a00 = src0.Load(int3(min(b + int2(0, 0), m), 0));
        float4 a10 = src0.Load(int3(min(b + int2(1, 0), m), 0));
        float4 a01 = src0.Load(int3(min(b + int2(0, 1), m), 0));
        float4 a11 = src0.Load(int3(min(b + int2(1, 1), m), 0));

        float4 n00 = src1.Load(int3(min(b + int2(0, 0), m), 0));
        float4 n10 = src1.Load(int3(min(b + int2(1, 0), m), 0));
        float4 n01 = src1.Load(int3(min(b + int2(0, 1), m), 0));
        float4 n11 = src1.Load(int3(min(b + int2(1, 1), m), 0));

        if (linearAlb) {
            alb_acc = 0.25 * (a00.rgb + a10.rgb + a01.rgb + a11.rgb);
        } else {
            alb_acc = 0.25 * (s2l(a00.rgb) + s2l(a10.rgb) + s2l(a01.rgb) + s2l(a11.rgb));
        }
        if (nr < 0.9999) {
            avg_N = 0.25 * (unpack_n_range(n00.xy, nr) + unpack_n_range(n10.xy, nr) + unpack_n_range(n01.xy, nr) + unpack_n_range(n11.xy, nr));
        } else {
            avg_N = 0.25 * (unpack_n(n00.xy) + unpack_n(n10.xy) + unpack_n(n01.xy) + unpack_n(n11.xy));
        }
        r_avg  = 0.25 * (a00.a + a10.a + a01.a + a11.a);
        ao_avg = 0.25 * (n00.b + n10.b + n01.b + n11.b);
        h_avg  = 0.25 * (n00.a + n10.a + n01.a + n11.a);
    } else {
        // Exact 1D separable box-filter coverage weights for odd/non-POT extents (conserves 100% of border energy!)
        float aX = float(gid.x) * float(srcW) / float(dstW);
        float bX = float(gid.x + 1u) * float(srcW) / float(dstW);
        float aY = float(gid.y) * float(srcH) / float(dstH);
        float bY = float(gid.y + 1u) * float(srcH) / float(dstH);
        int x0 = int(floor(aX));
        int x1 = min(min(int(ceil(bX)) - 1, int(srcW) - 1), x0 + 3);
        int y0 = int(floor(aY));
        int y1 = min(min(int(ceil(bY)) - 1, int(srcH) - 1), y0 + 3);
        float wSum = 0.0;
        for (int iy = y0; iy <= y1; iy++) {
            float wy = max(min(float(iy + 1), bY) - max(float(iy), aY), 0.0);
            if (wy <= 1e-6) continue;
            for (int ix = x0; ix <= x1; ix++) {
                float wx = max(min(float(ix + 1), bX) - max(float(ix), aX), 0.0);
                if (wx <= 1e-6) continue;
                float w = wx * wy;
                float4 aT = src0.Load(int3(ix, iy, 0));
                float4 nT = src1.Load(int3(ix, iy, 0));
                alb_acc += w * (linearAlb ? aT.rgb : s2l(aT.rgb));
                avg_N   += w * (nr < 0.9999 ? unpack_n_range(nT.xy, nr) : unpack_n(nT.xy));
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
        : l2s(alb_acc);

    float len_N = clamp(length(avg_N), 0.15, 1.0);
    float3 n_renorm = avg_N / len_N;
    float2 nxy_c = disk_clamp(n_renorm.xy);
    float2 nxy_out = (nr < 0.9999) ? clamp(nxy_c / nr, float2(-1.0, -1.0), float2(1.0, 1.0)) : nxy_c;

    float toksvig_var = max(1.0 - len_N, 0.0) / max(len_N, 0.25);
    float alpha_sq = clamp(
        r_avg * r_avg * r_avg * r_avg + 0.5 * toksvig_var,
        0.045 * 0.045 * 0.045 * 0.045,
        0.98 * 0.98 * 0.98 * 0.98
    );
    float r_mip = clamp(pow(alpha_sq, 0.25), 0.045, 0.98);

    dst0.Store(gid.xy, float4(alb_out, r_mip));
    dst1.Store(gid.xy, float4(0.5 + 0.5 * nxy_out.x, 0.5 + 0.5 * nxy_out.y, ao_avg, h_avg));
}

// -----------------------------------------------------------------------------
// Kernel 2: Lean Hot-Path BC7 / BC7+BC5 / Detail-Profile Pair Compressor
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
    bool detailHybrid = (flags & 512u) != 0u;
    bool detailCompact = (flags & 1024u) != 0u;
    bool detailAlphaAo = (flags & 2048u) != 0u;

    // Tex0: Standard (Albedo_sRGB + Roughness, BC7 Mode 6) OR Detail-Hybrid (NormalXY, BC5 from src1.rg)
    if (!skipTex0) {
        if (detailHybrid) {
            float nx[16];
            float ny[16];
            for (uint dy = 0u; dy < 4u; dy++) {
                for (uint dx = 0u; dx < 4u; dx++) {
                    int2 p = min(base + int2(int(dx), int(dy)), maxC);
                    float4 n = clamp(src1.Load(int3(p, 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0));
                    uint idx = dy * 4u + dx;
                    nx[idx] = round(n.x * 255.0);
                    ny[idx] = round(n.y * 255.0);
                }
            }
            uint2 rBlk = encode_bc4_channel(nx);
            uint2 gBlk = encode_bc4_channel(ny);
            bcOut0[outIdx] = uint4(rBlk.x, rBlk.y, gBlk.x, gBlk.y);
        } else {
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
    }

    // Tex1: Standard (NormalXY+AO+Height), Detail-Hybrid Scalar (Rgh, AO, Height, MicroLuma),
    // or Detail-Compact 1-Tex (Nx, Ny, Rgh, Height|AO)
    if (!skipTex1) {
        if (detailHybrid) {
            float4 px1[16];
            for (uint dy = 0u; dy < 4u; dy++) {
                for (uint dx = 0u; dx < 4u; dx++) {
                    int2 p = min(base + int2(int(dx), int(dy)), maxC);
                    float4 a = clamp(src0.Load(int3(p, 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0));
                    float4 n = clamp(src1.Load(int3(p, 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0));
                    float microLuma = dot(a.rgb, float3(0.299, 0.587, 0.114));
                    px1[dy * 4u + dx] = round(float4(a.a, n.b, n.a, microLuma) * 255.0);
                }
            }
            float4 wS = uniW ? float4(1.0, 1.0, 1.0, 1.0) : float4(2.2, 1.15, 1.15, 0.90);
            if (srcW <= 2u && srcH <= 2u) {
                wS = float4(1.0, 1.0, 1.0, 8.0);
            }
            Bc7Cand best1 = encode_bc7_mode6(px1, wS);
            if ((flags & 1u) != 0u) {
                // Mode 5 rot=1 isolates R (Roughness) onto its independent 8-bit alpha plane so
                // non-monotone roughness collars never fail rank-1 correlation; also test rot=2 (AO), rot=0 (Luma), and Mode 4 rot=1.
                Bc7Cand m5r1 = encode_bc7_mode5(px1, 1u, wS);
                if (m5r1.err < best1.err) best1 = m5r1;
                Bc7Cand m5r2 = encode_bc7_mode5(px1, 2u, wS);
                if (m5r2.err < best1.err) best1 = m5r2;
                Bc7Cand m5r0 = encode_bc7_mode5(px1, 0u, wS);
                if (m5r0.err < best1.err) best1 = m5r0;
                Bc7Cand m4a = encode_bc7_mode4(px1, 1u, 0u, wS);
                if (m4a.err < best1.err) best1 = m4a;
                Bc7Cand m4b = encode_bc7_mode4(px1, 1u, 1u, wS);
                if (m4b.err < best1.err) best1 = m4b;
            }
            bcOut1[outIdx] = best1.bits;
        } else if (detailCompact) {
            float4 px1[16];
            for (uint dy = 0u; dy < 4u; dy++) {
                for (uint dx = 0u; dx < 4u; dx++) {
                    int2 p = min(base + int2(int(dx), int(dy)), maxC);
                    float4 a = clamp(src0.Load(int3(p, 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0));
                    float4 n = clamp(src1.Load(int3(p, 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0));
                    float alphaCh = detailAlphaAo ? n.b : n.a;
                    px1[dy * 4u + dx] = round(float4(n.x, n.y, a.a, alphaCh) * 255.0);
                }
            }
            float4 wC = uniW ? float4(1.0, 1.0, 1.0, 1.0) : float4(2.8, 2.8, 1.5, 0.90);
            Bc7Cand best1 = encode_bc7_mode6(px1, wC);
            if ((flags & 1u) != 0u) {
                for (uint rot = 1u; rot <= 2u; rot++) {
                    Bc7Cand m5 = encode_bc7_mode5(px1, rot, wC);
                    if (m5.err < best1.err) best1 = m5;
                    Bc7Cand m4a = encode_bc7_mode4(px1, rot, 0u, wC);
                    if (m4a.err < best1.err) best1 = m4a;
                    Bc7Cand m4b = encode_bc7_mode4(px1, rot, 1u, wC);
                    if (m4b.err < best1.err) best1 = m4b;
                }
                Bc7Cand m5r0 = encode_bc7_mode5(px1, 0u, wC);
                if (m5r0.err < best1.err) best1 = m5r0;
            }
            bcOut1[outIdx] = best1.bits;
        } else {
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
}
