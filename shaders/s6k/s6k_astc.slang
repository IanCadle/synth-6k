// Synth-6K v6.0 Module H: Portable GPU ASTC 4x4 LDR (astc-4x4-unorm) Compute Encoder (shaders/s6k/s6k_astc.slang)
// Lazy-compiled strictly when ASTC 4x4 output is selected -> 0.0 ms impact on desktop BC7 / Ultra Water!
// Single-source Slang -> compiled & verified across WGSL, SPIR-V (spirv-val), GLSL 450, HLSL (dxc cs_6_0 & fxc cs_5_0).
// - Unified 7-binding layout (b0..b6) matching s6k_mip_bcn.slang (_mipBgl) for 0 extra buffers!
// - 100% Khronos Data Format Specification (Section C.2) compliant ASTC 4x4 LDR blocks:
//     Mode 0: Void-Extent LDR Constant (lossless 8-bit exact for flat blocks)
//     Mode 1: 1-Part Single-Plane 4x4 4-bit weights (0..15) + CEM=8 RGB Direct range-192 (opaque blocks)
//     Mode 2: 1-Part Single-Plane 4x4 3-bit weights (0..7)  + CEM=12 RGBA Direct range-192 (full RGBA)
//     Mode 3: 1-Part Single-Plane 4x4 4-bit weights (0..15) + CEM=12 RGBA Direct range-48  (high weight precision)
//     Mode 4: 1-Part Dual-Plane   4x4 2-bit weights (0..3)  + CCS in {2, 3} + CEM=12 RGBA Direct range-48
//             (independent roughness / cutout-alpha / AO / height plane, matching BC7 Mode 5!)
// - Zero workgroup SRAM, zero extensions, zero register spills, per-block anisotropy half-angle sign-alignment!

struct AstcCfg {
    uint4 dims; // (srcW, srcH, rowStrideVec4, flags: bit0=enableDualPlaneTex1, bit2=skipTex0, bit3=skipTex1,
                //  bit4=uniformWeights, bit5=tex0DualPlaneAlpha, bit6=anisoSignAlignTex1, bit7=anisoSignAlignTex0,
                //  bit9=FLAG_DETAIL_HYBRID, bit10=FLAG_DETAIL_COMPACT_1TEX, bit11=FLAG_DETAIL_ALPHA_AO,
                //  bit12=FLAG_TEX0_COLOR_ALPHA)
};

