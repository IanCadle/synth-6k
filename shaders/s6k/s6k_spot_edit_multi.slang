// Synth-6K v7.0 Single-Layout Multi-Segment Dirty-Tile Surface Spot Edit Kernel (shaders/s6k/s6k_spot_edit_multi.slang)
// Compiles cleanly to WGSL, SPIR-V 1.5 (Vulkan 1.2+), GLSL 450, and HLSL SM 6.0 (DX12).
// Single-layout bindings: b0 (u_m), t0..t1 (inTex0, inTex1), u0..u1 (outTex0, outTex1), t2 (segs).
// Uses strictly ascending smoothstep edges (1.0 - smoothstep(low, high, x)) to avoid GLSL.std.450 opcode 49 poison.

#include "s6k_common.slang"

struct SpotMultiCfg {
    float4 p0; // (segCount, 0, 0, 0)
    float4 p1; // (radius, heightDelta, wetness, patina)
    float4 p2; // (wear, rimStrength, normalStrength, isCapsule)
    float4 p3; // (dirtyX, dirtyY, dirtyW, dirtyH)
    float4 p4; // (texW, texH, wrap, normalRange[<=0 => 1.0])
    float4 p5; // (coatKc.rgb, coatDepth)
    float4 p6; // (coatSc.rgb, roughBias)
    float4 p7; // (flags[>=0.5 => linearAlbedoMips], 0, 0, 0)
};

