// Synth-6K v6.6.0 Standalone Procedural Micro-Detail Slang Library (shaders/s6k/s6k_micro_detail_lib.slang)
// Standalone single-source library: NO #include "s6k_common.slang", EVERY symbol prefixed s6k_md_*,
// primitive argument types on all public functions for zero-collision embedding into host WGSL/SPIR-V/HLSL/GLSL shaders.
//
// Locked ABI & Math Contract:
//   Modes (params0.x): 0 = OFF, 1 = GRANULAR, 2 = FIBROUS, 3 = GLAZE
//   params0 = (mode, strength, normalScale, roughScale)
//   params1 = (albedoScale=0.0, anisoRatio in {1,2,4,8}, anisoAngleRad in {0, PI/2}, fadeStartMag >= 4.0)

uint s6k_md_hash3(uint x, uint y, uint z) {
    uint h = x * 374761393u + y * 668265263u + z * 2246822519u + 3266489917u;
    h = (h ^ (h >> 13u)) * 1274126177u;
    return h ^ (h >> 16u);
}

float2 s6k_md_grad(uint h) {
    switch (h & 15u) {
        case 0u:  return float2( 1.0f,         0.0f);
        case 1u:  return float2( 0.92387953f,  0.38268343f);
        case 2u:  return float2( 0.70710678f,  0.70710678f);
        case 3u:  return float2( 0.38268343f,  0.92387953f);
        case 4u:  return float2( 0.0f,         1.0f);
        case 5u:  return float2(-0.38268343f,  0.92387953f);
        case 6u:  return float2(-0.70710678f,  0.70710678f);
        case 7u:  return float2(-0.92387953f,  0.38268343f);
        case 8u:  return float2(-1.0f,         0.0f);
        case 9u:  return float2(-0.92387953f, -0.38268343f);
        case 10u: return float2(-0.70710678f, -0.70710678f);
        case 11u: return float2(-0.38268343f, -0.92387953f);
        case 12u: return float2( 0.0f,        -1.0f);
        case 13u: return float2( 0.38268343f, -0.92387953f);
        case 14u: return float2( 0.70710678f, -0.70710678f);
        default:  return float2( 0.92387953f, -0.38268343f);
    }
}

uint s6k_md_pmod(int c, uint p) {
    int ip = int(max(p, 1u));
    int r = c % ip;
    return uint(r < 0 ? (r + ip) : r);
}

uint2 s6k_md_aniso_shift(uint mode, float4 params1) {
    if (mode != 2u) {
        return uint2(0u, 0u);
    }
    float r = params1.y;
    uint rShift = (r >= 6.0f) ? 3u : ((r >= 3.0f) ? 2u : ((r >= 1.5f) ? 1u : 0u));
    bool horiz = params1.z < 0.78539816f;
    return horiz ? uint2(rShift, 0u) : uint2(0u, rShift);
}

float s6k_md_sigma_max(float2 a, float2 b) {
    float g00 = dot(a, a);
    float g11 = dot(b, b);
    float g01 = dot(a, b);
    float tr = g00 + g11;
    float df = g00 - g11;
    float disc = sqrt(max(df * df + 4.0f * g01 * g01, 0.0f));
    return sqrt(max(0.5f * (tr + disc), 0.0f));
}