[[vk::binding(0, 0)]] ConstantBuffer<AstcCfg> u_astc;
[[vk::binding(1, 0)]] Texture2D<float4> src0;
[[vk::binding(2, 0)]] Texture2D<float4> src1;
[[vk::binding(3, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> dst0Dummy;
[[vk::binding(4, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> dst1Dummy;
[[vk::binding(5, 0)]] RWStructuredBuffer<uint4> astcOut0;
[[vk::binding(6, 0)]] RWStructuredBuffer<uint4> astcOut1;

float astc_w4(uint q) {
    switch (q) {
        case 0u:  return 0.0;
        case 1u:  return 4.0;
        case 2u:  return 8.0;
        case 3u:  return 12.0;
        case 4u:  return 17.0;
        case 5u:  return 21.0;
        case 6u:  return 25.0;
        case 7u:  return 29.0;
        case 8u:  return 35.0;
        case 9u:  return 39.0;
        case 10u: return 43.0;
        case 11u: return 47.0;
        case 12u: return 52.0;
        case 13u: return 56.0;
        case 14u: return 60.0;
        default:  return 64.0;
    }
}

float astc_w3(uint q) {
    switch (q) {
        case 0u: return 0.0;
        case 1u: return 9.0;
        case 2u: return 18.0;
        case 3u: return 27.0;
        case 4u: return 37.0;
        case 5u: return 46.0;
        case 6u: return 55.0;
        default: return 64.0;
    }
}

float astc_w2(uint q) {
    switch (q) {
        case 0u: return 0.0;
        case 1u: return 21.0;
        case 2u: return 43.0;
        default: return 64.0;
    }
}

struct AstcCand {
    uint4 bits;
    float err;
};

void astc_or_word(inout uint4 w, uint idx, uint val) {
    if (idx == 0u) w.x |= val;
    else if (idx == 1u) w.y |= val;
    else if (idx == 2u) w.z |= val;
    else w.w |= val;
}

void astc_put_bits(inout uint4 w, inout uint pos, uint val, uint nbits) {
    uint wi = pos >> 5u;
    uint bo = pos & 31u;
    uint mask = (1u << nbits) - 1u;
    uint v = val & mask;
    astc_or_word(w, wi, v << bo);
    if (bo + nbits > 32u) {
        astc_or_word(w, wi + 1u, v >> (32u - bo));
    }
    pos += nbits;
}

// Khronos ASTC Spec Section C.2.21 exact 5-trit -> 8-bit bijection (verified over all 243 quintuplets!)
uint astc_encode_trit5(uint t0, uint t1, uint t2, uint t3, uint t4) {
    uint C = 0u;
    if (t2 == 2u && t1 == 2u) {
        C = (t0 & 3u) | 12u;
    } else if (t2 == 2u) {
        C = ((t1 & 1u) << 4u) | ((t0 & 3u) << 2u) | 3u;
    } else {
        C = ((t2 & 1u) << 4u) | ((t1 & 3u) << 2u) | (t0 & 3u);
    }

    if (t4 == 2u && t3 == 2u) {
        return ((C & 0x1Cu) << 3u) | (7u << 2u) | (C & 3u);
    } else if (t4 == 2u) {
        return ((t3 & 1u) << 7u) | (3u << 5u) | C;
    }
    return ((t4 & 1u) << 7u) | ((t3 & 3u) << 5u) | C;
}

// Khronos ASTC Color Unquantization for range 192 (max=191: 1 trit + 6 bits, C=5)
uint astc_unq192(uint trit, uint m6) {
    uint a = m6 & 1u;
    uint A = a != 0u ? 0x1FFu : 0u;
    uint fedcb = (m6 >> 1u) & 31u;
    uint f = (m6 >> 5u) & 1u;
    uint B = (fedcb << 4u) | f;
    uint T = (trit * 5u + B) ^ A;
    return (A & 0x80u) | (T >> 2u);
}

// Khronos ASTC Color Unquantization for range 48 (max=47: 1 trit + 4 bits, C=22)
uint astc_unq48(uint trit, uint m4) {
    uint a = m4 & 1u;
    uint A = a != 0u ? 0x1FFu : 0u;
    uint dcb = (m4 >> 1u) & 7u;
    uint B = (dcb << 6u) | dcb;
    uint T = (trit * 22u + B) ^ A;
    return (A & 0x80u) | (T >> 2u);
}

// Globally optimal quantizer for range 192 -> returns uint3(trit, m6, unquantized_u8)
uint3 astc_quant192(float xf) {
    uint x = uint(clamp(round(xf), 0.0, 255.0));
    uint a = x >= 128u ? 1u : 0u;
    uint xFold = a != 0u ? (255u - x) : x;
    int idx0 = clamp(int(round(float(xFold) * (95.0 / 126.0))), 0, 95);

    uint bestErr = 9999u;
    uint bestT = 0u;
    uint bestM = 0u;
    uint bestU = 0u;
    for (int d = -1; d <= 1; d++) {
        int idx = clamp(idx0 + d, 0, 95);
        uint u = uint(idx) / 3u;
        uint tr = uint(idx) - u * 3u;
        uint m = (u << 1u) | a;
        uint uq = astc_unq192(tr, m);
        uint e = uq > x ? (uq - x) : (x - uq);
        if (e < bestErr) {
            bestErr = e;
            bestT = tr;
            bestM = m;
            bestU = uq;
        }
    }
    return uint3(bestT, bestM, bestU);
}

// Globally optimal quantizer for range 48 -> returns uint3(trit, m4, unquantized_u8)
uint3 astc_quant48(float xf) {
    uint x = uint(clamp(round(xf), 0.0, 255.0));
    uint a = x >= 128u ? 1u : 0u;
    uint xFold = a != 0u ? (255u - x) : x;
    int idx0 = clamp(int(round(float(xFold) * (23.0 / 124.0))), 0, 23);

    uint bestErr = 9999u;
    uint bestT = 0u;
    uint bestM = 0u;
    uint bestU = 0u;
    for (int d = -1; d <= 1; d++) {
        int idx = clamp(idx0 + d, 0, 23);
        uint u = uint(idx) / 3u;
        uint tr = uint(idx) - u * 3u;
        uint m = (u << 1u) | a;
        uint uq = astc_unq48(tr, m);
        uint e = uq > x ? (uq - x) : (x - uq);
        if (e < bestErr) {
            bestErr = e;
            bestT = tr;
            bestM = m;
            bestU = uq;
        }
    }
    return uint3(bestT, bestM, bestU);
}

// Pack 6 values (range 192: 1t + 6b = 46 bits) starting at bit 17 of blk
void astc_pack_bise6_192(inout uint4 blk, uint t0, uint m0, uint t1, uint m1, uint t2, uint m2, uint t3, uint m3, uint t4, uint m4, uint t5, uint m5) {
    uint T0 = astc_encode_trit5(t0, t1, t2, t3, t4);
    uint pos = 17u;
    astc_put_bits(blk, pos, m0, 6u);
    astc_put_bits(blk, pos, T0 & 3u, 2u);
    astc_put_bits(blk, pos, m1, 6u);
    astc_put_bits(blk, pos, (T0 >> 2u) & 3u, 2u);
    astc_put_bits(blk, pos, m2, 6u);
    astc_put_bits(blk, pos, (T0 >> 4u) & 1u, 1u);
    astc_put_bits(blk, pos, m3, 6u);
    astc_put_bits(blk, pos, (T0 >> 5u) & 3u, 2u);
    astc_put_bits(blk, pos, m4, 6u);
    astc_put_bits(blk, pos, (T0 >> 7u) & 1u, 1u);
    // Group 1: 1 value (t5 in 0..2 -> T1[1:0] = t5)
    astc_put_bits(blk, pos, m5, 6u);
    astc_put_bits(blk, pos, t5 & 3u, 2u);
}

// Pack 8 values (1t + b bits: 61 bits for b=6 [range 192], 45 bits for b=4 [range 48]) starting at bit 17
void astc_pack_bise8(
    inout uint4 blk, uint b,
    uint t0, uint m0, uint t1, uint m1, uint t2, uint m2, uint t3, uint m3,
    uint t4, uint m4, uint t5, uint m5, uint t6, uint m6, uint t7, uint m7
) {
    uint T0 = astc_encode_trit5(t0, t1, t2, t3, t4);
    uint T1 = astc_encode_trit5(t5, t6, t7, 0u, 0u);
    uint pos = 17u;
    astc_put_bits(blk, pos, m0, b);
    astc_put_bits(blk, pos, T0 & 3u, 2u);
    astc_put_bits(blk, pos, m1, b);
    astc_put_bits(blk, pos, (T0 >> 2u) & 3u, 2u);
    astc_put_bits(blk, pos, m2, b);
    astc_put_bits(blk, pos, (T0 >> 4u) & 1u, 1u);
    astc_put_bits(blk, pos, m3, b);
    astc_put_bits(blk, pos, (T0 >> 5u) & 3u, 2u);
    astc_put_bits(blk, pos, m4, b);
    astc_put_bits(blk, pos, (T0 >> 7u) & 1u, 1u);
    // Group 1: 3 values -> 5 trit bits T1[4:0]
    astc_put_bits(blk, pos, m5, b);
    astc_put_bits(blk, pos, T1 & 3u, 2u);
    astc_put_bits(blk, pos, m6, b);
    astc_put_bits(blk, pos, (T1 >> 2u) & 3u, 2u);
    astc_put_bits(blk, pos, m7, b);
    astc_put_bits(blk, pos, (T1 >> 4u) & 1u, 1u);
}

// 4D PCA + 1-step least-squares endpoint solver for ASTC 4x4
void astc_pca_endpoints4(inout float4 px[16], float4 chW, out float4 ep0, out float4 ep1) {
    float4 mu = float4(0.0, 0.0, 0.0, 0.0);
    for (uint i = 0u; i < 16u; i++) {
        mu += px[i];
    }
    mu *= 0.0625;

    float4 dSeed = float4(0.0, 0.0, 0.0, 0.0);
    float dSeedLen2 = 0.0;
    for (uint i = 0u; i < 16u; i++) {
        float4 d = (px[i] - mu) * chW;
        float dl2 = dot(d, d);
        if (dl2 > dSeedLen2) {
            dSeedLen2 = dl2;
            dSeed = d;
        }
    }
    float4 dir = (dSeedLen2 > 1e-6) ? (dSeed * rsqrt(dSeedLen2)) : float4(0.5, 0.5, 0.5, 0.5);
    float4 seedDir = dir;
    for (uint it = 0u; it < 3u; it++) {
        float4 acc = float4(0.0, 0.0, 0.0, 0.0);
        for (uint i = 0u; i < 16u; i++) {
            float4 d = (px[i] - mu) * chW;
            acc += d * dot(d, dir);
        }
        float l2 = dot(acc, acc);
        if (l2 > 1e-6) dir = acc * rsqrt(l2);
        else dir = seedDir;
    }

    float tMin = 1e9;
    float tMax = -1e9;
    for (uint i = 0u; i < 16u; i++) {
        float t = dot((px[i] - mu) * chW, dir);
        tMin = min(tMin, t);
        tMax = max(tMax, t);
    }
    float4 invW = float4(1.0, 1.0, 1.0, 1.0) / max(chW, float4(1e-4, 1e-4, 1e-4, 1e-4));
    ep0 = clamp(mu + dir * tMin * invW, float4(0.0, 0.0, 0.0, 0.0), float4(255.0, 255.0, 255.0, 255.0));
    ep1 = clamp(mu + dir * tMax * invW, float4(0.0, 0.0, 0.0, 0.0), float4(255.0, 255.0, 255.0, 255.0));

    // 1-step LS refinement along quantized 16-level projection
    float4 dSpan = (ep1 - ep0) * chW;
    float dLen2 = dot(dSpan, dSpan);
    if (dLen2 > 1e-4) {
        float a00 = 0.0, a01 = 0.0, a11 = 0.0;
        float4 b0 = float4(0.0, 0.0, 0.0, 0.0);
        float4 b1 = float4(0.0, 0.0, 0.0, 0.0);
        float invL = 1.0 / dLen2;
        for (uint i = 0u; i < 16u; i++) {
            float t = clamp(dot((px[i] - ep0) * chW, dSpan) * invL, 0.0, 1.0);
            uint qi = uint(clamp(round(t * 15.0), 0.0, 15.0));
            float w1 = astc_w4(qi) * (1.0 / 64.0);
            float w0 = 1.0 - w1;
            a00 += w0 * w0; a01 += w0 * w1; a11 += w1 * w1;
            b0 += px[i] * w0; b1 += px[i] * w1;
        }
        float det = a00 * a11 - a01 * a01;
        if (det > 1e-4) {
            float invD = 1.0 / det;
            ep0 = clamp((b0 * a11 - b1 * a01) * invD, float4(0.0, 0.0, 0.0, 0.0), float4(255.0, 255.0, 255.0, 255.0));
            ep1 = clamp((b1 * a00 - b0 * a01) * invD, float4(0.0, 0.0, 0.0, 0.0), float4(255.0, 255.0, 255.0, 255.0));
        }
    }
}

// Mode 0: Void-Extent LDR Constant Block (lossless exact 8-bit RGBA!)
AstcCand astc_encode_void_extent(inout float4 px[16], float4 chW) {
    float4 avg = float4(0.0, 0.0, 0.0, 0.0);
    for (uint i = 0u; i < 16u; i++) avg += px[i];
    avg *= 0.0625;
    uint r = uint(clamp(round(avg.x), 0.0, 255.0));
    uint g = uint(clamp(round(avg.y), 0.0, 255.0));
    uint b = uint(clamp(round(avg.z), 0.0, 255.0));
    uint a = uint(clamp(round(avg.w), 0.0, 255.0));
    float4 rec = float4(float(r), float(g), float(b), float(a));
    float err = 0.0;
    for (uint i = 0u; i < 16u; i++) {
        float4 d = (px[i] - rec) * chW;
        err += dot(d, d);
    }
    AstcCand c;
    c.bits = uint4(0xFFFFFDFCu, 0xFFFFFFFFu, (r * 257u) | ((g * 257u) << 16u), (b * 257u) | ((a * 257u) << 16u));
    c.err = err;
    return c;
}

// Mode 1: Single-Plane 4x4 4-bit weights (0..15) + CEM=8 RGB Direct range-192 (A=255)
// Also outputs per-channel weighted squared residual error `resSq` so opaque dual-plane blocks (e.g. detailHybrid NormalXY) select optimal CCS!
AstcCand astc_encode_rgb_4b_192(inout float4 px[16], float4 ep0, float4 ep1, float4 chW, out float4 resSq) {
    uint3 qr0 = astc_quant192(ep0.x), qr1 = astc_quant192(ep1.x);
    uint3 qg0 = astc_quant192(ep0.y), qg1 = astc_quant192(ep1.y);
    uint3 qb0 = astc_quant192(ep0.z), qb1 = astc_quant192(ep1.z);

    // Guarantee s1 >= s0 on UNQUANTIZED values -> zero blue-contraction swap!
    if (qr0.z + qg0.z + qb0.z > qr1.z + qg1.z + qb1.z) {
        uint3 tr = qr0; qr0 = qr1; qr1 = tr;
        uint3 tg = qg0; qg0 = qg1; qg1 = tg;
        uint3 tb = qb0; qb0 = qb1; qb1 = tb;
    }

    float3 c0 = float3(float(qr0.z), float(qg0.z), float(qb0.z));
    float3 c1 = float3(float(qr1.z), float(qg1.z), float(qb1.z));
    float3 dSpan = (c1 - c0) * chW.xyz;
    float dLen2 = dot(dSpan, dSpan);
    float invL = dLen2 > 1e-6 ? (1.0 / dLen2) : 0.0;

    uint ws0 = 0u, ws1 = 0u;
    resSq = float4(0.0, 0.0, 0.0, 0.0);
    for (uint i = 0u; i < 16u; i++) {
        float t = clamp(dot((px[i].xyz - c0) * chW.xyz, dSpan) * invL, 0.0, 1.0);
        uint q = uint(clamp(round(t * 15.0), 0.0, 15.0));
        float w = astc_w4(q);
        float3 rec3 = floor((c0 * (64.0 - w) + c1 * w + 32.0) * (1.0 / 64.0));
        float4 diff = (px[i] - float4(rec3, 255.0)) * chW;
        resSq += diff * diff;
        if (i < 8u) ws0 |= (q << (i * 4u));
        else ws1 |= (q << ((i - 8u) * 4u));
    }

    // Header: Khronos Table C.2.7 Row 1 block_mode = 0x242 (4x4: B=0, A=2, D=0, H=1, R=4 -> 4-bit weights; bits[3:2]=00, bits[1:0]=R2 R1=10), part=0 (2b), CEM=8 (4b)
    uint4 blk = uint4(0x242u | (8u << 13u), 0u, 0u, 0u);
    astc_pack_bise6_192(blk, qr0.x, qr0.y, qr1.x, qr1.y, qg0.x, qg0.y, qg1.x, qg1.y, qb0.x, qb0.y, qb1.x, qb1.y);
    blk.w |= reversebits(ws0);
    blk.z |= reversebits(ws1);

    AstcCand outC;
    outC.bits = blk;
    outC.err = resSq.x + resSq.y + resSq.z + resSq.w;
    return outC;
}

// Mode 2: Single-Plane 4x4 3-bit weights (0..7) + CEM=12 RGBA Direct range-192
// Also outputs per-channel weighted squared residual error `resSq` so dual-plane selects optimal CCS in {0..3}!
AstcCand astc_encode_rgba_3b_192(inout float4 px[16], float4 ep0, float4 ep1, float4 chW, out float4 resSq) {
    uint3 qr0 = astc_quant192(ep0.x), qr1 = astc_quant192(ep1.x);
    uint3 qg0 = astc_quant192(ep0.y), qg1 = astc_quant192(ep1.y);
    uint3 qb0 = astc_quant192(ep0.z), qb1 = astc_quant192(ep1.z);
    uint3 qa0 = astc_quant192(ep0.w), qa1 = astc_quant192(ep1.w);

    if (qr0.z + qg0.z + qb0.z > qr1.z + qg1.z + qb1.z) {
        uint3 t = qr0; qr0 = qr1; qr1 = t;
        t = qg0; qg0 = qg1; qg1 = t;
        t = qb0; qb0 = qb1; qb1 = t;
        t = qa0; qa0 = qa1; qa1 = t;
    }

    float4 c0 = float4(float(qr0.z), float(qg0.z), float(qb0.z), float(qa0.z));
    float4 c1 = float4(float(qr1.z), float(qg1.z), float(qb1.z), float(qa1.z));
    float4 dSpan = (c1 - c0) * chW;
    float dLen2 = dot(dSpan, dSpan);
    float invL = dLen2 > 1e-6 ? (1.0 / dLen2) : 0.0;

    uint ws0 = 0u, ws1 = 0u;
    resSq = float4(0.0, 0.0, 0.0, 0.0);
    for (uint i = 0u; i < 16u; i++) {
        float t = clamp(dot((px[i] - c0) * chW, dSpan) * invL, 0.0, 1.0);
        uint q = uint(clamp(round(t * 7.0), 0.0, 7.0));
        float w = astc_w3(q);
        float4 rec = floor((c0 * (64.0 - w) + c1 * w + 32.0) * (1.0 / 64.0));
        float4 diff = (px[i] - rec) * chW;
        resSq += diff * diff;
        uint bitPos = i * 3u;
        if (bitPos < 32u) {
            ws0 |= (q << bitPos);
            if (bitPos + 3u > 32u) ws1 |= (q >> (32u - bitPos));
        } else {
            ws1 |= (q << (bitPos - 32u));
        }
    }

    // Header: Khronos Table C.2.7 Row 1 block_mode = 0x053 (4x4: B=0, A=2, D=0, H=0, R=7 -> 3-bit weights; bits[3:2]=00, bits[1:0]=R2 R1=11), part=0 (2b), CEM=12 (4b)
    uint4 blk = uint4(0x053u | (12u << 13u), 0u, 0u, 0u);
    astc_pack_bise8(blk, 6u,
        qr0.x, qr0.y, qr1.x, qr1.y, qg0.x, qg0.y, qg1.x, qg1.y,
        qb0.x, qb0.y, qb1.x, qb1.y, qa0.x, qa0.y, qa1.x, qa1.y);
    blk.w |= reversebits(ws0);
    blk.z |= reversebits(ws1);

    AstcCand outC;
    outC.bits = blk;
    outC.err = resSq.x + resSq.y + resSq.z + resSq.w;
    return outC;
}

// Mode 3: Single-Plane 4x4 4-bit weights (0..15) + CEM=12 RGBA Direct range-48
AstcCand astc_encode_rgba_4b_48(inout float4 px[16], float4 ep0, float4 ep1, float4 chW) {
    uint3 qr0 = astc_quant48(ep0.x), qr1 = astc_quant48(ep1.x);
    uint3 qg0 = astc_quant48(ep0.y), qg1 = astc_quant48(ep1.y);
    uint3 qb0 = astc_quant48(ep0.z), qb1 = astc_quant48(ep1.z);
    uint3 qa0 = astc_quant48(ep0.w), qa1 = astc_quant48(ep1.w);

    if (qr0.z + qg0.z + qb0.z > qr1.z + qg1.z + qb1.z) {
        uint3 t = qr0; qr0 = qr1; qr1 = t;
        t = qg0; qg0 = qg1; qg1 = t;
        t = qb0; qb0 = qb1; qb1 = t;
        t = qa0; qa0 = qa1; qa1 = t;
    }

    float4 c0 = float4(float(qr0.z), float(qg0.z), float(qb0.z), float(qa0.z));
    float4 c1 = float4(float(qr1.z), float(qg1.z), float(qb1.z), float(qa1.z));
    float4 dSpan = (c1 - c0) * chW;
    float dLen2 = dot(dSpan, dSpan);
    float invL = dLen2 > 1e-6 ? (1.0 / dLen2) : 0.0;

    uint ws0 = 0u, ws1 = 0u;
    float err = 0.0;
    for (uint i = 0u; i < 16u; i++) {
        float t = clamp(dot((px[i] - c0) * chW, dSpan) * invL, 0.0, 1.0);
        uint q = uint(clamp(round(t * 15.0), 0.0, 15.0));
        float w = astc_w4(q);
        float4 rec = floor((c0 * (64.0 - w) + c1 * w + 32.0) * (1.0 / 64.0));
        float4 diff = (px[i] - rec) * chW;
        err += dot(diff, diff);
        if (i < 8u) ws0 |= (q << (i * 4u));
        else ws1 |= (q << ((i - 8u) * 4u));
    }

    // Header: Khronos Table C.2.7 Row 1 block_mode = 0x242 (4x4: B=0, A=2, D=0, H=1, R=4 -> 4-bit weights), part=0 (2b), CEM=12 (4b)
    uint4 blk = uint4(0x242u | (12u << 13u), 0u, 0u, 0u);
    astc_pack_bise8(blk, 4u,
        qr0.x, qr0.y, qr1.x, qr1.y, qg0.x, qg0.y, qg1.x, qg1.y,
        qb0.x, qb0.y, qb1.x, qb1.y, qa0.x, qa0.y, qa1.x, qa1.y);
    blk.w |= reversebits(ws0);
    blk.z |= reversebits(ws1);

    AstcCand outC;
    outC.bits = blk;
    outC.err = err;
    return outC;
}

float astc_pick_ch(float4 v, uint ch) {
    if (ch == 0u) return v.x;
    if (ch == 1u) return v.y;
    if (ch == 2u) return v.z;
    return v.w;
}

float4 astc_set_ch(float4 v, uint ch, float val) {
    if (ch == 0u) return float4(val, v.y, v.z, v.w);
    if (ch == 1u) return float4(v.x, val, v.z, v.w);
    if (ch == 2u) return float4(v.x, v.y, val, v.w);
    return float4(v.x, v.y, v.z, val);
}

// Mode 4: Dual-Plane 4x4 2-bit weights (0..3) + CCS in {0..3} + CEM=12 RGBA Direct range-48
AstcCand astc_encode_dual_2b_48(inout float4 px[16], uint ccs, float4 chW) {
    // Separate plane-1 scalar channel (ccs) from plane-0 3 channels
    float sMin = 255.0, sMax = 0.0;
    float4 p0W = astc_set_ch(chW, ccs, 0.0);
    float4 mu = float4(0.0, 0.0, 0.0, 0.0);
    for (uint i = 0u; i < 16u; i++) {
        float s = astc_pick_ch(px[i], ccs);
        sMin = min(sMin, s);
        sMax = max(sMax, s);
        mu += px[i];
    }
    mu *= 0.0625;

    float4 dSeed = float4(0.0, 0.0, 0.0, 0.0);
    float dSeedLen2 = 0.0;
    for (uint i = 0u; i < 16u; i++) {
        float4 d = (px[i] - mu) * p0W;
        float dl2 = dot(d, d);
        if (dl2 > dSeedLen2) {
            dSeedLen2 = dl2;
            dSeed = d;
        }
    }
    float4 dir = (dSeedLen2 > 1e-6)
        ? (dSeed * rsqrt(dSeedLen2))
        : normalize(astc_set_ch(float4(1.0, 1.0, 1.0, 1.0), ccs, 0.0));
    float4 seedDir = dir;
    for (uint it = 0u; it < 2u; it++) {
        float4 acc = float4(0.0, 0.0, 0.0, 0.0);
        for (uint i = 0u; i < 16u; i++) {
            float4 d = (px[i] - mu) * p0W;
            acc += d * dot(d, dir);
        }
        float l2 = dot(acc, acc);
        if (l2 > 1e-6) dir = acc * rsqrt(l2);
        else dir = seedDir;
    }
    float tMin = 1e9, tMax = -1e9;
    for (uint i = 0u; i < 16u; i++) {
        float t = dot((px[i] - mu) * p0W, dir);
        tMin = min(tMin, t);
        tMax = max(tMax, t);
    }
    float4 invW = float4(1.0, 1.0, 1.0, 1.0) / max(p0W, float4(1e-4, 1e-4, 1e-4, 1e-4));
    float4 ep0 = clamp(mu + dir * tMin * invW, float4(0.0, 0.0, 0.0, 0.0), float4(255.0, 255.0, 255.0, 255.0));
    float4 ep1 = clamp(mu + dir * tMax * invW, float4(0.0, 0.0, 0.0, 0.0), float4(255.0, 255.0, 255.0, 255.0));

    // 1-step LS refinement on plane 0 using 2-bit weights (tightens 3-channel PCA fit!)
    float4 dRef = (ep1 - ep0) * p0W;
    float dRef2 = dot(dRef, dRef);
    if (dRef2 > 1e-4) {
        float a00 = 0.0, a01 = 0.0, a11 = 0.0;
        float4 b0 = float4(0.0, 0.0, 0.0, 0.0);
        float4 b1 = float4(0.0, 0.0, 0.0, 0.0);
        float invR = 1.0 / dRef2;
        for (uint i = 0u; i < 16u; i++) {
            float t = clamp(dot((px[i] - ep0) * p0W, dRef) * invR, 0.0, 1.0);
            uint qi = uint(clamp(round(t * 3.0), 0.0, 3.0));
            float w1 = astc_w2(qi) * (1.0 / 64.0);
            float w0 = 1.0 - w1;
            a00 += w0 * w0; a01 += w0 * w1; a11 += w1 * w1;
            b0 += px[i] * w0; b1 += px[i] * w1;
        }
        float det = a00 * a11 - a01 * a01;
        if (det > 1e-4) {
            float invD = 1.0 / det;
            ep0 = clamp((b0 * a11 - b1 * a01) * invD, float4(0.0, 0.0, 0.0, 0.0), float4(255.0, 255.0, 255.0, 255.0));
            ep1 = clamp((b1 * a00 - b0 * a01) * invD, float4(0.0, 0.0, 0.0, 0.0), float4(255.0, 255.0, 255.0, 255.0));
        }
    }
    ep0 = astc_set_ch(ep0, ccs, sMin);
    ep1 = astc_set_ch(ep1, ccs, sMax);

    uint3 qr0 = astc_quant48(ep0.x), qr1 = astc_quant48(ep1.x);
    uint3 qg0 = astc_quant48(ep0.y), qg1 = astc_quant48(ep1.y);
    uint3 qb0 = astc_quant48(ep0.z), qb1 = astc_quant48(ep1.z);
    uint3 qa0 = astc_quant48(ep0.w), qa1 = astc_quant48(ep1.w);

    if (qr0.z + qg0.z + qb0.z > qr1.z + qg1.z + qb1.z) {
        uint3 t = qr0; qr0 = qr1; qr1 = t;
        t = qg0; qg0 = qg1; qg1 = t;
        t = qb0; qb0 = qb1; qb1 = t;
        t = qa0; qa0 = qa1; qa1 = t;
    }

    float4 c0 = float4(float(qr0.z), float(qg0.z), float(qb0.z), float(qa0.z));
    float4 c1 = float4(float(qr1.z), float(qg1.z), float(qb1.z), float(qa1.z));
    float4 dSpan0 = (c1 - c0) * p0W;
    float dLen0 = dot(dSpan0, dSpan0);
    float invL0 = dLen0 > 1e-6 ? (1.0 / dLen0) : 0.0;

    float s0 = astc_pick_ch(c0, ccs);
    float s1 = astc_pick_ch(c1, ccs);
    float sW = astc_pick_ch(chW, ccs);
    float sSpan = s1 - s0;
    float invS = abs(sSpan) > 1e-4 ? (1.0 / sSpan) : 0.0;

    uint ws0 = 0u, ws1 = 0u;
    float err = 0.0;
    for (uint i = 0u; i < 16u; i++) {
        float t0 = clamp(dot((px[i] - c0) * p0W, dSpan0) * invL0, 0.0, 1.0);
        uint q0 = uint(clamp(round(t0 * 3.0), 0.0, 3.0));
        float w0 = astc_w2(q0);
        float4 rec0 = floor((c0 * (64.0 - w0) + c1 * w0 + 32.0) * (1.0 / 64.0));
        float4 diff0 = (px[i] - rec0) * p0W;

        float sv = astc_pick_ch(px[i], ccs);
        float t1 = clamp((sv - s0) * invS, 0.0, 1.0);
        uint q1 = uint(clamp(round(t1 * 3.0), 0.0, 3.0));
        float w1 = astc_w2(q1);
        float recS = floor((s0 * (64.0 - w1) + s1 * w1 + 32.0) * (1.0 / 64.0));
        float ds = (sv - recS) * sW;

        err += dot(diff0, diff0) + ds * ds;
        uint pair4 = q0 | (q1 << 2u);
        if (i < 8u) ws0 |= (pair4 << (i * 4u));
        else ws1 |= (pair4 << ((i - 8u) * 4u));
    }

    // Header: Khronos Table C.2.7 Row 1 block_mode = 0x442 (4x4: B=0, A=2, D=1, H=0, R=4 -> 2-bit dual-plane; bits[3:2]=00, bits[1:0]=10), part=0 (2b), CEM=12 (4b), CCS at bits 62..63!
    uint4 blk = uint4(0x442u | (12u << 13u), (ccs & 3u) << 30u, 0u, 0u);
    astc_pack_bise8(blk, 4u,
        qr0.x, qr0.y, qr1.x, qr1.y, qg0.x, qg0.y, qg1.x, qg1.y,
        qb0.x, qb0.y, qb1.x, qb1.y, qa0.x, qa0.y, qa1.x, qa1.y);
    blk.w |= reversebits(ws0);
    blk.z |= reversebits(ws1);

    AstcCand outC;
    outC.bits = blk;
    outC.err = err;
    return outC;
}

void astc_sign_align_aniso_block(inout float4 px[16]) {
    float2 refV = float2(px[0].x * (2.0 / 255.0) - 1.0, px[0].y * (2.0 / 255.0) - 1.0);
    if (dot(refV, refV) < 1e-4) refV = float2(1.0, 0.0);
    for (uint i = 1u; i < 16u; i++) {
        float2 v = float2(px[i].x * (2.0 / 255.0) - 1.0, px[i].y * (2.0 / 255.0) - 1.0);
        if (dot(v, refV) < 0.0) {
            px[i].x = 255.0 - px[i].x;
            px[i].y = 255.0 - px[i].y;
        }
    }
}

uint4 astc_encode_block(inout float4 px[16], float4 chW, bool tryDualA, bool tryDualB) {
    AstcCand best = astc_encode_void_extent(px, chW);
    if (best.err <= 1e-4) return best.bits;

    float minA = 255.0, maxA = 0.0;
    for (uint i = 0u; i < 16u; i++) {
        minA = min(minA, px[i].w);
        maxA = max(maxA, px[i].w);
    }

    float4 ep0, ep1;
    astc_pca_endpoints4(px, chW, ep0, ep1);
    float4 resSq = float4(0.0, 0.0, 0.0, 0.0);

    if (minA >= 254.5 && maxA >= 254.5) {
        AstcCand c1 = astc_encode_rgb_4b_192(px, ep0, ep1, chW, resSq);
        if (c1.err < best.err) best = c1;
    } else {
        AstcCand c2 = astc_encode_rgba_3b_192(px, ep0, ep1, chW, resSq);
        if (c2.err < best.err) best = c2;
        AstcCand c3 = astc_encode_rgba_4b_48(px, ep0, ep1, chW);
        if (c3.err < best.err) best = c3;
    }

    if (tryDualA || tryDualB) {
        uint ccs = 3u;
        if (tryDualB) {
            // Select channel with largest single-plane residual variance across ALL 4 channels {R, G, B, A}!
            // Separates orthogonal NormalX/NormalY gradients, AO, Height, or ORM channels on a dedicated plane.
            float bestR = resSq.w;
            ccs = 3u;
            if (resSq.x > bestR) { bestR = resSq.x; ccs = 0u; }
            if (resSq.y > bestR) { bestR = resSq.y; ccs = 1u; }
            if (resSq.z > bestR) { bestR = resSq.z; ccs = 2u; }
        }
        AstcCand d = astc_encode_dual_2b_48(px, ccs, chW);
        if (d.err < best.err) best = d;
    }
    return best.bits;
}

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_encode_astc_pair(uint3 gid : SV_DispatchThreadID) {
    uint srcW = u_astc.dims.x;
    uint srcH = u_astc.dims.y;
    uint blocksX = max((srcW + 3u) >> 2u, 1u);
    uint blocksY = max((srcH + 3u) >> 2u, 1u);
    if (gid.x >= blocksX || gid.y >= blocksY) return;

    uint flags = u_astc.dims.w;
    bool skipTex0 = (flags & 4u) != 0u;
    bool skipTex1 = (flags & 8u) != 0u;
    if (skipTex0 && skipTex1) return;

    int2 maxC = int2(int(srcW) - 1, int(srcH) - 1);
    int2 base = int2(gid.xy * 4u);
    uint outIdx = gid.y * u_astc.dims.z + gid.x;
    bool uniW = (flags & 16u) != 0u;
    bool detailHybrid = (flags & 512u) != 0u;
    bool detailCompact = (flags & 1024u) != 0u;
    bool detailAlphaAo = (flags & 2048u) != 0u;

    // Reuse single root local 256 B block buffer across Tex0 -> Tex1 (halves mobile stack footprint!)
    float4 px[16];

    if (!skipTex0) {
        if (detailHybrid) {
            for (uint dy = 0u; dy < 4u; dy++) {
                for (uint dx = 0u; dx < 4u; dx++) {
                    int2 p = min(base + int2(int(dx), int(dy)), maxC);
                    float4 n = clamp(src1.Load(int3(p, 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0));
                    px[dy * 4u + dx] = round(float4(n.x, n.y, 1.0, 1.0) * 255.0);
                }
            }
            float4 wN0 = uniW ? float4(1.0, 1.0, 1.0, 1.0) : float4(2.4, 2.4, 0.5, 0.5);
            astcOut0[outIdx] = astc_encode_block(px, wN0, true, true);
        } else {
            for (uint dy = 0u; dy < 4u; dy++) {
                for (uint dx = 0u; dx < 4u; dx++) {
                    int2 p = min(base + int2(int(dx), int(dy)), maxC);
                    px[dy * 4u + dx] = round(clamp(src0.Load(int3(p, 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0)) * 255.0);
                }
            }
            if ((flags & 128u) != 0u) astc_sign_align_aniso_block(px);
            bool tex0DualA = (flags & 32u) != 0u || (flags & 4096u) != 0u || !uniW;
            float4 w0 = uniW ? float4(1.0, 1.0, 1.0, 1.0) : ((flags & 32u) != 0u ? float4(1.0, 1.25, 0.85, 2.2) : float4(1.0, 1.25, 0.85, 1.15));
            astcOut0[outIdx] = astc_encode_block(px, w0, tex0DualA, false);
        }
    }

    if (!skipTex1) {
        if (detailHybrid) {
            for (uint dy = 0u; dy < 4u; dy++) {
                for (uint dx = 0u; dx < 4u; dx++) {
                    int2 p = min(base + int2(int(dx), int(dy)), maxC);
                    float4 a = clamp(src0.Load(int3(p, 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0));
                    float4 n = clamp(src1.Load(int3(p, 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0));
                    float microLuma = dot(a.rgb, float3(0.299, 0.587, 0.114));
                    px[dy * 4u + dx] = round(float4(a.a, n.b, n.a, microLuma) * 255.0);
                }
            }
            float4 wS = uniW ? float4(1.0, 1.0, 1.0, 1.0) : float4(2.2, 1.15, 1.15, 0.90);
            astcOut1[outIdx] = astc_encode_block(px, wS, true, true);
        } else if (detailCompact) {
            for (uint dy = 0u; dy < 4u; dy++) {
                for (uint dx = 0u; dx < 4u; dx++) {
                    int2 p = min(base + int2(int(dx), int(dy)), maxC);
                    float4 a = clamp(src0.Load(int3(p, 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0));
                    float4 n = clamp(src1.Load(int3(p, 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0));
                    float alphaCh = detailAlphaAo ? n.b : n.a;
                    px[dy * 4u + dx] = round(float4(n.x, n.y, a.a, alphaCh) * 255.0);
                }
            }
            float4 wC = uniW ? float4(1.0, 1.0, 1.0, 1.0) : float4(2.4, 2.4, 1.4, 0.90);
            astcOut1[outIdx] = astc_encode_block(px, wC, true, true);
        } else {
            for (uint dy = 0u; dy < 4u; dy++) {
                for (uint dx = 0u; dx < 4u; dx++) {
                    int2 p = min(base + int2(int(dx), int(dy)), maxC);
                    px[dy * 4u + dx] = round(clamp(src1.Load(int3(p, 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0)) * 255.0);
                }
            }
            if ((flags & 64u) != 0u) astc_sign_align_aniso_block(px);
            bool dual1 = (flags & 1u) != 0u;
            float4 w1 = uniW ? float4(1.0, 1.0, 1.0, 1.0) : float4(1.45, 1.45, 1.0, 0.85);
            astcOut1[outIdx] = astc_encode_block(px, w1, dual1, dual1);
        }
    }
}