[[vk::binding(0, 0)]] ConstantBuffer<SpotMultiCfg> u_m;
[[vk::binding(1, 0)]] Texture2D<float4> inTex0;
[[vk::binding(2, 0)]] Texture2D<float4> inTex1;
[[vk::binding(3, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> outTex0;
[[vk::binding(4, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> outTex1;
[[vk::binding(5, 0)]] StructuredBuffer<float4> segs;

float spm_seg_dist(float2 p, float2 a, float2 b, float2 texDim, bool doWrap) {
    float2 pa0 = p - a;
    float2 ba = b - a;
    if (doWrap) {
        pa0 -= round(pa0 / texDim) * texDim;
        ba -= round(ba / texDim) * texDim;
    }
    float b2 = dot(ba, ba);
    if (b2 > 1e-4) {
        if (!doWrap) {
            float t = clamp(dot(pa0, ba) / b2, 0.0, 1.0);
            return length(pa0 - ba * t);
        }
        float invB2 = 1.0 / b2;
        float best2 = 1e30;
        for (int oy = -1; oy <= 1; oy++) {
            for (int ox = -1; ox <= 1; ox++) {
                float2 pa = pa0 + float2(float(ox), float(oy)) * texDim;
                float t = clamp(dot(pa, ba) * invB2, 0.0, 1.0);
                float2 d = pa - ba * t;
                best2 = min(best2, dot(d, d));
            }
        }
        return sqrt(best2);
    }
    return length(pa0);
}

float spm_multi_dist(float2 p, float2 texDim, bool doWrap, uint segCount) {
    float best = 1e20;
    for (uint k = 0u; k < segCount; k++) {
        float4 seg = segs[k];
        best = min(best, spm_seg_dist(p, seg.xy, seg.zw, texDim, doWrap));
    }
    return best;
}

float spm_height_profile(float d, float radius, float heightDelta, float rimStrength) {
    float u = d / max(radius, 1.0);
    if (u >= 1.35) return 0.0;
    float core = 1.0 - smoothstep(0.0, 1.0, u);
    core = core * core * (3.0 - 2.0 * core);
    float rim = 0.0;
    if (rimStrength > 1e-4 && heightDelta < 0.0) {
        float rt = clamp((u - 0.72) / 0.63, 0.0, 1.0);
        float bell = sin(rt * 3.14159265);
        rim = (-heightDelta) * rimStrength * bell * bell;
    }
    return heightDelta * core + rim;
}

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_spot_edit_multi(uint3 gid : SV_DispatchThreadID) {
    uint dirtyX = uint(max(u_m.p3.x, 0.0));
    uint dirtyY = uint(max(u_m.p3.y, 0.0));
    uint dirtyW = uint(max(u_m.p3.z, 0.0));
    uint dirtyH = uint(max(u_m.p3.w, 0.0));
    if (gid.x >= dirtyW || gid.y >= dirtyH) return;

    uint texW = uint(max(u_m.p4.x, 1.0));
    uint texH = uint(max(u_m.p4.y, 1.0));
    uint px = dirtyX + gid.x;
    uint py = dirtyY + gid.y;
    if (px >= texW || py >= texH) return;

    uint segCount = uint(max(u_m.p0.x, 1.0));
    bool doWrap = u_m.p4.z > 0.5;
    float2 texDim = float2(float(texW), float(texH));
    float2 pos = float2(float(px) + 0.5, float(py) + 0.5);
    float radius = max(u_m.p1.x, 1.0);
    float heightDelta = u_m.p1.y;
    float wetAmt = clamp(u_m.p1.z, 0.0, 1.0);
    float patAmt = clamp(u_m.p1.w, 0.0, 1.0);
    float wearAmt = clamp(u_m.p2.x, 0.0, 1.0);
    float rimStr = clamp(u_m.p2.y, 0.0, 1.0);
    float nrmStr = max(u_m.p2.z, 0.0);

    float dC = spm_multi_dist(pos, texDim, doWrap, segCount);
    float u = dC / radius;
    float4 t0 = inTex0.Load(int3(int(px), int(py), 0));
    float4 t1 = inTex1.Load(int3(int(px), int(py), 0));

    if (u >= 1.38) {
        outTex0.Store(gid.xy, t0);
        outTex1.Store(gid.xy, t1);
        return;
    }

    float dhC = spm_height_profile(dC, radius, heightDelta, rimStr);
    float wetMask = 1.0 - smoothstep(0.15, 1.05, u);
    wetMask = wetMask * wetMask * (3.0 - 2.0 * wetMask);

    float nr = u_m.p4.w > 0.0 ? clamp(u_m.p4.w, 0.05, 1.0) : 1.0;
    bool linearAlb = u_m.p7.x >= 0.5;

    float3 alb = linearAlb ? clamp(t0.rgb, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0)) : srgb_to_linear(t0.rgb);
    float rgh = clamp(t0.a, 0.045, 0.99);
    float2 nxy0 = (t1.rg * 2.0 - 1.0) * nr;
    float3 nrm = normalize(float3(nxy0, sqrt(max(1.0 - dot(nxy0, nxy0), 0.01))));
    float ao = clamp(t1.b, 0.0, 1.0);
    float h = clamp(t1.a + dhC, 0.0, 1.0);
    if (dhC < -1e-4) {
        ao = clamp(ao * (1.0 + dhC * 0.45), 0.12, 1.0);
    }

    if (abs(heightDelta) > 1e-5 && nrmStr > 1e-5) {
        float dXp = spm_multi_dist(pos + float2(1.0, 0.0), texDim, doWrap, segCount);
        float dXm = spm_multi_dist(pos - float2(1.0, 0.0), texDim, doWrap, segCount);
        float dYp = spm_multi_dist(pos + float2(0.0, 1.0), texDim, doWrap, segCount);
        float dYm = spm_multi_dist(pos - float2(0.0, 1.0), texDim, doWrap, segCount);
        float gx = (spm_height_profile(dXp, radius, heightDelta, rimStr) - spm_height_profile(dXm, radius, heightDelta, rimStr)) * 0.5;
        float gy = (spm_height_profile(dYp, radius, heightDelta, rimStr) - spm_height_profile(dYm, radius, heightDelta, rimStr)) * 0.5;
        float2 nxy = nrm.xy + float2(-gx, +gy) * (nrmStr * radius * 0.35);
        float l = length(nxy);
        if (l > 0.94) nxy *= (0.94 / max(l, 1e-6));
        nrm = normalize(float3(nxy, sqrt(max(1.0 - dot(nxy, nxy), 0.01))));
    }

    float rghBias = u_m.p6.w;
    if (wetMask > 1e-4 && (wetAmt > 1e-4 || patAmt > 1e-4 || wearAmt > 1e-4 || abs(rghBias) > 1e-5)) {
        float wWear = clamp(wearAmt * wetMask, 0.0, 1.0);
        if (wWear > 1e-4) {
            float wMask = wWear * (smoothstep(0.55, 0.90, h) * smoothstep(0.60, 0.92, ao));
            alb = clamp(alb * (1.0 + 0.25 * wMask), float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
            rgh = clamp(rgh - 0.24 * wMask, 0.045, 0.98);
        }
        float wPat = clamp(patAmt * wetMask, 0.0, 1.0);
        if (wPat > 1e-4) {
            float crev = (1.0 - smoothstep(0.16, 0.56, h)) * 0.65 + (1.0 - smoothstep(0.30, 0.86, ao)) * 0.85;
            float dCoat = wPat * max(u_m.p5.w, 0.5) * smoothstep(0.22, 0.85, crev * 0.95);
            alb = km_coating(alb, u_m.p5.xyz, u_m.p6.xyz, dCoat);
            rgh = clamp(lerp(rgh, 0.88, clamp(dCoat * 0.75, 0.0, 0.85)), 0.045, 0.98);
        }
        float wWet = clamp(wetAmt * wetMask, 0.0, 1.0);
        if (wWet > 1e-4) {
            float wp = clamp(wWet * (1.35 - 0.5 * h), 0.0, 1.0);
            float3 rhoWet = lekner_dorf_wet(alb, wp, 0.020059, 0.58, float3(0.03, 0.05, 0.10), 0.15);
            alb = lerp(alb, rhoWet, smoothstep(0.0, 0.35, wp));
            float flatAmt = max(smoothstep(0.18, 0.92, wp) * 0.55, smoothstep(h - 0.04, h + 0.04, 0.85 * wWet * wWet));
            rgh = clamp(lerp(rgh, 0.028, flatAmt), 0.025, 0.98);
            float2 nFlat = lerp(nrm.xy, float2(0.0, 0.0), flatAmt);
            nrm = normalize(float3(nFlat, sqrt(max(1.0 - dot(nFlat, nFlat), 0.01))));
            ao = lerp(ao, 1.0 - (1.0 - ao) * 0.65, flatAmt);
        }
        rgh = clamp(rgh + rghBias * wetMask, 0.025, 0.98);
    }

    float3 albOut = linearAlb ? clamp(alb, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0)) : linear_to_srgb(alb);
    float2 nEnc = (nr < 0.9999) ? clamp(nrm.xy / nr, float2(-1.0, -1.0), float2(1.0, 1.0)) : nrm.xy;
    outTex0.Store(gid.xy, float4(albOut, rgh));
    outTex1.Store(gid.xy, float4(0.5 + 0.5 * nEnc.x, 0.5 + 0.5 * nEnc.y, ao, h));
}
