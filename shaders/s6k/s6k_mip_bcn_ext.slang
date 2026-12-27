// Synth-6K v5.0 Module F-Ext (Lazy-Compiled): Cutout Alpha-Weighted Mip + Exact GPU Castaño Coverage Solver
// + Extended BC7 Compressor (FLAG_TEX0_MODE5_ALPHA independent 8-bit alpha + FLAG_ANISO_SIGN_ALIGN half-angle block align)!
// - Compiled lazily ONLY when v5 extended channels (Opacity, Anisotropy, Emissive, 12-ch Gelatin v19) are baked!
// - Zero workgroup SRAM; compiles cleanly across WGSL, SPIR-V (spirv-val), GLSL 450, and HLSL (dxc cs_6_0).

#include "s6k_bcn_common.slang"

struct BcnExtCfg {
    uint4 dims;   // cs_mip_joint_ext: (dstW, dstH, srcW, srcH)
                  // cs_alpha_hist:    (w, h, alphaSlot, flags: bit0=isRefMip0)
                  // cs_alpha_solve:   (totalTexels, 0, 0, 0)
                  // cs_alpha_apply:   (w, h, alphaSlot, 0)
                  // cs_encode_bcn_ext: (srcW, srcH, rowStrideVec4, flags)
                  //   bit0 (1):   enableMode5ForTex1 (rot=1 Nx, rot=2 Ny)
                  //   bit1 (2):   bc5Mode for Tex1
                  //   bit2 (4):   skipTex0
                  //   bit3 (8):   skipTex1
                  //   bit4 (16):  uniformWeights
                  //   bit5 (32):  FLAG_TEX0_MODE5_ALPHA (Adaptive Mode 6 + Mode 5 rot=0 independent 8-bit alpha on Tex0!)
                  //   bit6 (64):  FLAG_ANISO_SIGN_ALIGN (4x4 block half-angle sign alignment on Tex1 RGB!)
                  //   bit7 (128): FLAG_ANISO_SIGN_ALIGN_TEX0 (4x4 block half-angle sign alignment on Tex0 RGB!)
                  //   bit8 (256): FLAG_NORMAL_WEIGHTED (normal-aware (Nx, Ny) weighting + Mode 4/5/6 search on Tex1!)
    float4 meta;  // cs_mip_joint_ext: (alphaSlotF[-1 if none else 0..3], alphaCutoff, 0, 0)
                  // cs_alpha_hist / cs_alpha_solve: (alphaCutoff, minScale, maxScale, fallbackC0)
};

