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
                  //   bit12 (4096): FLAG_TEX0_COLOR_ALPHA (Adaptive Mode 6 + Mode 5/4 rot=0 independent roughness/alpha indices on Tex0 with perceptual color weights!)
    float4 meta;  // cs_mip_joint_ext: (alphaSlotF[-1 if none else 0..3], alphaCutoff, normalRange[<=0 => 1.0], mipFlags[bit0=FLAG_LINEAR_ALBEDO_MIP])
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
[[vk::binding(9, 0)]] RWStructuredBuffer<Atomic<uint>> alphaHist; // [0..255] mip bins, [256] mip0 passCount, [257] mip0 totalCount, [258..263] pad, [264..65799] 256x256 Bayer sub-hist
[[vk::binding(10, 0)]] RWStructuredBuffer<float4> alphaScale;     // [0] = float4(scale_m, C_0, a_q, tieActive), [1] = float4(bCut, sCut, rem, 0)

uint bayer8(uint x, uint y) {
    uint x0 = x & 1u, y0 = y & 1u;
    uint x1 = (x >> 1u) & 1u, y1 = (y >> 1u) & 1u;
    uint x2 = (x >> 2u) & 1u, y2 = (y >> 2u) & 1u;
    uint x3 = (x >> 3u) & 1u, y3 = (y >> 3u) & 1u;
    uint v = 0u;
    v |= (((x0 ^ y0) << 1u) | y0) << 6u;
    v |= (((x1 ^ y1) << 1u) | y1) << 4u;
    v |= (((x2 ^ y2) << 1u) | y2) << 2u;
    v |= (((x3 ^ y3) << 1u) | y3);
    return v;
}

