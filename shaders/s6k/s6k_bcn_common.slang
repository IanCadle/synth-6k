// Synth-6K v5.0 Shared Mip + BPTC/RGTC Block Compression Library (shaders/s6k/s6k_bcn_common.slang)
// Included by both s6k_mip_bcn.slang (lean hot path) and s6k_mip_bcn_ext.slang (v5 cutout/aniso path).
// Zero workgroup SRAM; compiles cleanly across WGSL, SPIR-V (spirv-val), GLSL 450, HLSL (dxc cs_6_0 & fxc cs_5_0).

float3 s2l(float3 s_in) {
    float3 s = clamp(s_in, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
    float3 hi = pow(max((s + 0.055) / 1.055, float3(1e-7, 1e-7, 1e-7)), float3(2.4, 2.4, 2.4));
    float3 lo = s / 12.92;
    return float3(s.x <= 0.04045 ? lo.x : hi.x, s.y <= 0.04045 ? lo.y : hi.y, s.z <= 0.04045 ? lo.z : hi.z);
}

float3 l2s(float3 c_in) {
    float3 c = clamp(c_in, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
    float3 hi = 1.055 * pow(max(c, float3(1e-7, 1e-7, 1e-7)), float3(1.0 / 2.4, 1.0 / 2.4, 1.0 / 2.4)) - 0.055;
    float3 lo = c * 12.92;
    return float3(c.x <= 0.0031308 ? lo.x : hi.x, c.y <= 0.0031308 ? lo.y : hi.y, c.z <= 0.0031308 ? lo.z : hi.z);
}

float3 unpack_n(float2 xy01) {
    float2 xy = xy01 * 2.0 - 1.0;
    float z = sqrt(max(1.0 - dot(xy, xy), 0.01));
    return normalize(float3(xy.x, xy.y, z));
}

float3 unpack_n_range(float2 xy01, float nr) {
    float2 xy = (xy01 * 2.0 - 1.0) * nr;
    float z = sqrt(max(1.0 - dot(xy, xy), 0.01));
    return normalize(float3(xy.x, xy.y, z));
}

float2 disk_clamp(float2 xy) {
    float l = length(xy);
    return l > 0.96 ? xy * (0.96 / max(l, 1e-7)) : xy;
}

void or_word(inout uint4 w, uint idx, uint val) {
    if (idx == 0u) w.x |= val;
    else if (idx == 1u) w.y |= val;
    else if (idx == 2u) w.z |= val;
    else w.w |= val;
}

void put_bits(inout uint4 w, inout uint pos, uint val, uint nbits) {
    uint wi = pos >> 5u;
    uint bo = pos & 31u;
    uint mask = (1u << nbits) - 1u;
    uint v = val & mask;
    or_word(w, wi, v << bo);
    if (bo + nbits > 32u) {
        or_word(w, wi + 1u, v >> (32u - bo));
    }
    pos += nbits;
}

float bcn_w4(uint q) {
    switch (q) {
        case 0u:  return 0.0;
        case 1u:  return 4.0;
        case 2u:  return 9.0;
        case 3u:  return 13.0;
        case 4u:  return 17.0;
        case 5u:  return 21.0;
        case 6u:  return 26.0;
        case 7u:  return 30.0;
        case 8u:  return 34.0;
        case 9u:  return 38.0;
        case 10u: return 43.0;
        case 11u: return 47.0;
        case 12u: return 51.0;
        case 13u: return 55.0;
        case 14u: return 60.0;
        default:  return 64.0;
    }
}

float bcn_w3(uint q) {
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

float bcn_w2(uint q) {
    switch (q) {
        case 0u: return 0.0;
        case 1u: return 21.0;
        case 2u: return 43.0;
        default: return 64.0;
    }
}

struct Bc7Cand {
    uint4 bits;
    float err;
};

// BC7 Mode 6 Encoder (4D PCA + 1-Step LS Endpoint Refinement + 4 P-Bit Search)
Bc7Cand encode_bc7_mode6(inout float4 px[16], float4 chW) {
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
    float4 ep0 = clamp(mu + dir * tMin * invW, float4(0.0, 0.0, 0.0, 0.0), float4(255.0, 255.0, 255.0, 255.0));
    float4 ep1 = clamp(mu + dir * tMax * invW, float4(0.0, 0.0, 0.0, 0.0), float4(255.0, 255.0, 255.0, 255.0));

    float4 dSpan = (ep1 - ep0) * chW;
    float dLen2 = dot(dSpan, dSpan);
    if (dLen2 > 1e-4) {
        float a00 = 0.0, a01 = 0.0, a11 = 0.0;
        float4 b0 = float4(0.0, 0.0, 0.0, 0.0);
        float4 b1 = float4(0.0, 0.0, 0.0, 0.0);
        for (uint i = 0u; i < 16u; i++) {
            float u = clamp(dot((px[i] - ep0) * chW, dSpan) / dLen2, 0.0, 1.0);
            uint q = uint(round(u * 15.0));
            float w = bcn_w4(q) * (1.0 / 64.0);
            float omw = 1.0 - w;
            a00 += omw * omw;
            a01 += omw * w;
            a11 += w * w;
            b0 += omw * px[i];
            b1 += w * px[i];
        }
        float det = a00 * a11 - a01 * a01;
        if (det > 1e-4) {
            float invD = 1.0 / det;
            ep0 = clamp((a11 * b0 - a01 * b1) * invD, float4(0.0, 0.0, 0.0, 0.0), float4(255.0, 255.0, 255.0, 255.0));
            ep1 = clamp((a00 * b1 - a01 * b0) * invD, float4(0.0, 0.0, 0.0, 0.0), float4(255.0, 255.0, 255.0, 255.0));
        }
    }

    float bestErr = 1e30;
    uint4 bestE0 = uint4(0u, 0u, 0u, 0u);
    uint4 bestE1 = uint4(0u, 0u, 0u, 0u);
    uint bestP0 = 0u;
    uint bestP1 = 0u;
    uint bestIdx[16];
    for (uint i = 0u; i < 16u; i++) bestIdx[i] = 0u;

    for (uint pBits = 0u; pBits < 4u; pBits++) {
        uint p0 = pBits & 1u;
        uint p1 = (pBits >> 1u) & 1u;
        uint4 q0 = uint4(clamp(floor((ep0 - float(p0)) * 0.5 + 0.5), float4(0.0, 0.0, 0.0, 0.0), float4(127.0, 127.0, 127.0, 127.0)));
        uint4 q1 = uint4(clamp(floor((ep1 - float(p1)) * 0.5 + 0.5), float4(0.0, 0.0, 0.0, 0.0), float4(127.0, 127.0, 127.0, 127.0)));
        float4 f0 = float4((q0 << 1u) | p0);
        float4 f1 = float4((q1 << 1u) | p1);
        float4 span = (f1 - f0) * chW;
        float sl2 = dot(span, span);
        float totErr = 0.0;
        uint curIdx[16];
        for (uint i = 0u; i < 16u; i++) {
            float u = sl2 > 1e-4 ? clamp(dot((px[i] - f0) * chW, span) / sl2, 0.0, 1.0) : 0.0;
            uint q = min(uint(floor(u * 15.0 + 0.5)), 15u);
            uint qBest = q;
            float eBest = 1e30;
            uint qLo = q > 0u ? q - 1u : 0u;
            uint qHi = q < 15u ? q + 1u : 15u;
            for (uint qc = qLo; qc <= qHi; qc++) {
                float w = bcn_w4(qc);
                float4 rec = floor(((64.0 - w) * f0 + w * f1 + 32.0) * (1.0 / 64.0));
                float4 diff = (px[i] - rec) * chW;
                float err = dot(diff, diff);
                if (err < eBest) { eBest = err; qBest = qc; }
            }
            curIdx[i] = qBest;
            totErr += eBest;
        }
        if (totErr < bestErr) {
            bestErr = totErr;
            bestE0 = q0;
            bestE1 = q1;
            bestP0 = p0;
            bestP1 = p1;
            for (uint i = 0u; i < 16u; i++) bestIdx[i] = curIdx[i];
        }
    }

    if (bestIdx[0] >= 8u) {
        uint4 tmpE = bestE0; bestE0 = bestE1; bestE1 = tmpE;
        uint tmpP = bestP0; bestP0 = bestP1; bestP1 = tmpP;
        for (uint i = 0u; i < 16u; i++) bestIdx[i] = 15u - bestIdx[i];
    }

    uint4 outBits = uint4(0u, 0u, 0u, 0u);
    uint pos = 0u;
    put_bits(outBits, pos, 0x40u, 7u);
    put_bits(outBits, pos, bestE0.x, 7u);
    put_bits(outBits, pos, bestE1.x, 7u);
    put_bits(outBits, pos, bestE0.y, 7u);
    put_bits(outBits, pos, bestE1.y, 7u);
    put_bits(outBits, pos, bestE0.z, 7u);
    put_bits(outBits, pos, bestE1.z, 7u);
    put_bits(outBits, pos, bestE0.w, 7u);
    put_bits(outBits, pos, bestE1.w, 7u);
    put_bits(outBits, pos, bestP0, 1u);
    put_bits(outBits, pos, bestP1, 1u);
    put_bits(outBits, pos, bestIdx[0], 3u);
    for (uint i = 1u; i < 16u; i++) put_bits(outBits, pos, bestIdx[i], 4u);

    Bc7Cand res;
    res.bits = outBits;
    res.err = bestErr;
    return res;
}

// BC7 Mode 5 Encoder (Channel Rotation + Independent 8-Bit Alpha Plane)
Bc7Cand encode_bc7_mode5(inout float4 px[16], uint rot, float4 chW) {
    float3 rgb[16];
    float alp[16];
    float3 wRgb;
    float wAlp;
    if (rot == 1u) {
        wRgb = float3(chW.w, chW.y, chW.z); wAlp = chW.x;
        for (uint i = 0u; i < 16u; i++) { rgb[i] = float3(px[i].w, px[i].y, px[i].z); alp[i] = px[i].x; }
    } else if (rot == 2u) {
        wRgb = float3(chW.x, chW.w, chW.z); wAlp = chW.y;
        for (uint i = 0u; i < 16u; i++) { rgb[i] = float3(px[i].x, px[i].w, px[i].z); alp[i] = px[i].y; }
    } else {
        wRgb = float3(chW.x, chW.y, chW.z); wAlp = chW.w;
        for (uint i = 0u; i < 16u; i++) { rgb[i] = px[i].xyz; alp[i] = px[i].w; }
    }

    float3 mu = float3(0.0, 0.0, 0.0);
    float aMin = 255.0;
    float aMax = 0.0;
    for (uint i = 0u; i < 16u; i++) {
        mu += rgb[i];
        aMin = min(aMin, alp[i]);
        aMax = max(aMax, alp[i]);
    }
    mu *= 0.0625;

    float3 dSeed = float3(0.0, 0.0, 0.0);
    float dSeedLen2 = 0.0;
    for (uint i = 0u; i < 16u; i++) {
        float3 d = (rgb[i] - mu) * wRgb;
        float dl2 = dot(d, d);
        if (dl2 > dSeedLen2) {
            dSeedLen2 = dl2;
            dSeed = d;
        }
    }
    float3 dir = (dSeedLen2 > 1e-6) ? (dSeed * rsqrt(dSeedLen2)) : normalize(float3(1.0, 1.0, 1.0));
    float3 seedDir = dir;
    for (uint it = 0u; it < 3u; it++) {
        float3 acc = float3(0.0, 0.0, 0.0);
        for (uint i = 0u; i < 16u; i++) {
            float3 d = (rgb[i] - mu) * wRgb;
            acc += d * dot(d, dir);
        }
        float l2 = dot(acc, acc);
        if (l2 > 1e-6) dir = acc * rsqrt(l2);
        else dir = seedDir;
    }

    float tMin = 1e9, tMax = -1e9;
    for (uint i = 0u; i < 16u; i++) {
        float t = dot((rgb[i] - mu) * wRgb, dir);
        tMin = min(tMin, t);
        tMax = max(tMax, t);
    }
    float3 invW = float3(1.0, 1.0, 1.0) / max(wRgb, float3(1e-4, 1e-4, 1e-4));
    float3 ep0 = clamp(mu + dir * tMin * invW, float3(0.0, 0.0, 0.0), float3(255.0, 255.0, 255.0));
    float3 ep1 = clamp(mu + dir * tMax * invW, float3(0.0, 0.0, 0.0), float3(255.0, 255.0, 255.0));

    // 1-step LS endpoint refinement for RGB (2-bit indices)
    float3 dSpan = (ep1 - ep0) * wRgb;
    float dLen2 = dot(dSpan, dSpan);
    if (dLen2 > 1e-4) {
        float a00 = 0.0, a01 = 0.0, a11 = 0.0;
        float3 b0 = float3(0.0, 0.0, 0.0);
        float3 b1 = float3(0.0, 0.0, 0.0);
        for (uint i = 0u; i < 16u; i++) {
            float u = clamp(dot((rgb[i] - ep0) * wRgb, dSpan) / dLen2, 0.0, 1.0);
            uint q = uint(round(u * 3.0));
            float w = bcn_w2(q) * (1.0 / 64.0);
            float omw = 1.0 - w;
            a00 += omw * omw;
            a01 += omw * w;
            a11 += w * w;
            b0 += omw * rgb[i];
            b1 += w * rgb[i];
        }
        float det = a00 * a11 - a01 * a01;
        if (det > 1e-4) {
            float invD = 1.0 / det;
            ep0 = clamp((a11 * b0 - a01 * b1) * invD, float3(0.0, 0.0, 0.0), float3(255.0, 255.0, 255.0));
            ep1 = clamp((a00 * b1 - a01 * b0) * invD, float3(0.0, 0.0, 0.0), float3(255.0, 255.0, 255.0));
        }
    }

    // 1-step LS endpoint refinement for independent Alpha (2-bit indices)
    float ea0 = aMin;
    float ea1 = aMax;
    float aSpan = ea1 - ea0;
    if (aSpan > 1e-3) {
        float a00 = 0.0, a01 = 0.0, a11 = 0.0;
        float b0 = 0.0, b1 = 0.0;
        float invASpan = 1.0 / aSpan;
        for (uint i = 0u; i < 16u; i++) {
            uint q = uint(round(clamp((alp[i] - ea0) * invASpan, 0.0, 1.0) * 3.0));
            float w = bcn_w2(q) * (1.0 / 64.0);
            float omw = 1.0 - w;
            a00 += omw * omw;
            a01 += omw * w;
            a11 += w * w;
            b0 += omw * alp[i];
            b1 += w * alp[i];
        }
        float det = a00 * a11 - a01 * a01;
        if (det > 1e-4) {
            float invD = 1.0 / det;
            ea0 = clamp((a11 * b0 - a01 * b1) * invD, 0.0, 255.0);
            ea1 = clamp((a00 * b1 - a01 * b0) * invD, 0.0, 255.0);
        }
    }

    uint3 q0 = uint3(clamp(floor(ep0 * (127.0 / 255.0) + 0.5), float3(0.0, 0.0, 0.0), float3(127.0, 127.0, 127.0)));
    uint3 q1 = uint3(clamp(floor(ep1 * (127.0 / 255.0) + 0.5), float3(0.0, 0.0, 0.0), float3(127.0, 127.0, 127.0)));
    float3 f0 = float3((q0 << 1u) | (q0 >> 6u));
    float3 f1 = float3((q1 << 1u) | (q1 >> 6u));

    uint qa0 = uint(clamp(round(ea0), 0.0, 255.0));
    uint qa1 = uint(clamp(round(ea1), 0.0, 255.0));
    float fa0 = float(qa0);
    float fa1 = float(qa1);

    uint idxC[16];
    uint idxA[16];
    float totErr = 0.0;
    for (uint i = 0u; i < 16u; i++) {
        uint bestC = 0u;
        float eBestC = 1e30;
        for (uint qc = 0u; qc < 4u; qc++) {
            float w = bcn_w2(qc);
            float3 rec = floor(((64.0 - w) * f0 + w * f1 + 32.0) * (1.0 / 64.0));
            float3 diff = (rgb[i] - rec) * wRgb;
            float err = dot(diff, diff);
            if (err < eBestC) { eBestC = err; bestC = qc; }
        }
        idxC[i] = bestC;
        totErr += eBestC;

        uint bestA = 0u;
        float eBestA = 1e30;
        for (uint qa = 0u; qa < 4u; qa++) {
            float w = bcn_w2(qa);
            float rec = floor(((64.0 - w) * fa0 + w * fa1 + 32.0) * (1.0 / 64.0));
            float diff = (alp[i] - rec) * wAlp;
            float err = diff * diff;
            if (err < eBestA) { eBestA = err; bestA = qa; }
        }
        idxA[i] = bestA;
        totErr += eBestA;
    }

    if (idxC[0] >= 2u) {
        uint3 tmp = q0; q0 = q1; q1 = tmp;
        for (uint i = 0u; i < 16u; i++) idxC[i] = 3u - idxC[i];
    }
    if (idxA[0] >= 2u) {
        uint tmp = qa0; qa0 = qa1; qa1 = tmp;
        for (uint i = 0u; i < 16u; i++) idxA[i] = 3u - idxA[i];
    }

    uint4 outBits = uint4(0u, 0u, 0u, 0u);
    uint pos = 0u;
    put_bits(outBits, pos, 0x20u, 6u);
    put_bits(outBits, pos, rot, 2u);
    put_bits(outBits, pos, q0.x, 7u);
    put_bits(outBits, pos, q1.x, 7u);
    put_bits(outBits, pos, q0.y, 7u);
    put_bits(outBits, pos, q1.y, 7u);
    put_bits(outBits, pos, q0.z, 7u);
    put_bits(outBits, pos, q1.z, 7u);
    put_bits(outBits, pos, qa0, 8u);
    put_bits(outBits, pos, qa1, 8u);
    put_bits(outBits, pos, idxC[0], 1u);
    for (uint i = 1u; i < 16u; i++) put_bits(outBits, pos, idxC[i], 2u);
    put_bits(outBits, pos, idxA[0], 1u);
    for (uint i = 1u; i < 16u; i++) put_bits(outBits, pos, idxA[i], 2u);

    Bc7Cand res;
    res.bits = outBits;
    res.err = totErr;
    return res;
}

// Shared Per-Rotation BC7 Mode 5 + Mode 4 (idxMode=0 & idxMode=1) Encoder (Kit 2 Sec 8D, 100% Bit-Exact!)
// Computes channel split, 3-iter PCA, 2-bit RGB LS, and 2-bit Alpha LS ONCE per rotation; keeps PCA endpoints
// (ep0_pca, ep1_pca, aMin, aMax) strictly immutable for Mode 4's 3-bit LS refinements. Zero struct-wrapped arrays.
void encode_bc7_rot_m5_m4_all(
    inout float4 px[16], uint rot, float4 chW,
    out Bc7Cand outM5, out Bc7Cand outM4a, out Bc7Cand outM4b
) {
    float3 rgb[16];
    float alp[16];
    float3 wRgb;
    float wAlp;
    if (rot == 1u) {
        wRgb = float3(chW.w, chW.y, chW.z); wAlp = chW.x;
        for (uint i = 0u; i < 16u; i++) { rgb[i] = float3(px[i].w, px[i].y, px[i].z); alp[i] = px[i].x; }
    } else if (rot == 2u) {
        wRgb = float3(chW.x, chW.w, chW.z); wAlp = chW.y;
        for (uint i = 0u; i < 16u; i++) { rgb[i] = float3(px[i].x, px[i].w, px[i].z); alp[i] = px[i].y; }
    } else {
        wRgb = float3(chW.x, chW.y, chW.z); wAlp = chW.w;
        for (uint i = 0u; i < 16u; i++) { rgb[i] = px[i].xyz; alp[i] = px[i].w; }
    }

    float3 mu = float3(0.0, 0.0, 0.0);
    float aMin = 255.0;
    float aMax = 0.0;
    for (uint i = 0u; i < 16u; i++) {
        mu += rgb[i];
        aMin = min(aMin, alp[i]);
        aMax = max(aMax, alp[i]);
    }
    mu *= 0.0625;

    float3 dSeed = float3(0.0, 0.0, 0.0);
    float dSeedLen2 = 0.0;
    for (uint i = 0u; i < 16u; i++) {
        float3 d = (rgb[i] - mu) * wRgb;
        float dl2 = dot(d, d);
        if (dl2 > dSeedLen2) {
            dSeedLen2 = dl2;
            dSeed = d;
        }
    }
    float3 dir = (dSeedLen2 > 1e-6) ? (dSeed * rsqrt(dSeedLen2)) : normalize(float3(1.0, 1.0, 1.0));
    float3 seedDir = dir;
    for (uint it = 0u; it < 3u; it++) {
        float3 acc = float3(0.0, 0.0, 0.0);
        for (uint i = 0u; i < 16u; i++) {
            float3 d = (rgb[i] - mu) * wRgb;
            acc += d * dot(d, dir);
        }
        float l2 = dot(acc, acc);
        if (l2 > 1e-6) dir = acc * rsqrt(l2);
        else dir = seedDir;
    }

    float tMin = 1e9, tMax = -1e9;
    for (uint i = 0u; i < 16u; i++) {
        float t = dot((rgb[i] - mu) * wRgb, dir);
        tMin = min(tMin, t);
        tMax = max(tMax, t);
    }
    float3 invW = float3(1.0, 1.0, 1.0) / max(wRgb, float3(1e-4, 1e-4, 1e-4));
    // Strictly immutable pre-refinement PCA endpoints for BOTH 2-bit and 3-bit LS refinements!
    float3 ep0_pca = clamp(mu + dir * tMin * invW, float3(0.0, 0.0, 0.0), float3(255.0, 255.0, 255.0));
    float3 ep1_pca = clamp(mu + dir * tMax * invW, float3(0.0, 0.0, 0.0), float3(255.0, 255.0, 255.0));

    float3 dSpan = (ep1_pca - ep0_pca) * wRgb;
    float dLen2 = dot(dSpan, dSpan);
    float aSpan = aMax - aMin;

    // Shared 1-step 2-bit RGB LS (used by Mode 5 AND Mode 4 idxMode=0)
    float3 ep0_2 = ep0_pca;
    float3 ep1_2 = ep1_pca;
    if (dLen2 > 1e-4) {
        float a00 = 0.0, a01 = 0.0, a11 = 0.0;
        float3 b0 = float3(0.0, 0.0, 0.0);
        float3 b1 = float3(0.0, 0.0, 0.0);
        for (uint i = 0u; i < 16u; i++) {
            float u = clamp(dot((rgb[i] - ep0_pca) * wRgb, dSpan) / dLen2, 0.0, 1.0);
            uint q = uint(round(u * 3.0));
            float w = bcn_w2(q) * (1.0 / 64.0);
            float omw = 1.0 - w;
            a00 += omw * omw;
            a01 += omw * w;
            a11 += w * w;
            b0 += omw * rgb[i];
            b1 += w * rgb[i];
        }
        float det = a00 * a11 - a01 * a01;
        if (det > 1e-4) {
            float invD = 1.0 / det;
            ep0_2 = clamp((a11 * b0 - a01 * b1) * invD, float3(0.0, 0.0, 0.0), float3(255.0, 255.0, 255.0));
            ep1_2 = clamp((a00 * b1 - a01 * b0) * invD, float3(0.0, 0.0, 0.0), float3(255.0, 255.0, 255.0));
        }
    }

    // Shared 1-step 2-bit Alpha LS (used by Mode 5 AND Mode 4 idxMode=1)
    float ea0_2 = aMin;
    float ea1_2 = aMax;
    if (aSpan > 1e-3) {
        float a00 = 0.0, a01 = 0.0, a11 = 0.0;
        float b0 = 0.0, b1 = 0.0;
        float invASpan = 1.0 / aSpan;
        for (uint i = 0u; i < 16u; i++) {
            uint q = uint(round(clamp((alp[i] - aMin) * invASpan, 0.0, 1.0) * 3.0));
            float w = bcn_w2(q) * (1.0 / 64.0);
            float omw = 1.0 - w;
            a00 += omw * omw;
            a01 += omw * w;
            a11 += w * w;
            b0 += omw * alp[i];
            b1 += w * alp[i];
        }
        float det = a00 * a11 - a01 * a01;
        if (det > 1e-4) {
            float invD = 1.0 / det;
            ea0_2 = clamp((a11 * b0 - a01 * b1) * invD, 0.0, 255.0);
            ea1_2 = clamp((a00 * b1 - a01 * b0) * invD, 0.0, 255.0);
        }
    }

    uint idxC[16];
    uint idxA[16];

    // ---- Candidate 1: BC7 Mode 5 (7-bit RGB + 8-bit Alpha, 2-bit + 2-bit) ----
    {
        uint3 q0 = uint3(clamp(floor(ep0_2 * (127.0 / 255.0) + 0.5), float3(0.0, 0.0, 0.0), float3(127.0, 127.0, 127.0)));
        uint3 q1 = uint3(clamp(floor(ep1_2 * (127.0 / 255.0) + 0.5), float3(0.0, 0.0, 0.0), float3(127.0, 127.0, 127.0)));
        float3 f0 = float3((q0 << 1u) | (q0 >> 6u));
        float3 f1 = float3((q1 << 1u) | (q1 >> 6u));

        uint qa0 = uint(clamp(round(ea0_2), 0.0, 255.0));
        uint qa1 = uint(clamp(round(ea1_2), 0.0, 255.0));
        float fa0 = float(qa0);
        float fa1 = float(qa1);

        float totErr = 0.0;
        for (uint i = 0u; i < 16u; i++) {
            uint bestC = 0u;
            float eBestC = 1e30;
            for (uint qc = 0u; qc < 4u; qc++) {
                float w = bcn_w2(qc);
                float3 rec = floor(((64.0 - w) * f0 + w * f1 + 32.0) * (1.0 / 64.0));
                float3 diff = (rgb[i] - rec) * wRgb;
                float err = dot(diff, diff);
                if (err < eBestC) { eBestC = err; bestC = qc; }
            }
            idxC[i] = bestC;
            totErr += eBestC;

            uint bestA = 0u;
            float eBestA = 1e30;
            for (uint qa = 0u; qa < 4u; qa++) {
                float w = bcn_w2(qa);
                float rec = floor(((64.0 - w) * fa0 + w * fa1 + 32.0) * (1.0 / 64.0));
                float diff = (alp[i] - rec) * wAlp;
                float err = diff * diff;
                if (err < eBestA) { eBestA = err; bestA = qa; }
            }
            idxA[i] = bestA;
            totErr += eBestA;
        }

        if (idxC[0] >= 2u) {
            uint3 tmp = q0; q0 = q1; q1 = tmp;
            for (uint i = 0u; i < 16u; i++) idxC[i] = 3u - idxC[i];
        }
        if (idxA[0] >= 2u) {
            uint tmp = qa0; qa0 = qa1; qa1 = tmp;
            for (uint i = 0u; i < 16u; i++) idxA[i] = 3u - idxA[i];
        }

        uint4 outBits = uint4(0u, 0u, 0u, 0u);
        uint pos = 0u;
        put_bits(outBits, pos, 0x20u, 6u);
        put_bits(outBits, pos, rot, 2u);
        put_bits(outBits, pos, q0.x, 7u);
        put_bits(outBits, pos, q1.x, 7u);
        put_bits(outBits, pos, q0.y, 7u);
        put_bits(outBits, pos, q1.y, 7u);
        put_bits(outBits, pos, q0.z, 7u);
        put_bits(outBits, pos, q1.z, 7u);
        put_bits(outBits, pos, qa0, 8u);
        put_bits(outBits, pos, qa1, 8u);
        put_bits(outBits, pos, idxC[0], 1u);
        for (uint i = 1u; i < 16u; i++) put_bits(outBits, pos, idxC[i], 2u);
        put_bits(outBits, pos, idxA[0], 1u);
        for (uint i = 1u; i < 16u; i++) put_bits(outBits, pos, idxA[i], 2u);

        outM5.bits = outBits;
        outM5.err = totErr;
    }

    // ---- Candidate 2: BC7 Mode 4 idxMode=0 (2-bit RGB from shared ep0_2/ep1_2 + 3-bit Alpha LS from aMin/aMax) ----
    {
        float ea0_3 = aMin;
        float ea1_3 = aMax;
        if (aSpan > 1e-3) {
            float a00 = 0.0, a01 = 0.0, a11 = 0.0;
            float b0 = 0.0, b1 = 0.0;
            float invASpan = 1.0 / aSpan;
            for (uint i = 0u; i < 16u; i++) {
                uint q = uint(round(clamp((alp[i] - aMin) * invASpan, 0.0, 1.0) * 7.0));
                float w = bcn_w3(q) * (1.0 / 64.0);
                float omw = 1.0 - w;
                a00 += omw * omw;
                a01 += omw * w;
                a11 += w * w;
                b0 += omw * alp[i];
                b1 += w * alp[i];
            }
            float det = a00 * a11 - a01 * a01;
            if (det > 1e-4) {
                float invD = 1.0 / det;
                ea0_3 = clamp((a11 * b0 - a01 * b1) * invD, 0.0, 255.0);
                ea1_3 = clamp((a00 * b1 - a01 * b0) * invD, 0.0, 255.0);
            }
        }

        uint3 q0 = uint3(clamp(floor(ep0_2 * (31.0 / 255.0) + 0.5), float3(0.0, 0.0, 0.0), float3(31.0, 31.0, 31.0)));
        uint3 q1 = uint3(clamp(floor(ep1_2 * (31.0 / 255.0) + 0.5), float3(0.0, 0.0, 0.0), float3(31.0, 31.0, 31.0)));
        float3 f0 = float3((q0 << 3u) | (q0 >> 2u));
        float3 f1 = float3((q1 << 3u) | (q1 >> 2u));

        uint qa0 = uint(clamp(floor(ea0_3 * (63.0 / 255.0) + 0.5), 0.0, 63.0));
        uint qa1 = uint(clamp(floor(ea1_3 * (63.0 / 255.0) + 0.5), 0.0, 63.0));
        float fa0 = float((qa0 << 2u) | (qa0 >> 4u));
        float fa1 = float((qa1 << 2u) | (qa1 >> 4u));

        float totErr = 0.0;
        for (uint i = 0u; i < 16u; i++) {
            uint bestC = 0u;
            float eBestC = 1e30;
            for (uint qc = 0u; qc < 4u; qc++) {
                float w = bcn_w2(qc);
                float3 rec = floor(((64.0 - w) * f0 + w * f1 + 32.0) * (1.0 / 64.0));
                float3 diff = (rgb[i] - rec) * wRgb;
                float err = dot(diff, diff);
                if (err < eBestC) { eBestC = err; bestC = qc; }
            }
            idxC[i] = bestC;
            totErr += eBestC;

            uint bestA = 0u;
            float eBestA = 1e30;
            for (uint qa = 0u; qa < 8u; qa++) {
                float w = bcn_w3(qa);
                float rec = floor(((64.0 - w) * fa0 + w * fa1 + 32.0) * (1.0 / 64.0));
                float diff = (alp[i] - rec) * wAlp;
                float err = diff * diff;
                if (err < eBestA) { eBestA = err; bestA = qa; }
            }
            idxA[i] = bestA;
            totErr += eBestA;
        }

        if (idxC[0] >= 2u) {
            uint3 tmp = q0; q0 = q1; q1 = tmp;
            for (uint i = 0u; i < 16u; i++) idxC[i] = 3u - idxC[i];
        }
        if (idxA[0] >= 4u) {
            uint tmp = qa0; qa0 = qa1; qa1 = tmp;
            for (uint i = 0u; i < 16u; i++) idxA[i] = 7u - idxA[i];
        }

        uint4 outBits = uint4(0u, 0u, 0u, 0u);
        uint pos = 0u;
        put_bits(outBits, pos, 0x10u, 5u);
        put_bits(outBits, pos, rot, 2u);
        put_bits(outBits, pos, 0u, 1u);
        put_bits(outBits, pos, q0.x, 5u);
        put_bits(outBits, pos, q1.x, 5u);
        put_bits(outBits, pos, q0.y, 5u);
        put_bits(outBits, pos, q1.y, 5u);
        put_bits(outBits, pos, q0.z, 5u);
        put_bits(outBits, pos, q1.z, 5u);
        put_bits(outBits, pos, qa0, 6u);
        put_bits(outBits, pos, qa1, 6u);
        put_bits(outBits, pos, idxC[0], 1u);
        for (uint i = 1u; i < 16u; i++) put_bits(outBits, pos, idxC[i], 2u);
        put_bits(outBits, pos, idxA[0], 2u);
        for (uint i = 1u; i < 16u; i++) put_bits(outBits, pos, idxA[i], 3u);

        outM4a.bits = outBits;
        outM4a.err = totErr;
    }

    // ---- Candidate 3: BC7 Mode 4 idxMode=1 (3-bit RGB LS from immutable ep0_pca/ep1_pca + shared 2-bit Alpha ea0_2/ea1_2) ----
    {
        float3 ep0_3 = ep0_pca;
        float3 ep1_3 = ep1_pca;
        if (dLen2 > 1e-4) {
            float a00 = 0.0, a01 = 0.0, a11 = 0.0;
            float3 b0 = float3(0.0, 0.0, 0.0);
            float3 b1 = float3(0.0, 0.0, 0.0);
            for (uint i = 0u; i < 16u; i++) {
                float u = clamp(dot((rgb[i] - ep0_pca) * wRgb, dSpan) / dLen2, 0.0, 1.0);
                uint q = uint(round(u * 7.0));
                float w = bcn_w3(q) * (1.0 / 64.0);
                float omw = 1.0 - w;
                a00 += omw * omw;
                a01 += omw * w;
                a11 += w * w;
                b0 += omw * rgb[i];
                b1 += w * rgb[i];
            }
            float det = a00 * a11 - a01 * a01;
            if (det > 1e-4) {
                float invD = 1.0 / det;
                ep0_3 = clamp((a11 * b0 - a01 * b1) * invD, float3(0.0, 0.0, 0.0), float3(255.0, 255.0, 255.0));
                ep1_3 = clamp((a00 * b1 - a01 * b0) * invD, float3(0.0, 0.0, 0.0), float3(255.0, 255.0, 255.0));
            }
        }

        uint3 q0 = uint3(clamp(floor(ep0_3 * (31.0 / 255.0) + 0.5), float3(0.0, 0.0, 0.0), float3(31.0, 31.0, 31.0)));
        uint3 q1 = uint3(clamp(floor(ep1_3 * (31.0 / 255.0) + 0.5), float3(0.0, 0.0, 0.0), float3(31.0, 31.0, 31.0)));
        float3 f0 = float3((q0 << 3u) | (q0 >> 2u));
        float3 f1 = float3((q1 << 3u) | (q1 >> 2u));

        uint qa0 = uint(clamp(floor(ea0_2 * (63.0 / 255.0) + 0.5), 0.0, 63.0));
        uint qa1 = uint(clamp(floor(ea1_2 * (63.0 / 255.0) + 0.5), 0.0, 63.0));
        float fa0 = float((qa0 << 2u) | (qa0 >> 4u));
        float fa1 = float((qa1 << 2u) | (qa1 >> 4u));

        float totErr = 0.0;
        for (uint i = 0u; i < 16u; i++) {
            uint bestC = 0u;
            float eBestC = 1e30;
            for (uint qc = 0u; qc < 8u; qc++) {
                float w = bcn_w3(qc);
                float3 rec = floor(((64.0 - w) * f0 + w * f1 + 32.0) * (1.0 / 64.0));
                float3 diff = (rgb[i] - rec) * wRgb;
                float err = dot(diff, diff);
                if (err < eBestC) { eBestC = err; bestC = qc; }
            }
            idxC[i] = bestC;
            totErr += eBestC;

            uint bestA = 0u;
            float eBestA = 1e30;
            for (uint qa = 0u; qa < 4u; qa++) {
                float w = bcn_w2(qa);
                float rec = floor(((64.0 - w) * fa0 + w * fa1 + 32.0) * (1.0 / 64.0));
                float diff = (alp[i] - rec) * wAlp;
                float err = diff * diff;
                if (err < eBestA) { eBestA = err; bestA = qa; }
            }
            idxA[i] = bestA;
            totErr += eBestA;
        }

        if (idxC[0] >= 4u) {
            uint3 tmp = q0; q0 = q1; q1 = tmp;
            for (uint i = 0u; i < 16u; i++) idxC[i] = 7u - idxC[i];
        }
        if (idxA[0] >= 2u) {
            uint tmp = qa0; qa0 = qa1; qa1 = tmp;
            for (uint i = 0u; i < 16u; i++) idxA[i] = 3u - idxA[i];
        }

        uint4 outBits = uint4(0u, 0u, 0u, 0u);
        uint pos = 0u;
        put_bits(outBits, pos, 0x10u, 5u);
        put_bits(outBits, pos, rot, 2u);
        put_bits(outBits, pos, 1u, 1u);
        put_bits(outBits, pos, q0.x, 5u);
        put_bits(outBits, pos, q1.x, 5u);
        put_bits(outBits, pos, q0.y, 5u);
        put_bits(outBits, pos, q1.y, 5u);
        put_bits(outBits, pos, q0.z, 5u);
        put_bits(outBits, pos, q1.z, 5u);
        put_bits(outBits, pos, qa0, 6u);
        put_bits(outBits, pos, qa1, 6u);
        put_bits(outBits, pos, idxA[0], 1u);
        for (uint i = 1u; i < 16u; i++) put_bits(outBits, pos, idxA[i], 2u);
        put_bits(outBits, pos, idxC[0], 2u);
        for (uint i = 1u; i < 16u; i++) put_bits(outBits, pos, idxC[i], 3u);

        outM4b.bits = outBits;
        outM4b.err = totErr;
    }
}

void encode_bc7_rot_m5_m4(inout float4 px[16], uint rot, float4 chW, inout Bc7Cand best) {
    Bc7Cand m5, m4a, m4b;
    encode_bc7_rot_m5_m4_all(px, rot, chW, m5, m4a, m4b);
    if (m5.err < best.err) best = m5;
    if (m4a.err < best.err) best = m4a;
    if (m4b.err < best.err) best = m4b;
}

// BC4 Single-Channel 64-Bit Block Encoder (also composes BC5!)
uint2 encode_bc4_channel(inout float vals[16]) {
    float vMin = 255.0;
    float vMax = 0.0;
    for (uint i = 0u; i < 16u; i++) {
        vMin = min(vMin, vals[i]);
        vMax = max(vMax, vals[i]);
    }
    uint e0 = uint(clamp(round(vMax), 0.0, 255.0));
    uint e1 = uint(clamp(round(vMin), 0.0, 255.0));
    if (e0 == e1) {
        return uint2(e0 | (e1 << 8u), 0u);
    }
    float f0 = float(e0);
    float f1 = float(e1);
    float pal[8] = {
        f0, f1,
        floor((6.0 * f0 + 1.0 * f1 + 3.5) / 7.0),
        floor((5.0 * f0 + 2.0 * f1 + 3.5) / 7.0),
        floor((4.0 * f0 + 3.0 * f1 + 3.5) / 7.0),
        floor((3.0 * f0 + 4.0 * f1 + 3.5) / 7.0),
        floor((2.0 * f0 + 5.0 * f1 + 3.5) / 7.0),
        floor((1.0 * f0 + 6.0 * f1 + 3.5) / 7.0)
    };
    uint4 bits = uint4(0u, 0u, 0u, 0u);
    uint pos = 0u;
    put_bits(bits, pos, e0, 8u);
    put_bits(bits, pos, e1, 8u);
    for (uint i = 0u; i < 16u; i++) {
        uint bestK = 0u;
        float bestE = 1e30;
        for (uint k = 0u; k < 8u; k++) {
            float d = vals[i] - pal[k];
            float e = d * d;
            if (e < bestE) { bestE = e; bestK = k; }
        }
        put_bits(bits, pos, bestK, 3u);
    }
    return uint2(bits.x, bits.y);
}