float3 s6k_md_noise_band(
    int2 cTex,
    float2 fTex,
    uint2 bakedSize,
    uint isClamp,
    uint seed,
    int j,
    uint2 shifts
) {
    int shX = j - int(shifts.x);
    int shY = j - int(shifts.y);
    int cX = (isClamp == 0u) ? int(s6k_md_pmod(cTex.x, bakedSize.x)) : cTex.x;
    int cY = (isClamp == 0u) ? int(s6k_md_pmod(cTex.y, bakedSize.y)) : cTex.y;

    int cellX;
    float fx;
    uint perX;
    if (shX >= 0) {
        uint uShX = uint(shX);
        float scX = float(1u << uShX);
        float sfX = fTex.x * scX;
        float flX = floor(sfX);
        cellX = int(uint(cX) << uShX) + int(flX);
        fx = sfX - flX;
        perX = max(bakedSize.x << uShX, 1u);
    } else {
        uint kX = uint(-shX);
        int mX = int((1u << kX) - 1u);
        float invX = 1.0f / float(1u << kX);
        float remX = (float(cX & mX) + fTex.x) * invX;
        float flX = floor(remX);
        cellX = (cX >> int(kX)) + int(flX);
        fx = remX - flX;
        perX = max(bakedSize.x >> kX, 1u);
    }

    int cellY;
    float fy;
    uint perY;
    if (shY >= 0) {
        uint uShY = uint(shY);
        float scY = float(1u << uShY);
        float sfY = fTex.y * scY;
        float flY = floor(sfY);
        cellY = int(uint(cY) << uShY) + int(flY);
        fy = sfY - flY;
        perY = max(bakedSize.y << uShY, 1u);
    } else {
        uint kY = uint(-shY);
        int mY = int((1u << kY) - 1u);
        float invY = 1.0f / float(1u << kY);
        float remY = (float(cY & mY) + fTex.y) * invY;
        float flY = floor(remY);
        cellY = (cY >> int(kY)) + int(flY);
        fy = remY - flY;
        perY = max(bakedSize.y >> kY, 1u);
    }

    uint x0 = (isClamp == 0u) ? s6k_md_pmod(cellX, perX) : uint(cellX);
    uint x1 = (isClamp == 0u) ? s6k_md_pmod(cellX + 1, perX) : uint(cellX + 1);
    uint y0 = (isClamp == 0u) ? s6k_md_pmod(cellY, perY) : uint(cellY);
    uint y1 = (isClamp == 0u) ? s6k_md_pmod(cellY + 1, perY) : uint(cellY + 1);

    uint bandSeed = seed ^ (uint(j + 1) * 2654435761u);
    float2 g00 = s6k_md_grad(s6k_md_hash3(x0, y0, bandSeed));
    float2 g10 = s6k_md_grad(s6k_md_hash3(x1, y0, bandSeed));
    float2 g01 = s6k_md_grad(s6k_md_hash3(x0, y1, bandSeed));
    float2 g11 = s6k_md_grad(s6k_md_hash3(x1, y1, bandSeed));

    float n00 = dot(g00, float2(fx,        fy));
    float n10 = dot(g10, float2(fx - 1.0f, fy));
    float n01 = dot(g01, float2(fx,        fy - 1.0f));
    float n11 = dot(g11, float2(fx - 1.0f, fy - 1.0f));

    float ux = fx * fx * fx * (fx * (fx * 6.0f - 15.0f) + 10.0f);
    float uy = fy * fy * fy * (fy * (fy * 6.0f - 15.0f) + 10.0f);
    float fx1 = fx - 1.0f;
    float fy1 = fy - 1.0f;
    float dux = 30.0f * fx * fx * fx1 * fx1;
    float duy = 30.0f * fy * fy * fy1 * fy1;

    float nx0 = n00 + ux * (n10 - n00);
    float nx1 = n01 + ux * (n11 - n01);
    float val = nx0 + uy * (nx1 - nx0);

    float dnx0dx = g00.x + ux * (g10.x - g00.x) + dux * (n10 - n00);
    float dnx1dx = g01.x + ux * (g11.x - g01.x) + dux * (n11 - n01);
    float dvx = dnx0dx + uy * (dnx1dx - dnx0dx);

    float dnx0dy = g00.y + ux * (g10.y - g00.y);
    float dnx1dy = g01.y + ux * (g11.y - g01.y);
    float dvy = dnx0dy + uy * (dnx1dy - dnx0dy) + duy * (nx1 - nx0);

    return float3(val, dvx, dvy) * 1.41421356f;
}

float4 s6k_md_footprint(float2 a, float2 b, float4 params0, float4 params1) {
    uint mode = uint(round(max(params0.x, 0.0f)));
    float strength = params0.y;

    float g00 = dot(a, a);
    float g11 = dot(b, b);
    float g01 = dot(a, b);
    float trace = g00 + g11;
    float diff = g00 - g11;
    float disc = sqrt(max(diff * diff + 4.0f * g01 * g01, 0.0f));
    float rhoJ = sqrt(max(0.5f * (trace + disc), 0.0f));
    float det = a.x * b.y - a.y * b.x;
    bool validFootprint = (rhoJ > 1e-5f) && (trace > 1e-10f) && (abs(det) > 1e-4f * trace);

    uint2 shifts = s6k_md_aniso_shift(mode, params1);
    float invRx = 1.0f / float(1u << shifts.x);
    float invRy = 1.0f / float(1u << shifts.y);
    float rhoAJ = s6k_md_sigma_max(float2(a.x * invRx, a.y * invRy), float2(b.x * invRx, b.y * invRy));

    float M = validFootprint ? (1.0f / max(rhoJ, 1e-5f)) : 0.0f;
    float fadeStart = max(params1.w, 4.0f);
    float gate = (validFootprint && (mode != 0u) && (strength > 0.0f) && (M > fadeStart))
        ? smoothstep(fadeStart, 2.0f * fadeStart, M)
        : 0.0f;
    return float4(M, rhoJ, rhoAJ, gate);
}

float s6k_md_edge_mask(float4 c0, float4 cE, float4 cW, float4 cS, float4 cN) {
    float eu = max(max(length(cE - c0), length(c0 - cW)), length(cE - cW));
    float ev = max(max(length(cS - c0), length(c0 - cN)), length(cS - cN));
    return 1.0f - smoothstep(0.10f, 0.30f, sqrt(eu * eu + ev * ev));
}