[[vk::binding(0, 0)]] ConstantBuffer<BcnExtCfg> u_bcn;
[[vk::binding(1, 0)]] Texture2D<float4> src0;
[[vk::binding(2, 0)]] Texture2D<float4> src1;
[[vk::binding(3, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> dst0;
[[vk::binding(4, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> dst1;
[[vk::binding(5, 0)]] RWStructuredBuffer<uint4> bcOut0;
[[vk::binding(6, 0)]] RWStructuredBuffer<uint4> bcOut1;
[[vk::binding(7, 0)]] Texture2D<float4> srcExt;
[[vk::binding(8, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> dstExt;
[[vk::binding(9, 0)]] RWStructuredBuffer<Atomic<uint>> alphaHist; // [0..255] mip bins, [256] mip0 passCount, [257] mip0 totalCount
[[vk::binding(10, 0)]] RWStructuredBuffer<float4> alphaScale;     // [0] = float4(scale_m, C_0, a_q, 0)

float pick_ch4(float4 v, uint ch) {
    if (ch == 1u) return v.y;
    if (ch == 2u) return v.z;
    if (ch == 3u) return v.w;
    return v.x;
}

float4 set_ch4(float4 v, uint ch, float val) {
    if (ch == 0u) return float4(val, v.y, v.z, v.w);
    if (ch == 1u) return float4(v.x, val, v.z, v.w);
    if (ch == 2u) return float4(v.x, v.y, val, v.w);
    return float4(v.x, v.y, v.z, val);
}

// -----------------------------------------------------------------------------
// Kernel 1: Synth-6K v5.0 Joint Mip + Extended Channel Downsampler (Cutout Alpha-Weighted!)
// -----------------------------------------------------------------------------
[shader("compute")]
[numthreads(8, 8, 1)]
void cs_mip_joint_ext(uint3 gid : SV_DispatchThreadID) {
    uint dstW = u_bcn.dims.x;
    uint dstH = u_bcn.dims.y;
    if (gid.x >= dstW || gid.y >= dstH) return;
    int2 m = int2(int(u_bcn.dims.z) - 1, int(u_bcn.dims.w) - 1);
    int2 b = int2(gid.xy * 2u);

    int2 p00 = min(b + int2(0, 0), m);
    int2 p10 = min(b + int2(1, 0), m);
    int2 p01 = min(b + int2(0, 1), m);
    int2 p11 = min(b + int2(1, 1), m);

    float4 a00 = src0.Load(int3(p00, 0));
    float4 a10 = src0.Load(int3(p10, 0));
    float4 a01 = src0.Load(int3(p01, 0));
    float4 a11 = src0.Load(int3(p11, 0));

    float4 n00 = src1.Load(int3(p00, 0));
    float4 n10 = src1.Load(int3(p10, 0));
    float4 n01 = src1.Load(int3(p01, 0));
    float4 n11 = src1.Load(int3(p11, 0));

    float4 e00 = srcExt.Load(int3(p00, 0));
    float4 e10 = srcExt.Load(int3(p10, 0));
    float4 e01 = srcExt.Load(int3(p01, 0));
    float4 e11 = srcExt.Load(int3(p11, 0));

    int alphaSlot = int(round(u_bcn.meta.x));
    float w00 = 0.25;
    float w10 = 0.25;
    float w01 = 0.25;
    float w11 = 0.25;
    float alphaBox = 1.0;

    if (alphaSlot >= 0 && alphaSlot < 4) {
        uint as = uint(alphaSlot);
        float c00 = pick_ch4(e00, as);
        float c10 = pick_ch4(e10, as);
        float c01 = pick_ch4(e01, as);
        float c11 = pick_ch4(e11, as);
        float wSum = c00 + c10 + c01 + c11;
        alphaBox = 0.25 * wSum;
        if (wSum > 1e-4) {
            float invW = 1.0 / wSum;
            w00 = c00 * invW;
            w10 = c10 * invW;
            w01 = c01 * invW;
            w11 = c11 * invW;
        }
    }

    float3 lin_avg = w00 * s2l(a00.rgb) + w10 * s2l(a10.rgb) + w01 * s2l(a01.rgb) + w11 * s2l(a11.rgb);
    float3 avg_N = w00 * unpack_n(n00.xy) + w10 * unpack_n(n10.xy) + w01 * unpack_n(n01.xy) + w11 * unpack_n(n11.xy);
    float len_N = clamp(length(avg_N), 0.15, 1.0);
    float3 n_renorm = avg_N / len_N;
    float2 nxy_c = disk_clamp(n_renorm.xy);

    float r_avg = w00 * a00.a + w10 * a10.a + w01 * a01.a + w11 * a11.a;
    float toksvig_var = max(1.0 - len_N, 0.0) / max(len_N, 0.25);
    float alpha_sq = clamp(r_avg * r_avg * r_avg * r_avg + 0.5 * toksvig_var, 0.045 * 0.045, 0.98 * 0.98);
    float r_mip = clamp(pow(alpha_sq, 0.25), 0.045, 0.98);

    float ao_avg = w00 * n00.b + w10 * n10.b + w01 * n01.b + w11 * n11.b;
    float h_avg  = w00 * n00.a + w10 * n10.a + w01 * n01.a + w11 * n11.a;

    float4 ext_avg = w00 * e00 + w10 * e10 + w01 * e01 + w11 * e11;
    if (alphaSlot >= 0 && alphaSlot < 4) {
        ext_avg = set_ch4(ext_avg, uint(alphaSlot), clamp(alphaBox, 0.0, 1.0));
    }

    dst0.Store(gid.xy, float4(l2s(lin_avg), r_mip));
    dst1.Store(gid.xy, float4(0.5 + 0.5 * nxy_c.x, 0.5 + 0.5 * nxy_c.y, ao_avg, h_avg));
    dstExt.Store(gid.xy, clamp(ext_avg, float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0)));
}

// -----------------------------------------------------------------------------
// Kernel 2: Exact GPU Castaño (2013) Cutout Alpha Histogram Accumulator
// -----------------------------------------------------------------------------
[shader("compute")]
[numthreads(8, 8, 1)]
void cs_alpha_hist(uint3 gid : SV_DispatchThreadID) {
    uint w = u_bcn.dims.x;
    uint h = u_bcn.dims.y;
    if (gid.x >= w || gid.y >= h) return;

    uint alphaSlot = u_bcn.dims.z & 3u;
    bool isRefMip0 = (u_bcn.dims.w & 1u) != 0u;
    float cutoff = u_bcn.meta.x > 0.0 ? u_bcn.meta.x : 0.5;

    float4 e = srcExt.Load(int3(int(gid.x), int(gid.y), 0));
    float a = clamp(pick_ch4(e, alphaSlot), 0.0, 1.0);

    if (isRefMip0) {
        alphaHist[257u].add(1u);
        if (a >= cutoff) {
            alphaHist[256u].add(1u);
        }
    } else {
        uint bucket = min(uint(floor(a * 255.0 + 0.5)), 255u);
        alphaHist[bucket].add(1u);
    }
}

// -----------------------------------------------------------------------------
// Kernel 3: Exact GPU Castaño (2013) Quantile Solver (1 single thread, 0 CPU readback!)
// -----------------------------------------------------------------------------
[shader("compute")]
[numthreads(1, 1, 1)]
void cs_alpha_solve(uint3 gid : SV_DispatchThreadID) {
    if (gid.x != 0u) return;

    uint pass0 = alphaHist[256u].load();
    uint tot0  = alphaHist[257u].load();

    float c0 = (tot0 > 0u) ? (float(pass0) / float(tot0)) : clamp(u_bcn.meta.w, 0.0, 1.0);
    float cutoff = u_bcn.meta.x > 0.0 ? u_bcn.meta.x : 0.5;
    float minSc  = u_bcn.meta.y > 0.0 ? u_bcn.meta.y : 0.5;
    float maxSc  = u_bcn.meta.z > 0.0 ? u_bcn.meta.z : 4.0;
    uint totalN  = u_bcn.dims.x;

    float s_m = 1.0;
    float a_q = cutoff;
    if (totalN >= 16u && c0 > 1e-4 && c0 < 0.9999) {
        float target = c0 * float(totalN);
        float cum = 0.0;
        bool found = false;
        for (int b = 255; b >= 1; b--) {
            uint cnt = alphaHist[uint(b)].load();
            float prevCum = cum;
            cum += float(cnt);
            if (cum >= target) {
                float frac = (cnt > 0u) ? clamp((target - prevCum) / float(cnt), 0.0, 1.0) : 0.5;
                float binPos = (float(b) + 0.5) - frac;
                a_q = clamp(binPos / 255.0, 1.0 / 255.0, 1.0);
                s_m = clamp(cutoff / a_q, minSc, maxSc);
                found = true;
                break;
            }
        }
        if (!found) {
            a_q = 1.0 / 255.0;
            s_m = maxSc;
        }
    }
    alphaScale[0] = float4(s_m, c0, a_q, 0.0);
}

// -----------------------------------------------------------------------------
// Kernel 4: Apply Solved Castaño Coverage Scale s_m to dstExt[alphaSlot]
// -----------------------------------------------------------------------------
[shader("compute")]
[numthreads(8, 8, 1)]
void cs_alpha_apply(uint3 gid : SV_DispatchThreadID) {
    uint w = u_bcn.dims.x;
    uint h = u_bcn.dims.y;
    if (gid.x >= w || gid.y >= h) return;

    uint alphaSlot = u_bcn.dims.z & 3u;
    float s_m = alphaScale[0].x;
    float4 v = srcExt.Load(int3(int(gid.x), int(gid.y), 0));
    float aScaled = clamp(pick_ch4(v, alphaSlot) * s_m, 0.0, 1.0);
    dstExt.Store(gid.xy, set_ch4(v, alphaSlot, aScaled));
}

// -----------------------------------------------------------------------------
// Per-4x4-Block Half-Angle Anisotropy Sign Alignment (Zero Seam Collapse!)
// -----------------------------------------------------------------------------
void aniso_sign_align_block(inout float4 px[16]) {
    uint refIdx = 0u;
    float maxS = -1.0;
    for (uint i = 0u; i < 16u; i++) {
        if (px[i].z > maxS) {
            maxS = px[i].z;
            refIdx = i;
        }
    }
    if (maxS <= 2.5) return;
    float2 refXY = px[refIdx].xy;
    float2 refV = refXY - float2(127.5, 127.5);
    for (uint i = 0u; i < 16u; i++) {
        if (px[i].z <= 2.5) {
            px[i].x = refXY.x;
            px[i].y = refXY.y;
        } else {
            float2 v = px[i].xy - float2(127.5, 127.5);
            if (dot(v, refV) < 0.0) {
                px[i].x = clamp(255.0 - px[i].x, 0.0, 255.0);
                px[i].y = clamp(255.0 - px[i].y, 0.0, 255.0);
            }
        }
    }
}

// -----------------------------------------------------------------------------
// Kernel 5: Extended BC7 Pair Compressor (FLAG_TEX0_MODE5_ALPHA + FLAG_ANISO_SIGN_ALIGN!)
// Uses separate Tex0/Tex1 blocks (zero FXC flattened-side-effect errors!) and lazy-compiled only for v5 ext channels.
// Uses the exact same b0..b6 bindings as cs_encode_bcn_pair!
// -----------------------------------------------------------------------------
[shader("compute")]
[numthreads(8, 8, 1)]
void cs_encode_bcn_ext(uint3 gid : SV_DispatchThreadID) {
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
    bool doMode5Tex1 = (flags & 1u) != 0u;
    bool doBc5Tex1 = (flags & 2u) != 0u;
    bool tex0Mode5Alpha = (flags & 32u) != 0u;
    bool tex1AnisoAlign = (flags & 64u) != 0u;
    bool tex0AnisoAlign = (flags & 128u) != 0u;

    if (!skipTex0) {
        float4 px0[16];
        for (uint dy = 0u; dy < 4u; dy++) {
            for (uint dx = 0u; dx < 4u; dx++) {
                int2 p = min(base + int2(int(dx), int(dy)), maxC);
                px0[dy * 4u + dx] = round(clamp(src0.Load(int3(p, 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0)) * 255.0);
            }
        }
        if (tex0AnisoAlign) {
            aniso_sign_align_block(px0);
        }
        float4 w0 = tex0Mode5Alpha
            ? (uniW ? float4(1.0, 1.0, 1.0, 2.0) : float4(1.0, 1.25, 0.85, 2.0))
            : (uniW ? float4(1.0, 1.0, 1.0, 1.0) : float4(1.0, 1.25, 0.85, 1.15));
        Bc7Cand c0 = encode_bc7_mode6(px0, w0);
        if (tex0Mode5Alpha) {
            Bc7Cand m5a = encode_bc7_mode5(px0, 0u, w0);
            if (m5a.err < c0.err) c0 = m5a;
        }
        bcOut0[outIdx] = c0.bits;
    }

    if (!skipTex1) {
        float4 px1[16];
        for (uint dy = 0u; dy < 4u; dy++) {
            for (uint dx = 0u; dx < 4u; dx++) {
                int2 p = min(base + int2(int(dx), int(dy)), maxC);
                px1[dy * 4u + dx] = round(clamp(src1.Load(int3(p, 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0)) * 255.0);
            }
        }
        if (tex1AnisoAlign) {
            aniso_sign_align_block(px1);
        }
        if (doBc5Tex1) {
            float nx[16];
            float ny[16];
            for (uint i = 0u; i < 16u; i++) { nx[i] = px1[i].x; ny[i] = px1[i].y; }
            uint2 rBlk = encode_bc4_channel(nx);
            uint2 gBlk = encode_bc4_channel(ny);
            bcOut1[outIdx] = uint4(rBlk.x, rBlk.y, gBlk.x, gBlk.y);
        } else {
            bool normalW = ((flags & 256u) != 0u) && !uniW && !tex1AnisoAlign;
            float4 wN = uniW
                ? float4(1.0, 1.0, 1.0, 1.0)
                : (normalW ? float4(2.8, 2.8, 0.75, 0.90) : float4(1.45, 1.45, 1.0, 0.85));
            Bc7Cand best1 = encode_bc7_mode6(px1, wN);
            if (doMode5Tex1) {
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