uint feistel16(uint x) {
    uint L = (x >> 8u) & 0xFFu;
    uint R = x & 0xFFu;
    uint t;
    t = L ^ (((R * 173u + 0xA5u) ^ (R >> 3u)) & 0xFFu); L = R; R = t;
    t = L ^ (((R * 197u + 0x5Au) ^ (R >> 4u)) & 0xFFu); L = R; R = t;
    t = L ^ (((R * 227u + 0x3Cu) ^ (R >> 3u)) & 0xFFu); L = R; R = t;
    t = L ^ (((R * 251u + 0xC3u) ^ (R >> 4u)) & 0xFFu); L = R; R = t;
    return (L << 8u) | R;
}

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
    uint srcW = u_bcn.dims.z;
    uint srcH = u_bcn.dims.w;

    int alphaSlot = int(round(u_bcn.meta.x));
    float nr = u_bcn.meta.z > 0.0 ? clamp(u_bcn.meta.z, 0.05, 1.0) : 1.0;
    bool linearAlb = u_bcn.meta.w >= 0.5;
    float tie = (((gid.x ^ gid.y) & 1u) == 0u) ? (0.125 / 255.0) : (-0.125 / 255.0);

    float3 alb_acc = float3(0.0, 0.0, 0.0);
    float3 avg_N = float3(0.0, 0.0, 0.0);
    float r_avg = 0.0;
    float ao_avg = 0.0;
    float h_avg = 0.0;
    float4 ext_avg = float4(0.0, 0.0, 0.0, 0.0);
    float alphaBox = 1.0;

    if (srcW == dstW * 2u && srcH == dstH * 2u) {
        int2 m = int2(int(srcW) - 1, int(srcH) - 1);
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

        float w00 = 0.25;
        float w10 = 0.25;
        float w01 = 0.25;
        float w11 = 0.25;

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

        if (linearAlb) {
            alb_acc = w00 * a00.rgb + w10 * a10.rgb + w01 * a01.rgb + w11 * a11.rgb;
        } else {
            alb_acc = w00 * s2l(a00.rgb) + w10 * s2l(a10.rgb) + w01 * s2l(a01.rgb) + w11 * s2l(a11.rgb);
        }
        if (nr < 0.9999) {
            avg_N = w00 * unpack_n_range(n00.xy, nr) + w10 * unpack_n_range(n10.xy, nr) + w01 * unpack_n_range(n01.xy, nr) + w11 * unpack_n_range(n11.xy, nr);
        } else {
            avg_N = w00 * unpack_n(n00.xy) + w10 * unpack_n(n10.xy) + w01 * unpack_n(n01.xy) + w11 * unpack_n(n11.xy);
        }
        r_avg   = w00 * a00.a + w10 * a10.a + w01 * a01.a + w11 * a11.a;
        ao_avg  = w00 * n00.b + w10 * n10.b + w01 * n01.b + w11 * n11.b;
        h_avg   = w00 * n00.a + w10 * n10.a + w01 * n01.a + w11 * n11.a;
        ext_avg = w00 * e00   + w10 * e10   + w01 * e01   + w11 * e11;
    } else {
        // Exact 1D separable box-filter coverage weights for odd/non-POT extents (composed with cutout alpha-weighting!)
        float aX = float(gid.x) * float(srcW) / float(dstW);
        float bX = float(gid.x + 1u) * float(srcW) / float(dstW);
        float aY = float(gid.y) * float(srcH) / float(dstH);
        float bY = float(gid.y + 1u) * float(srcH) / float(dstH);
        int x0 = int(floor(aX));
        int x1 = min(min(int(ceil(bX)) - 1, int(srcW) - 1), x0 + 3);
        int y0 = int(floor(aY));
        int y1 = min(min(int(ceil(bY)) - 1, int(srcH) - 1), y0 + 3);

        bool useAlphaW = (alphaSlot >= 0 && alphaSlot < 4);
        uint as = useAlphaW ? uint(alphaSlot) : 0u;
        float wBoxSum = 0.0;
        float wAlphaSum = 0.0;
        if (useAlphaW) {
            for (int iy = y0; iy <= y1; iy++) {
                float wy = max(min(float(iy + 1), bY) - max(float(iy), aY), 0.0);
                if (wy <= 1e-6) continue;
                for (int ix = x0; ix <= x1; ix++) {
                    float wx = max(min(float(ix + 1), bX) - max(float(ix), aX), 0.0);
                    if (wx <= 1e-6) continue;
                    float wb = wx * wy;
                    float ca = pick_ch4(srcExt.Load(int3(ix, iy, 0)), as);
                    wBoxSum += wb;
                    wAlphaSum += wb * ca;
                }
            }
            alphaBox = wAlphaSum / max(wBoxSum, 1e-6);
        }

        bool applyAlphaW = useAlphaW && (wAlphaSum > 1e-4);
        float wSum = 0.0;
        for (int iy = y0; iy <= y1; iy++) {
            float wy = max(min(float(iy + 1), bY) - max(float(iy), aY), 0.0);
            if (wy <= 1e-6) continue;
            for (int ix = x0; ix <= x1; ix++) {
                float wx = max(min(float(ix + 1), bX) - max(float(ix), aX), 0.0);
                if (wx <= 1e-6) continue;
                float wb = wx * wy;
                float4 aT = src0.Load(int3(ix, iy, 0));
                float4 nT = src1.Load(int3(ix, iy, 0));
                float4 eT = srcExt.Load(int3(ix, iy, 0));
                float w = applyAlphaW ? (wb * pick_ch4(eT, as)) : wb;
                alb_acc += w * (linearAlb ? aT.rgb : s2l(aT.rgb));
                avg_N   += w * (nr < 0.9999 ? unpack_n_range(nT.xy, nr) : unpack_n(nT.xy));
                r_avg   += w * aT.a;
                ao_avg  += w * nT.b;
                h_avg   += w * nT.a;
                ext_avg += w * eT;
                wSum    += w;
            }
        }
        float invW = 1.0 / max(wSum, 1e-6);
        alb_acc *= invW;
        avg_N   *= invW;
        r_avg   *= invW;
        ao_avg  *= invW;
        h_avg   *= invW;
        ext_avg *= invW;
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

    if (alphaSlot >= 0 && alphaSlot < 4) {
        ext_avg = set_ch4(ext_avg, uint(alphaSlot), clamp(alphaBox, 0.0, 1.0));
    }

    dst0.Store(gid.xy, float4(alb_out, r_mip));
    dst1.Store(gid.xy, float4(0.5 + 0.5 * nxy_out.x, 0.5 + 0.5 * nxy_out.y, ao_avg, h_avg));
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
        uint s = bayer8(gid.x & 15u, gid.y & 15u);
        alphaHist[bucket].add(1u);
        alphaHist[264u + bucket * 256u + s].add(1u);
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
    float tieActive = 0.0;
    uint bCutOut = 0u;
    uint sCutOut = 0u;
    uint remOut  = 0u;
    if (totalN >= 16u && c0 > 1e-4 && c0 < 0.9999) {
        float target = c0 * float(totalN);
        uint targetInt = uint(clamp(floor(target + 0.5), 0.0, float(totalN)));
        uint countAbove = 0u;
        bool found = false;
        for (int b = 255; b >= 1; b--) {
            uint cnt = alphaHist[uint(b)].load();
            uint prevCumU = countAbove;
            uint cumU = countAbove + cnt;
            if (float(cumU) >= target) {
                float prevCum = float(prevCumU);
                float cum = float(cumU);
                float frac = (cnt > 0u) ? clamp((target - prevCum) / float(cnt), 0.0, 1.0) : 0.5;
                float binPos = (float(b) + 0.5) - frac;
                a_q = clamp(binPos / 255.0, 1.0 / 255.0, 1.0);
                s_m = clamp(cutoff / a_q, minSc, maxSc);
                // When a single quantized alpha bin spans > 1.5 pp around target coverage OR > 4%
                // of mip texels cluster inside the BC7 knife-edge zone around cutoff, solve exact-quota
                // deterministic 2D Bayer (16x16) + Feistel16 strided-peer tie-break inside alphaScale[1].
                float bestDiscErr = min(abs(prevCum - target), abs(cum - target));
                uint dangerCnt = 0u;
                for (uint k = 1u; k <= 255u; k++) {
                    float aK = clamp(float(k) * (1.0 / 255.0) * s_m, 0.0, 1.0);
                    if (abs(aK - cutoff) < (6.5 / 255.0)) {
                        dangerCnt += alphaHist[k].load();
                    }
                }
                bool reachable = (((float(b) + 0.5) * (1.0 / 255.0) * maxSc) >= cutoff)
                              && (((float(b) - 0.5) * (1.0 / 255.0) * minSc) <= cutoff);
                if (reachable && ((cnt > 1u && bestDiscErr > 0.015 * float(totalN)) || (float(dangerCnt) > 0.04 * float(totalN)))) {
                    uint quota = (targetInt > prevCumU) ? min(targetInt - prevCumU, cnt) : 0u;
                    bCutOut = uint(b);
                    tieActive = 1.0;
                    if (quota == 0u) {
                        sCutOut = 0u;
                        remOut = 0u;
                    } else if (quota >= cnt) {
                        sCutOut = 256u;
                        remOut = 0u;
                    } else {
                        uint subBase = 264u + uint(b) * 256u;
                        uint subAcc = 0u;
                        sCutOut = 256u;
                        remOut = 0u;
                        for (uint s = 0u; s < 256u; s++) {
                            uint sc = alphaHist[subBase + s].load();
                            if (subAcc + sc >= quota) {
                                if (subAcc + sc == quota) {
                                    sCutOut = s + 1u;
                                    remOut = 0u;
                                } else {
                                    sCutOut = s;
                                    remOut = quota - subAcc;
                                }
                                break;
                            }
                            subAcc += sc;
                        }
                    }
                }
                found = true;
                break;
            }
            countAbove = cumU;
        }
        if (!found) {
            a_q = 1.0 / 255.0;
            s_m = maxSc;
        }
    }
    alphaScale[0] = float4(s_m, c0, a_q, tieActive);
    alphaScale[1] = float4(float(bCutOut), float(sCutOut), float(remOut), 0.0);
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
    float4 sc0 = alphaScale[0];
    float s_m = sc0.x;
    float tieActive = sc0.w;
    float4 v = srcExt.Load(int3(int(gid.x), int(gid.y), 0));
    float a = clamp(pick_ch4(v, alphaSlot), 0.0, 1.0);
    float aScaled = clamp(a * s_m, 0.0, 1.0);

    if (tieActive > 0.5) {
        float cutoff = u_bcn.meta.x > 0.0 ? u_bcn.meta.x : 0.5;
        float margin = 8.5 / 255.0;
        float hiVal = min(cutoff + margin, 1.0);
        float loVal = max(cutoff - margin, 0.0);
        float4 sc1 = alphaScale[1];
        uint bCut = uint(round(sc1.x));
        uint sCut = uint(round(sc1.y));
        uint rem  = uint(round(sc1.z));
        uint bucket = min(uint(floor(a * 255.0 + 0.5)), 255u);
        if (bucket > bCut) {
            aScaled = max(aScaled, hiVal);
        } else if (bucket < bCut) {
            aScaled = min(aScaled, loVal);
        } else {
            // Exact-quota deterministic 2D Bayer (16x16) + Feistel16 strided-peer ranking:
            // 0 extra loads for 100% of <=16^2 mips and >99.6% of >=32^2 pixels; exact quota for ALL masks & phases!
            uint s = bayer8(gid.x & 15u, gid.y & 15u);
            if (s < sCut) {
                aScaled = hiVal;
            } else if (s > sCut || rem == 0u) {
                aScaled = loVal;
            } else {
                uint rx = gid.x & 15u;
                uint ry = gid.y & 15u;
                uint myQx = gid.x >> 4u;
                uint myQy = gid.y >> 4u;
                uint myKey = feistel16((myQy << 8u) | myQx);
                uint rank = 0u;
                for (uint py = ry; py < h; py += 16u) {
                    uint qy = py >> 4u;
                    for (uint px = rx; px < w; px += 16u) {
                        uint qx = px >> 4u;
                        uint peerKey = feistel16((qy << 8u) | qx);
                        if (peerKey < myKey) {
                            float pa = clamp(pick_ch4(srcExt.Load(int3(int(px), int(py), 0)), alphaSlot), 0.0, 1.0);
                            uint pb = min(uint(floor(pa * 255.0 + 0.5)), 255u);
                            if (pb == bCut) {
                                rank += 1u;
                            }
                        }
                    }
                }
                aScaled = (rank < rem) ? hiVal : loVal;
            }
        }
    }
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
    bool tex0ColorAlpha = (flags & 4096u) != 0u;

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
            ? (uniW ? float4(1.0, 1.0, 1.0, 4.0) : float4(1.0, 1.25, 0.85, 4.0))
            : (uniW ? float4(1.0, 1.0, 1.0, 1.0) : float4(1.0, 1.25, 0.85, 1.15));
        Bc7Cand c0 = encode_bc7_mode6(px0, w0);
        if (tex0ColorAlpha && !tex0Mode5Alpha && !tex0AnisoAlign) {
            encode_bc7_rot_m5_m4(px0, 0u, w0, c0);
        } else if (tex0Mode5Alpha) {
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
                if (normalW) {
                    for (uint rot = 1u; rot <= 2u; rot++) {
                        encode_bc7_rot_m5_m4(px1, rot, wN, best1);
                    }
                } else {
                    for (uint rot = 1u; rot <= 2u; rot++) {
                        Bc7Cand m5 = encode_bc7_mode5(px1, rot, wN);
                        if (m5.err < best1.err) best1 = m5;
                    }
                }
            }
            bcOut1[outIdx] = best1.bits;
        }
    }
}