float4 s6k_md_apply(
    int2 cTex,
    float2 fTex,
    uint2 bakedSize,
    uint isClamp,
    uint seed,
    float4 fp,
    float3 baseNrmTS,
    float baseRough,
    float surfaceMask,
    float edgeMask,
    float normalYSign,
    float4 params0,
    float4 params1
) {
    uint mode = uint(round(max(params0.x, 0.0f)));
    float strength = clamp(params0.y, 0.0f, 2.0f);
    float normalScale = max(params0.z, 0.0f);
    float roughScale = max(params0.w, 0.0f);
    float M = fp.x;
    float rhoAJ = fp.z;
    float gate = fp.w;

    if (mode == 0u || gate <= 0.0f || strength <= 0.0f || surfaceMask <= 0.0f || edgeMask <= 0.0f) {
        return float4(baseNrmTS, baseRough);
    }

    float rghMask = (mode == 3u) ? 1.0f : smoothstep(0.14f, 0.45f, baseRough);
    float finalMask = gate * clamp(surfaceMask, 0.0f, 1.0f) * clamp(edgeMask, 0.0f, 1.0f) * rghMask * strength;
    if (finalMask <= 1e-6f) {
        return float4(baseNrmTS, baseRough);
    }

    float s = min(log2(0.125f / max(rhoAJ, 1e-6f)), 9.0f);
    float kf = floor(s);
    int k = int(kf);
    float t = s - kf;
    float omt = 1.0f - t;
    float3 wRaw = float3(0.5f * omt * omt, 0.5f + t - t * t, 0.5f * t * t);
    float3 wNorm = wRaw / max(length(wRaw), 1e-6f);

    int j0 = k - 1;
    int j1 = k;
    int j2 = k + 1;
    float b0 = (j0 >= 0) ? wNorm.x : 0.0f;
    float b1 = (j1 >= 0) ? wNorm.y : 0.0f;
    float b2 = (j2 >= 0) ? wNorm.z : 0.0f;

    float anchor = (mode == 1u) ? (0.30f * (1.0f - smoothstep(128.0f, 256.0f, M))) : 0.0f;
    float a2 = anchor * anchor;
    float rem2 = max(1.0f - a2, 0.0f);
    float rem = sqrt(rem2);

    float c0 = (j0 == 0) ? sqrt(a2 + rem2 * b0 * b0) : (rem * b0);
    float c1 = (j1 == 0) ? sqrt(a2 + rem2 * b1 * b1) : (rem * b1);
    float c2 = (j2 == 0) ? sqrt(a2 + rem2 * b2 * b2) : (rem * b2);

    uint2 shifts = s6k_md_aniso_shift(mode, params1);
    float invRx = 1.0f / float(1u << shifts.x);
    float invRy = 1.0f / float(1u << shifts.y);

    float microVal = 0.0f;
    float2 gradH = float2(0.0f, 0.0f);

    if (j0 >= 0 && c0 > 1e-5f) {
        float3 n = s6k_md_noise_band(cTex, fTex, bakedSize, isClamp, seed, j0, shifts);
        microVal += c0 * n.x;
        gradH += c0 * float2(n.y * invRx, n.z * invRy);
    }
    if (j1 >= 0 && c1 > 1e-5f) {
        float3 n = s6k_md_noise_band(cTex, fTex, bakedSize, isClamp, seed, j1, shifts);
        microVal += c1 * n.x;
        gradH += c1 * float2(n.y * invRx, n.z * invRy);
    }
    if (j2 >= 0 && c2 > 1e-5f) {
        float3 n = s6k_md_noise_band(cTex, fTex, bakedSize, isClamp, seed, j2, shifts);
        microVal += c2 * n.x;
        gradH += c2 * float2(n.y * invRx, n.z * invRy);
    }
    if (k >= 2 && anchor > 1e-4f) {
        float3 n = s6k_md_noise_band(cTex, fTex, bakedSize, isClamp, seed, 0, shifts);
        microVal += anchor * n.x;
        gradH += anchor * float2(n.y * invRx, n.z * invRy);
    }

    float zRaw = baseNrmTS.z;
    float zSafe = max(zRaw, 1e-4f);
    float2 microSlope = float2(-gradH.x, -gradH.y * normalYSign) * (finalMask * normalScale);
    float3 outNrmTS = normalize(float3(baseNrmTS.xy + microSlope * zSafe, zRaw));

    float symMax = max(0.0f, min(baseRough - 0.045f, 0.98f - baseRough));
    float outRough = baseRough + clamp(microVal, -1.0f, 1.0f) * min(roughScale * finalMask, symMax);
    return float4(outNrmTS, outRough);
}
