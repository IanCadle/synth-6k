// Synth-6K v2 Module G: Runtime Living Material & Virtual Tile Cache Sampling Library
// Portable WGSL/SPIR-V/GLSL/HLSL shading functions for Project Genesis, Godot 4, and Unity:
//   - Virtual Mode-Q 1032^2 aproned BC7 tile cache lookup + 64-byte atomic feedback request
//   - Height-ordered Lekner-Dorf wetness & standing puddle meniscus flattening
//   - Live Kubelka-Munk moss/patina/dust accumulation in upward concavities
//   - Convexity edge-wear & roughness bias
//   - Heitz-Neyret variance-preserving infinite non-tiling world-space hex/triangle sampling

#include "s6k_common.slang"

struct S6kLiveParams {
    float4 wetPatinaWearRgh; // (wetness, patina_moss, edge_wear, rough_bias)
    float4 coatKcDepth;      // (coat_Kc.rgb, coat_depth_scale)
    float4 coatScMeanRgh;    // (coat_Sc.rgb, preset_mean_rough)
    float4 meanAlbNonTile;   // (preset_mean_albedo_lin.rgb, non_tiling_blend)
};

struct S6kSample {
    float3 albedo;
    float roughness;
    float3 normalTS;
    float ao;
    float height;
};

S6kSample unpack_s6k_texels(float4 t0, float4 t1) {
    S6kSample s;
    s.albedo = srgb_to_linear(t0.rgb);
    s.roughness = clamp(t0.a, 0.045, 0.99);
    float2 nxy = t1.rg * 2.0 - 1.0;
    float nz = sqrt(max(1.0 - dot(nxy, nxy), 0.0025));
    s.normalTS = normalize(float3(nxy.x, nxy.y, nz));
    s.ao = clamp(t1.b, 0.0, 1.0);
    s.height = clamp(t1.a, 0.0, 1.0);
    return s;
}

S6kSample unpack_s6k_texels_ex(float4 t0, float4 t1, float nr, bool linearAlb) {
    S6kSample s;
    s.albedo = linearAlb ? clamp(t0.rgb, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0)) : srgb_to_linear(t0.rgb);
    s.roughness = clamp(t0.a, 0.045, 0.99);
    float2 nxy = (t1.rg * 2.0 - 1.0) * nr;
    float nz = sqrt(max(1.0 - dot(nxy, nxy), 0.01));
    s.normalTS = normalize(float3(nxy.x, nxy.y, nz));
    s.ao = clamp(t1.b, 0.0, 1.0);
    s.height = clamp(t1.a, 0.0, 1.0);
    return s;
}

// Applies zero-rebake live physical modulation (wetness + puddles + KM patina/moss + edge wear)
S6kSample apply_s6k_living_material(S6kSample m, S6kLiveParams lp, float worldUpDot) {
    S6kSample o = m;

    // 1. Convexity edge-wear (exposes brighter/smoother substrate on exposed crests)
    float wear = clamp(lp.wetPatinaWearRgh.z, 0.0, 1.0);
    if (wear > 1e-4) {
        float crest = smoothstep(0.55, 0.90, o.height) * smoothstep(0.60, 0.92, o.ao);
        float wMask = wear * crest;
        o.albedo = clamp(o.albedo * (1.0 + 0.25 * wMask), float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
        o.roughness = clamp(o.roughness - 0.24 * wMask, 0.045, 0.98);
    }

    // 2. Live Kubelka-Munk moss/patina/dust coating strictly in mortar joints, cracks & height valleys
    float pat = clamp(lp.wetPatinaWearRgh.y, 0.0, 1.0);
    if (pat > 1e-4) {
        float crevice = (1.0 - smoothstep(0.16, 0.56, o.height)) * 0.65 + (1.0 - smoothstep(0.30, 0.86, o.ao)) * 0.85;
        float concav = smoothstep(0.22, 0.85, crevice * (0.50 + 0.50 * max(worldUpDot, 0.0)));
        float dCoat = pat * max(lp.coatKcDepth.w, 0.5) * concav;
        o.albedo = km_coating(o.albedo, lp.coatKcDepth.rgb, lp.coatScMeanRgh.rgb, dCoat);
        o.roughness = clamp(lerp(o.roughness, 0.88, clamp(dCoat * 0.75, 0.0, 0.85)), 0.045, 0.98);
    }

    // 3. Height-ordered Lekner-Dorf wetness + standing puddle meniscus
    float w = clamp(lp.wetPatinaWearRgh.x, 0.0, 1.0);
    if (w > 1e-4) {
        float w_pore = clamp(w * (1.35 - 0.50 * o.height), 0.0, 1.0);
        float3 rhoWet = lekner_dorf_wet(o.albedo, w_pore, 0.020059, 0.58, float3(0.03, 0.05, 0.10), 0.15);
        o.albedo = lerp(o.albedo, rhoWet, smoothstep(0.0, 0.35, w_pore));
        float meniscus = smoothstep(0.18, 0.92, w_pore);
        float puddle = smoothstep(o.height - 0.04, o.height + 0.04, 0.85 * w * w);
        float flatAmt = max(meniscus * 0.55, puddle);
        o.roughness = clamp(lerp(o.roughness, 0.028, flatAmt), 0.025, 0.98);
        float2 nFlat = lerp(o.normalTS.xy, float2(0.0, 0.0), flatAmt);
        o.normalTS = normalize(float3(nFlat, sqrt(max(1.0 - dot(nFlat, nFlat), 0.0025))));
        o.ao = lerp(o.ao, 1.0 - (1.0 - o.ao) * 0.65, flatAmt);
    }

    // 4. Roughness bias
    o.roughness = clamp(o.roughness + lp.wetPatinaWearRgh.w, 0.025, 0.98);
    return o;
}

// Compute shader entry points for live preview, localized 32x32 dirty-tile spot edits (B6),
// and height-modulated variance-preserving stochastic hexagonal anti-repetition (B5).
// Unified 5-binding layout (b0..b4) shared across all 3 kernels in s6k_runtime_living.slang!
//   cs_apply_living_preview : u_live (64 B = S6kLiveParams)
//   cs_spot_edit            : u_live (128 B = S6kSpotParams, dirty-tile offset in dirtyRect)
//   cs_antirepeat_blend     : u_live (128 B = S6kAntiRepeatParams, height-modulated hex tiling)
struct S6kLivingUniform {
    float4 p0; // preview: wetPatinaWearRgh | spot: (x0, y0, x1, y1) px         | antiRepeat: (outW, outH, srcW, srcH)
    float4 p1; // preview: coatKcDepth      | spot: (radius, heightDelta, wet, pat) | antiRepeat: (scale, asfloat(seed_u32), tileOffX, tileOffY)
    float4 p2; // preview: coatScMeanRgh    | spot: (wear, rimStrength, normalStr, shape[0=circle,1=capsule]) | antiRepeat: (meanAlbLin.rgb, contrastPreserve)
    float4 p3; // preview: meanAlbNonTile   | spot: (dirtyX, dirtyY, dirtyW, dirtyH) | antiRepeat: (meanRgh, rotateFlags, wrapPeriod, sharpen)
    float4 p4; // spot: (texW, texH, wrap, normalRange[<=0 => 1.0]) | antiRepeat: (uvRepeat, normalRange, flowStrength, linearAlbFlag)
    float4 p5; // spot: (coatKc.rgb, coatDepth) | antiRepeatFlow: (flowW, flowH, maxTurnU, maxTurnV)
    float4 p6; // spot: (coatSc.rgb, roughBias)
    float4 p7; // spot: (flags[>=0.5 => linearAlbedoMips], 0, 0, 0)
};

[[vk::binding(0, 0)]] ConstantBuffer<S6kLivingUniform> u_live;
[[vk::binding(1, 0)]] Texture2D<float4> inTex0;
[[vk::binding(2, 0)]] Texture2D<float4> inTex1;
[[vk::binding(3, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> outTex0;
[[vk::binding(4, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> outTex1;
[[vk::binding(5, 0)]] Texture2D<float4> flowTex;
[[vk::binding(6, 0)]] SamplerState arWrapSampler;

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_apply_living_preview(uint3 gid : SV_DispatchThreadID) {
    uint w, h;
    inTex0.GetDimensions(w, h);
    if (gid.x >= w || gid.y >= h) return;
    S6kLiveParams lp;
    lp.wetPatinaWearRgh = u_live.p0;
    lp.coatKcDepth = u_live.p1;
    lp.coatScMeanRgh = u_live.p2;
    lp.meanAlbNonTile = u_live.p3;
    float4 t0 = inTex0.Load(int3(gid.xy, 0));
    float4 t1 = inTex1.Load(int3(gid.xy, 0));
    S6kSample s = unpack_s6k_texels(t0, t1);
    S6kSample m = apply_s6k_living_material(s, lp, 0.85);
    outTex0.Store(gid.xy, float4(linear_to_srgb(m.albedo), m.roughness));
    outTex1.Store(gid.xy, float4(0.5 + 0.5 * m.normalTS.x, 0.5 + 0.5 * m.normalTS.y, m.ao, m.height));
}

// -----------------------------------------------------------------------------
// B6: Localized Dirty-Tile Surface Spot Edit (footprint / tyre rut / puddle)
// Dispatched STRICTLY over touched 32x32 texel tiles; 0 pixels outside dirtyRect touched!
// -----------------------------------------------------------------------------
float spot_signed_dist(float2 p, float2 a, float2 b, float isCapsule, float2 texDim, bool doWrap) {
    float2 pa0 = p - a;
    float2 ba = b - a;
    if (doWrap) {
        pa0 -= round(pa0 / texDim) * texDim;
        ba -= round(ba / texDim) * texDim;
    }
    float b2 = dot(ba, ba);
    if (isCapsule > 0.5 && b2 > 1e-4) {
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

float spot_height_profile(float d, float radius, float heightDelta, float rimStrength) {
    float u = d / max(radius, 1.0);
    if (u >= 1.35) return 0.0;
    // Smooth core depression/bump on u in [0, 1], optional displaced rim on u in [0.75, 1.35]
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
void cs_spot_edit(uint3 gid : SV_DispatchThreadID) {
    uint dirtyX = uint(max(u_live.p3.x, 0.0));
    uint dirtyY = uint(max(u_live.p3.y, 0.0));
    uint dirtyW = uint(max(u_live.p3.z, 0.0));
    uint dirtyH = uint(max(u_live.p3.w, 0.0));
    if (gid.x >= dirtyW || gid.y >= dirtyH) return;

    uint texW = uint(max(u_live.p4.x, 1.0));
    uint texH = uint(max(u_live.p4.y, 1.0));
    uint px = dirtyX + gid.x;
    uint py = dirtyY + gid.y;
    if (px >= texW || py >= texH) return;

    bool doWrap = u_live.p4.z > 0.5;
    float2 texDim = float2(float(texW), float(texH));
    float2 pos = float2(float(px) + 0.5, float(py) + 0.5);
    float2 a = u_live.p0.xy;
    float2 b = u_live.p0.zw;
    float radius = max(u_live.p1.x, 1.0);
    float heightDelta = u_live.p1.y;
    float wetAmt = clamp(u_live.p1.z, 0.0, 1.0);
    float patAmt = clamp(u_live.p1.w, 0.0, 1.0);
    float wearAmt = clamp(u_live.p2.x, 0.0, 1.0);
    float rimStr = clamp(u_live.p2.y, 0.0, 1.0);
    float nrmStr = max(u_live.p2.z, 0.0);
    float isCap = u_live.p2.w;

    float dC = spot_signed_dist(pos, a, b, isCap, texDim, doWrap);
    float u = dC / radius;
    float4 t0 = inTex0.Load(int3(int(px), int(py), 0));
    float4 t1 = inTex1.Load(int3(int(px), int(py), 0));

    if (u >= 1.38) {
        outTex0.Store(gid.xy, t0);
        outTex1.Store(gid.xy, t1);
        return;
    }

    float dhC = spot_height_profile(dC, radius, heightDelta, rimStr);
    float wetMask = 1.0 - smoothstep(0.15, 1.05, u);
    wetMask = wetMask * wetMask * (3.0 - 2.0 * wetMask);

    float nr = u_live.p4.w > 0.0 ? clamp(u_live.p4.w, 0.05, 1.0) : 1.0;
    bool linearAlb = u_live.p7.x >= 0.5;

    S6kSample s = unpack_s6k_texels_ex(t0, t1, nr, linearAlb);
    s.height = clamp(s.height + dhC, 0.0, 1.0);
    if (dhC < -1e-4) {
        // Subtle crevice darkening inside depressed footprint / tyre rut
        s.ao = clamp(s.ao * (1.0 + dhC * 0.45), 0.12, 1.0);
    }

    if (abs(heightDelta) > 1e-5 && nrmStr > 1e-5) {
        float dXp = spot_signed_dist(pos + float2(1.0, 0.0), a, b, isCap, texDim, doWrap);
        float dXm = spot_signed_dist(pos - float2(1.0, 0.0), a, b, isCap, texDim, doWrap);
        float dYp = spot_signed_dist(pos + float2(0.0, 1.0), a, b, isCap, texDim, doWrap);
        float dYm = spot_signed_dist(pos - float2(0.0, 1.0), a, b, isCap, texDim, doWrap);
        float gx = (spot_height_profile(dXp, radius, heightDelta, rimStr) - spot_height_profile(dXm, radius, heightDelta, rimStr)) * 0.5;
        float gy = (spot_height_profile(dYp, radius, heightDelta, rimStr) - spot_height_profile(dYm, radius, heightDelta, rimStr)) * 0.5;
        float2 dn = float2(-gx, +gy) * (nrmStr * radius * 0.35);
        float2 nxy = s.normalTS.xy + dn;
        float l = length(nxy);
        if (l > 0.94) nxy *= (0.94 / max(l, 1e-6));
        s.normalTS = normalize(float3(nxy, sqrt(max(1.0 - dot(nxy, nxy), 0.01))));
    }

    float rghBias = u_live.p6.w;
    if (wetMask > 1e-4 && (wetAmt > 1e-4 || patAmt > 1e-4 || wearAmt > 1e-4 || abs(rghBias) > 1e-5)) {
        S6kLiveParams lp;
        lp.wetPatinaWearRgh = float4(wetAmt * wetMask, patAmt * wetMask, wearAmt * wetMask, rghBias * wetMask);
        lp.coatKcDepth = u_live.p5;
        lp.coatScMeanRgh = float4(u_live.p6.xyz, 0.65);
        lp.meanAlbNonTile = float4(0.3, 0.3, 0.3, 0.0);
        s = apply_s6k_living_material(s, lp, 0.90);
    }

    float3 albOut = linearAlb ? clamp(s.albedo, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0)) : linear_to_srgb(s.albedo);
    float2 nEnc = (nr < 0.9999) ? clamp(s.normalTS.xy / nr, float2(-1.0, -1.0), float2(1.0, 1.0)) : s.normalTS.xy;
    outTex0.Store(gid.xy, float4(albOut, s.roughness));
    outTex1.Store(gid.xy, float4(0.5 + 0.5 * nEnc.x, 0.5 + 0.5 * nEnc.y, s.ao, s.height));
}

// -----------------------------------------------------------------------------
// B5: Height-Modulated, Variance-Preserving Stochastic Hexagonal Anti-Repetition
// Eliminates obvious macro tiling on Tier 2 Blueprint & Tier 3 NTC walls while
// preserving brick/pebble sharpness, exact mean/contrast, and seamless boundaries!
// -----------------------------------------------------------------------------
int ar_wrap_i(int v, uint p) {
    int pi = int(p);
    int r = v % pi;
    return (r < 0) ? (r + pi) : r;
}

float4 ar_bilerp_tex(Texture2D<float4> tex, float2 uv, uint w, uint h) {
    float2 f = uv - floor(uv);
    float2 p = f * float2(float(w), float(h)) - 0.5;
    int2 p0 = int2(floor(p));
    float2 fr = p - floor(p);
    int wi = int(w);
    int hi = int(h);
    int x0 = (p0.x < 0) ? (wi - 1) : ((p0.x >= wi) ? 0 : p0.x);
    int y0 = (p0.y < 0) ? (hi - 1) : ((p0.y >= hi) ? 0 : p0.y);
    int x1 = (x0 + 1 >= wi) ? 0 : (x0 + 1);
    int y1 = (y0 + 1 >= hi) ? 0 : (y0 + 1);
    float4 c00 = tex.Load(int3(x0, y0, 0));
    float4 c10 = tex.Load(int3(x1, y0, 0));
    float4 c01 = tex.Load(int3(x0, y1, 0));
    float4 c11 = tex.Load(int3(x1, y1, 0));
    return lerp(lerp(c00, c10, fr.x), lerp(c01, c11, fr.x), fr.y);
}

float3 ar_hash3(int2 cell, uint seed) {
    uint hx = uint(cell.x * 374761393) ^ uint(cell.y * 668265263) ^ (seed * 2246822519u);
    hx = (hx ^ (hx >> 13u)) * 1274126177u;
    uint hy = (hx ^ (hx >> 16u)) * 2246822519u;
    uint hz = (hy ^ (hy >> 15u)) * 3266489917u;
    return float3(
        float(hx & 0xFFFFu) / 65536.0,
        float(hy & 0xFFFFu) / 65536.0,
        float(hz & 0xFFFFu) / 65536.0
    );
}

float2 ar_rot_uv(float2 uv, uint rotMode) {
    if (rotMode == 1u) return float2(1.0 - uv.x, 1.0 - uv.y); // 180 deg (preserves horizontal brick/plank courses!)
    if (rotMode == 2u) return float2(uv.y, 1.0 - uv.x);       // 90 deg CW
    if (rotMode == 3u) return float2(1.0 - uv.y, uv.x);       // 270 deg CW
    return uv;
}

float2 ar_rot_nxy(float2 nxy, uint rotMode) {
    if (rotMode == 1u) return float2(-nxy.x, -nxy.y);
    if (rotMode == 2u) return float2(nxy.y, -nxy.x);
    if (rotMode == 3u) return float2(-nxy.y, nxy.x);
    return nxy;
}

static const float AR_TWO_PI = 6.28318530718;
static const float AR_INV_TWO_PI = 0.159154943092;

float ar_angle_diff(float a, float b) {
    float d = a - b;
    return d - AR_TWO_PI * round(d * AR_INV_TWO_PI);
}

bool ar_sample_flow_alpha_exact(Texture2D<float4> fTex, float2 uvFlow, uint fw, uint fh, out float alpha, out float lenSq) {
    float4 s = ar_bilerp_tex(fTex, uvFlow, fw, fh);
    float2 t = s.xy * 2.0 - 1.0;
    lenSq = dot(t, t);
    if (lenSq < 1e-3) {
        alpha = 0.0;
        return false;
    }
    alpha = atan2(t.y, t.x);
    return true;
}

bool ar_sample_flow_alpha_fast(Texture2D<float4> fTex, float2 uvFlow, out float alpha, out float lenSq) {
    float4 s = fTex.SampleLevel(arWrapSampler, uvFlow, 0.0);
    float2 t = s.xy * 2.0 - 1.0;
    lenSq = dot(t, t);
    if (lenSq < 1e-3) {
        alpha = 0.0;
        return false;
    }
    alpha = atan2(t.y, t.x);
    return true;
}

float2 ar_canonical_flow_center(int2 v_u, float hexScale, float invUvRep, int wrapPeriod, bool exactPeriodic) {
    if (exactPeriodic) {
        uint wpX = uint(wrapPeriod);
        uint wp2 = wpX * 2u;
        uint wp4 = wpX * 4u;
        int vx = ar_wrap_i(v_u.x, wp2);
        int vy4 = ar_wrap_i(v_u.y, wp4);
        int vy2 = (vy4 >= int(wp2)) ? (vy4 - int(wp2)) : vy4;
        int ix = ar_wrap_i(2 * vx + vy4, wp4);
        return float2(float(ix) / float(wp4), float(vy2) / float(wp2));
    }
    return ar_hex_center_uv(v_u, hexScale) * invUvRep;
}

// Adaptive path-lifted continuous angle cover on contractible hex star U_i (cFlow -> cFlow + dFlow):
// - Keeps t=0 (cFlow) on exact fp32 ar_bilerp_tex matching alphaC at t=1 (zero sampler mismatch as d->0).
// - Uses HW SampleLevel + trig-free angle_diff for interior steps s=1..K-1 with exact chord Lipschitz bound
//   from u_live.p5.zw (K <= 1024) or sub-texel 2x texSpan fallback (K in [16, 1024]) when p5.zw == 0.
// - Gates 8x adaptive pinch sub-stepping on (!hasHint || K >= 1024) so smooth hinted paths add 0 extra taps.
// - Carries aPrev across RG8 (128,128) deadzone (dot < 1e-3) and snaps return onto aEnd's exact 2*pi sheet.
float ar_lift_cell_flow_alpha(
    Texture2D<float4> fTex,
    float2 cFlow,
    float2 dFlow,
    uint fw,
    uint fh,
    float2 maxTurnUV,
    float aEnd,
    float endLenSq
) {
    float aPrev = aEnd;
    float lenSqPrev = endLenSq;
    float aStart = 0.0;
    float startLenSq = 0.0;
    if (ar_sample_flow_alpha_exact(fTex, cFlow, fw, fh, aStart, startLenSq)) {
        aPrev = aStart;
        lenSqPrev = startLenSq;
    }

    bool hasHint = (maxTurnUV.x > 0.0) || (maxTurnUV.y > 0.0);
    int K;
    if (hasHint) {
        float maxDelta = abs(dFlow.x) * maxTurnUV.x + abs(dFlow.y) * maxTurnUV.y;
        K = clamp(int(ceil(maxDelta * 0.63661977237)), 1, 1024);
    } else {
        float texSpan = abs(dFlow.x) * float(fw) + abs(dFlow.y) * float(fh);
        K = clamp(int(ceil(max(16.0, texSpan * 2.0))), 16, 1024);
    }
    bool canRefine = (!hasHint) || (K >= 1024);

    float acc = aPrev;
    float invK = 1.0 / float(K);
    float tPrev = 0.0;
    bool hadGap = false;
    for (int s = 1; s <= K; s++) {
        float tCur = (s == K) ? 1.0 : (float(s) * invK);
        float aCur = aEnd;
        float lenSqCur = endLenSq;
        bool validCur = true;
        if (s < K) {
            validCur = ar_sample_flow_alpha_fast(fTex, cFlow + dFlow * tCur, aCur, lenSqCur);
        }
        if (validCur) {
            float dA = ar_angle_diff(aCur, aPrev);
            if (canRefine && (hadGap || abs(dA) > 0.8 || min(lenSqCur, lenSqPrev) < 0.15)) {
                float subPrev = aPrev;
                float dtSub = (tCur - tPrev) * 0.125;
                for (int j = 1; j < 8; j++) {
                    float aSub = 0.0;
                    float lSub = 0.0;
                    if (ar_sample_flow_alpha_fast(fTex, cFlow + dFlow * (tPrev + dtSub * float(j)), aSub, lSub)) {
                        acc += ar_angle_diff(aSub, subPrev);
                        subPrev = aSub;
                    }
                }
                acc += ar_angle_diff(aCur, subPrev);
            } else {
                acc += dA;
            }
            aPrev = aCur;
            lenSqPrev = lenSqCur;
            tPrev = tCur;
            hadGap = false;
        } else {
            hadGap = true;
        }
    }
    return aEnd + AR_TWO_PI * round((acc - aEnd) * AR_INV_TWO_PI);
}

// Exact covariant OpenGL Y-up tangent-space normal transform under arbitrary local Jacobian J = [col0, col1]
// where col0 = d(uv_src)/d(u_dst), col1 = d(uv_src)/d(v_dst) in (u_right, v_down) image coordinates.
float3 ar_covariant_normal_gl(float2 rawNxy, float nr, float2 col0, float2 col1) {
    float2 nxy = (rawNxy * 2.0 - 1.0) * nr;
    float nz = sqrt(max(1.0 - dot(nxy, nxy), 0.01));
    float2 g_gl = nxy / max(nz, 0.15);
    float2 g_vdown = float2(g_gl.x, -g_gl.y);
    float2 g_out_vdown = float2(dot(col0, g_vdown), dot(col1, g_vdown));
    return normalize(float3(g_out_vdown.x, -g_out_vdown.y, 1.0));
}

float2 ar_hex_center_uv(int2 vUnwrapped, float hexScale) {
    return float2(float(vUnwrapped.x) + 0.5 * float(vUnwrapped.y), float(vUnwrapped.y)) / hexScale;
}

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_antirepeat_blend(uint3 gid : SV_DispatchThreadID) {
    uint outW = uint(max(u_live.p0.x, 1.0));
    uint outH = uint(max(u_live.p0.y, 1.0));
    if (gid.x >= outW || gid.y >= outH) return;

    uint srcW = uint(max(u_live.p0.z, 1.0));
    uint srcH = uint(max(u_live.p0.w, 1.0));
    float hexScale = max(u_live.p1.x, 1e-4);
    uint seed = asuint(u_live.p1.y);
    float2 tileOff = u_live.p1.zw;
    float3 meanAlb = u_live.p2.xyz;
    float contrastAmt = clamp(u_live.p2.w, 0.0, 1.0);
    float meanRgh = clamp(u_live.p3.x, 0.045, 0.98);
    uint rotFlags = uint(max(u_live.p3.y, 0.0)); // 0=none, 1=0/180, 2=0/90/180/270, 3=free continuous angle
    int wrapPeriod = int(round(max(u_live.p3.z, 0.0)));
    float heightSharp = clamp(u_live.p3.w, 0.0, 1.0);
    float uvRepeat = u_live.p4.x >= 9.999e-5 ? u_live.p4.x : 1.0;
    float nr = u_live.p4.y > 0.0 ? clamp(u_live.p4.y, 0.05, 1.0) : 1.0;
    bool linearAlb = u_live.p4.w >= 0.5;

    float2 uv = ((float2(gid.xy) + 0.5) / float2(float(outW), float(outH))) * uvRepeat + tileOff;

    // Exact integer-periodic 2D triangular (skewed hexagonal) lattice:
    // skewed = (p.x - 0.5 * p.y, p.y) wraps seamlessly over X mod W and Y mod 2W when uvRepeat*hexScale == 2W!
    float2 p = uv * hexScale;
    float2 skewed = float2(p.x - 0.5 * p.y, p.y);
    int2 vBase = int2(floor(skewed));
    float2 f = skewed - floor(skewed);

    int2 e1 = (f.x > f.y) ? int2(1, 0) : int2(0, 1);
    int2 v0_u = vBase;
    int2 v1_u = vBase + e1;
    int2 v2_u = vBase + int2(1, 1);

    float w0 = 1.0 - max(f.x, f.y);
    float w1 = abs(f.x - f.y);
    float w2 = min(f.x, f.y);

    int2 v0 = v0_u;
    int2 v1 = v1_u;
    int2 v2 = v2_u;
    if (wrapPeriod > 0) {
        uint wpX = uint(wrapPeriod);
        uint wpY = wpX * 2u;
        v0 = int2(ar_wrap_i(v0.x, wpX), ar_wrap_i(v0.y, wpY));
        v1 = int2(ar_wrap_i(v1.x, wpX), ar_wrap_i(v1.y, wpY));
        v2 = int2(ar_wrap_i(v2.x, wpX), ar_wrap_i(v2.y, wpY));
    }

    float3 h0 = ar_hash3(v0, seed);
    float3 h1 = ar_hash3(v1, seed);
    float3 h2 = ar_hash3(v2, seed);

    bool isFree = (rotFlags == 3u);
    uint r0 = rotFlags == 2u ? (uint(h0.z * 4.0) & 3u) : (rotFlags == 1u ? (h0.z > 0.5 ? 1u : 0u) : 0u);
    uint r1 = rotFlags == 2u ? (uint(h1.z * 4.0) & 3u) : (rotFlags == 1u ? (h1.z > 0.5 ? 1u : 0u) : 0u);
    uint r2 = rotFlags == 2u ? (uint(h2.z * 4.0) & 3u) : (rotFlags == 1u ? (h2.z > 0.5 ? 1u : 0u) : 0u);

    float2 uv0, uv1, uv2;
    float c0 = 1.0, s0a = 0.0, c1 = 1.0, s1a = 0.0, c2 = 1.0, s2a = 0.0;
    if (isFree) {
        float a0f = h0.z * 6.28318530718;
        float a1f = h1.z * 6.28318530718;
        float a2f = h2.z * 6.28318530718;
        c0 = cos(a0f); s0a = sin(a0f);
        c1 = cos(a1f); s1a = sin(a1f);
        c2 = cos(a2f); s2a = sin(a2f);
        float2 f0 = f;
        float2 f1 = f - float2(float(e1.x), float(e1.y));
        float2 f2 = f - float2(1.0, 1.0);
        float2 d0 = float2(f0.x + 0.5 * f0.y, f0.y) / hexScale;
        float2 d1 = float2(f1.x + 0.5 * f1.y, f1.y) / hexScale;
        float2 d2 = float2(f2.x + 0.5 * f2.y, f2.y) / hexScale;
        uv0 = float2(c0 * d0.x + s0a * d0.y, -s0a * d0.x + c0 * d0.y) + h0.xy;
        uv1 = float2(c1 * d1.x + s1a * d1.y, -s1a * d1.x + c1 * d1.y) + h1.xy;
        uv2 = float2(c2 * d2.x + s2a * d2.y, -s2a * d2.x + c2 * d2.y) + h2.xy;
    } else {
        uv0 = ar_rot_uv(uv, r0) + h0.xy;
        uv1 = ar_rot_uv(uv, r1) + h1.xy;
        uv2 = ar_rot_uv(uv, r2) + h2.xy;
    }

    float4 a0 = inTex0.SampleLevel(arWrapSampler, uv0, 0.0);
    float4 a1 = inTex0.SampleLevel(arWrapSampler, uv1, 0.0);
    float4 a2 = inTex0.SampleLevel(arWrapSampler, uv2, 0.0);

    // Keep exact fp32 Load() bilinear on inTex1 (normal+height) to avoid 8-bit fixed-point
    // sub-texel coordinate quantization jitter on finite-difference normal derivatives under SW drivers.
    float4 n0 = ar_bilerp_tex(inTex1, uv0, srcW, srcH);
    float4 n1 = ar_bilerp_tex(inTex1, uv1, srcW, srcH);
    float4 n2 = ar_bilerp_tex(inTex1, uv2, srcW, srcH);

    // Multiplicative height-modulated weights -> aligns seams to crevices/mortar while keeping w_i == 0 exact across diagonals!
    float s0 = w0 * max(1.0 + heightSharp * 1.5 * (n0.a - 0.5), 0.15);
    float s1 = w1 * max(1.0 + heightSharp * 1.5 * (n1.a - 0.5), 0.15);
    float s2 = w2 * max(1.0 + heightSharp * 1.5 * (n2.a - 0.5), 0.15);
    float p0 = s0 * s0 * s0;
    float p1 = s1 * s1 * s1;
    float p2 = s2 * s2 * s2;
    float invSum = 1.0 / max(p0 + p1 + p2, 1e-6);
    float W0 = p0 * invSum;
    float W1 = p1 * invSum;
    float W2 = p2 * invSum;

    // Heitz-Neyret variance-preserving blend (preserves local micro-contrast across transitions!)
    float wNorm = sqrt(max(W0 * W0 + W1 * W1 + W2 * W2, 0.34));
    float invVar = lerp(1.0, min(1.0 / wNorm, 1.55), contrastAmt);

    float3 albOut;
    if (linearAlb) {
        float3 encBlend = W0 * a0.rgb + W1 * a1.rgb + W2 * a2.rgb;
        albOut = clamp(meanAlb + (encBlend - meanAlb) * invVar, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
    } else {
        float3 lin0 = srgb_to_linear(a0.rgb);
        float3 lin1 = srgb_to_linear(a1.rgb);
        float3 lin2 = srgb_to_linear(a2.rgb);
        float3 linBlend = W0 * lin0 + W1 * lin1 + W2 * lin2;
        float3 linOut = clamp(meanAlb + (linBlend - meanAlb) * invVar, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
        albOut = linear_to_srgb(linOut);
    }

    float rghBlend = W0 * a0.a + W1 * a1.a + W2 * a2.a;
    float rghOut = clamp(meanRgh + (rghBlend - meanRgh) * invVar, 0.045, 0.98);

    float3 N0, N1, N2;
    if (isFree) {
        N0 = ar_covariant_normal_gl(n0.xy, nr, float2(c0, -s0a), float2(s0a, c0));
        N1 = ar_covariant_normal_gl(n1.xy, nr, float2(c1, -s1a), float2(s1a, c1));
        N2 = ar_covariant_normal_gl(n2.xy, nr, float2(c2, -s2a), float2(s2a, c2));
    } else {
        float2 nx0 = ar_rot_nxy((n0.xy * 2.0 - 1.0) * nr, r0);
        float2 nx1 = ar_rot_nxy((n1.xy * 2.0 - 1.0) * nr, r1);
        float2 nx2 = ar_rot_nxy((n2.xy * 2.0 - 1.0) * nr, r2);
        N0 = normalize(float3(nx0, sqrt(max(1.0 - dot(nx0, nx0), 0.01))));
        N1 = normalize(float3(nx1, sqrt(max(1.0 - dot(nx1, nx1), 0.01))));
        N2 = normalize(float3(nx2, sqrt(max(1.0 - dot(nx2, nx2), 0.01))));
    }
    float3 Nout = normalize(W0 * N0 + W1 * N1 + W2 * N2);
    float2 nEnc = (nr < 0.9999) ? clamp(Nout.xy / nr, float2(-1.0, -1.0), float2(1.0, 1.0)) : Nout.xy;

    float aoOut = clamp(W0 * n0.b + W1 * n1.b + W2 * n2.b, 0.0, 1.0);
    float hOut  = clamp(W0 * n0.a + W1 * n1.a + W2 * n2.a, 0.0, 1.0);

    outTex0.Store(gid.xy, float4(albOut, rghOut));
    outTex1.Store(gid.xy, float4(0.5 + 0.5 * nEnc.x, 0.5 + 0.5 * nEnc.y, aoOut, hOut));
}

// -----------------------------------------------------------------------------
// Covariant Tangent-Flow Stochastic Hexagonal Anti-Repetition (6-binding lazy kernel)
// Supports rotateMode: none(0), 180/flip180(1), 90(2), free(3), flow(4), flow-flip180(5)
// Rotates strictly around unwrapped hex cell centers (wrapping ONLY cell hash & flowTex lookup)
// and applies exact covariant OpenGL Y-up normal transformation S * J_i^T * S!
// -----------------------------------------------------------------------------
[shader("compute")]
[numthreads(8, 8, 1)]
void cs_antirepeat_flow(uint3 gid : SV_DispatchThreadID) {
    uint outW = uint(max(u_live.p0.x, 1.0));
    uint outH = uint(max(u_live.p0.y, 1.0));
    if (gid.x >= outW || gid.y >= outH) return;

    uint srcW = uint(max(u_live.p0.z, 1.0));
    uint srcH = uint(max(u_live.p0.w, 1.0));
    float hexScale = max(u_live.p1.x, 1e-4);
    uint seed = asuint(u_live.p1.y);
    float2 tileOff = u_live.p1.zw;
    float3 meanAlb = u_live.p2.xyz;
    float contrastAmt = clamp(u_live.p2.w, 0.0, 1.0);
    float meanRgh = clamp(u_live.p3.x, 0.045, 0.98);
    uint rotFlags = uint(max(u_live.p3.y, 0.0)); // 0=none, 1=180/flip180, 2=90, 3=free, 4=flow, 5=flow-flip180
    int wrapPeriod = int(round(max(u_live.p3.z, 0.0)));
    float heightSharp = clamp(u_live.p3.w, 0.0, 1.0);
    float uvRepeat = u_live.p4.x >= 9.999e-5 ? u_live.p4.x : 1.0;
    float nr = u_live.p4.y > 0.0 ? clamp(u_live.p4.y, 0.05, 1.0) : 1.0;
    float flowStrength = u_live.p4.z;
    bool linearAlb = u_live.p4.w >= 0.5;
    uint flowW = uint(max(u_live.p5.x, 1.0));
    uint flowH = uint(max(u_live.p5.y, 1.0));

    float2 uv = ((float2(gid.xy) + 0.5) / float2(float(outW), float(outH))) * uvRepeat + tileOff;

    float2 p = uv * hexScale;
    float2 skewed = float2(p.x - 0.5 * p.y, p.y);
    int2 vBase = int2(floor(skewed));
    float2 f = skewed - floor(skewed);

    int2 e1 = (f.x > f.y) ? int2(1, 0) : int2(0, 1);
    int2 v0_u = vBase;
    int2 v1_u = vBase + e1;
    int2 v2_u = vBase + int2(1, 1);

    float w0 = 1.0 - max(f.x, f.y);
    float w1 = abs(f.x - f.y);
    float w2 = min(f.x, f.y);

    int2 v0 = v0_u;
    int2 v1 = v1_u;
    int2 v2 = v2_u;
    if (wrapPeriod > 0) {
        uint wpX = uint(wrapPeriod);
        uint wpY = wpX * 2u;
        v0 = int2(ar_wrap_i(v0.x, wpX), ar_wrap_i(v0.y, wpY));
        v1 = int2(ar_wrap_i(v1.x, wpX), ar_wrap_i(v1.y, wpY));
        v2 = int2(ar_wrap_i(v2.x, wpX), ar_wrap_i(v2.y, wpY));
    }

    float3 h0 = ar_hash3(v0, seed);
    float3 h1 = ar_hash3(v1, seed);
    float3 h2 = ar_hash3(v2, seed);

    float2 f0 = f;
    float2 f1 = f - float2(float(e1.x), float(e1.y));
    float2 f2 = f - float2(1.0, 1.0);
    float2 d0 = float2(f0.x + 0.5 * f0.y, f0.y) / hexScale;
    float2 d1 = float2(f1.x + 0.5 * f1.y, f1.y) / hexScale;
    float2 d2 = float2(f2.x + 0.5 * f2.y, f2.y) / hexScale;

    bool isDiscrete = (rotFlags <= 2u);
    uint r0 = rotFlags == 2u ? (uint(h0.z * 4.0) & 3u) : (rotFlags == 1u ? (h0.z > 0.5 ? 1u : 0u) : 0u);
    uint r1 = rotFlags == 2u ? (uint(h1.z * 4.0) & 3u) : (rotFlags == 1u ? (h1.z > 0.5 ? 1u : 0u) : 0u);
    uint r2 = rotFlags == 2u ? (uint(h2.z * 4.0) & 3u) : (rotFlags == 1u ? (h2.z > 0.5 ? 1u : 0u) : 0u);

    bool useFlow = (rotFlags == 4u) || (rotFlags == 5u);
    float psi0 = 0.0, psi1 = 0.0, psi2 = 0.0;
    float dpsi_du = 0.0;
    float dpsi_dv = 0.0;
    if (useFlow && abs(flowStrength) > 1e-6) {
        float invUvRep = 1.0 / uvRepeat;
        float2 uvFlow = uv * invUvRep;
        float alphaC = 0.0;
        float alphaCLenSq = 0.0;
        if (ar_sample_flow_alpha_exact(flowTex, uvFlow, flowW, flowH, alphaC, alphaCLenSq)) {
            float epsU = 0.5 / float(outW);
            float epsV = 0.5 / float(outH);
            float aXp = alphaC, aXm = alphaC, aYp = alphaC, aYm = alphaC;
            float tmpA = 0.0, tmpL = 0.0;
            if (ar_sample_flow_alpha_exact(flowTex, uvFlow + float2(epsU, 0.0), flowW, flowH, tmpA, tmpL)) aXp = tmpA;
            if (ar_sample_flow_alpha_exact(flowTex, uvFlow - float2(epsU, 0.0), flowW, flowH, tmpA, tmpL)) aXm = tmpA;
            if (ar_sample_flow_alpha_exact(flowTex, uvFlow + float2(0.0, epsV), flowW, flowH, tmpA, tmpL)) aYp = tmpA;
            if (ar_sample_flow_alpha_exact(flowTex, uvFlow - float2(0.0, epsV), flowW, flowH, tmpA, tmpL)) aYm = tmpA;
            dpsi_du = (ar_angle_diff(aXp, aXm) / (2.0 * epsU * uvRepeat)) * flowStrength;
            dpsi_dv = (ar_angle_diff(aYp, aYm) / (2.0 * epsV * uvRepeat)) * flowStrength;
            if (abs(flowStrength - round(flowStrength)) > 1e-5) {
                bool exactPeriodic = (wrapPeriod > 0)
                    && (abs(hexScale * uvRepeat - 2.0 * float(wrapPeriod)) <= 1e-3 * float(wrapPeriod));
                float2 c0Flow = ar_canonical_flow_center(v0_u, hexScale, invUvRep, wrapPeriod, exactPeriodic);
                float2 c1Flow = ar_canonical_flow_center(v1_u, hexScale, invUvRep, wrapPeriod, exactPeriodic);
                float2 c2Flow = ar_canonical_flow_center(v2_u, hexScale, invUvRep, wrapPeriod, exactPeriodic);
                float2 maxTurnUV = u_live.p5.zw;
                psi0 = (w0 >= 1e-4) ? (ar_lift_cell_flow_alpha(flowTex, c0Flow, d0 * invUvRep, flowW, flowH, maxTurnUV, alphaC, alphaCLenSq) * flowStrength) : (alphaC * flowStrength);
                psi1 = (w1 >= 1e-4) ? (ar_lift_cell_flow_alpha(flowTex, c1Flow, d1 * invUvRep, flowW, flowH, maxTurnUV, alphaC, alphaCLenSq) * flowStrength) : (alphaC * flowStrength);
                psi2 = (w2 >= 1e-4) ? (ar_lift_cell_flow_alpha(flowTex, c2Flow, d2 * invUvRep, flowW, flowH, maxTurnUV, alphaC, alphaCLenSq) * flowStrength) : (alphaC * flowStrength);
            } else {
                float psi = alphaC * flowStrength;
                psi0 = psi;
                psi1 = psi;
                psi2 = psi;
            }
        }
    }

    float2 uv0, uv1, uv2;
    float2 j0c0 = float2(1.0, 0.0), j0c1 = float2(0.0, 1.0);
    float2 j1c0 = float2(1.0, 0.0), j1c1 = float2(0.0, 1.0);
    float2 j2c0 = float2(1.0, 0.0), j2c1 = float2(0.0, 1.0);
    if (isDiscrete) {
        // Align rotFlags <= 2u coordinate convention identically with cs_antirepeat_blend
        uv0 = ar_rot_uv(uv, r0) + h0.xy;
        uv1 = ar_rot_uv(uv, r1) + h1.xy;
        uv2 = ar_rot_uv(uv, r2) + h2.xy;
    } else {
        float phi0 = 0.0, phi1 = 0.0, phi2 = 0.0;
        if (rotFlags == 3u) {
            phi0 = h0.z * 6.28318530718;
            phi1 = h1.z * 6.28318530718;
            phi2 = h2.z * 6.28318530718;
        } else if (rotFlags == 4u) {
            phi0 = psi0;
            phi1 = psi1;
            phi2 = psi2;
        } else if (rotFlags == 5u) {
            phi0 = psi0 + (h0.z > 0.5 ? 3.14159265359 : 0.0);
            phi1 = psi1 + (h1.z > 0.5 ? 3.14159265359 : 0.0);
            phi2 = psi2 + (h2.z > 0.5 ? 3.14159265359 : 0.0);
        }

        float c0 = cos(phi0), s0a = sin(phi0);
        float c1 = cos(phi1), s1a = sin(phi1);
        float c2 = cos(phi2), s2a = sin(phi2);

        float2 uRot0 = float2(c0 * d0.x + s0a * d0.y, -s0a * d0.x + c0 * d0.y);
        float2 uRot1 = float2(c1 * d1.x + s1a * d1.y, -s1a * d1.x + c1 * d1.y);
        float2 uRot2 = float2(c2 * d2.x + s2a * d2.y, -s2a * d2.x + c2 * d2.y);

        uv0 = uRot0 + h0.xy;
        uv1 = uRot1 + h1.xy;
        uv2 = uRot2 + h2.xy;

        // Exact analytical Jacobian J_i = d(R(phi_i(uv)) * (uv - c_i)) / d(uv)
        // Note R'(phi) * d = (uRot.y, -uRot.x)
        float2 dRot0 = float2(uRot0.y, -uRot0.x);
        float2 dRot1 = float2(uRot1.y, -uRot1.x);
        float2 dRot2 = float2(uRot2.y, -uRot2.x);

        j0c0 = float2(c0, -s0a) + dRot0 * dpsi_du;
        j0c1 = float2(s0a, c0)  + dRot0 * dpsi_dv;
        j1c0 = float2(c1, -s1a) + dRot1 * dpsi_du;
        j1c1 = float2(s1a, c1)  + dRot1 * dpsi_dv;
        j2c0 = float2(c2, -s2a) + dRot2 * dpsi_du;
        j2c1 = float2(s2a, c2)  + dRot2 * dpsi_dv;
    }

    float4 a0 = inTex0.SampleLevel(arWrapSampler, uv0, 0.0);
    float4 a1 = inTex0.SampleLevel(arWrapSampler, uv1, 0.0);
    float4 a2 = inTex0.SampleLevel(arWrapSampler, uv2, 0.0);

    // Keep exact fp32 Load() bilinear on inTex1 (normal+height) to avoid 8-bit fixed-point
    // sub-texel coordinate quantization jitter on finite-difference normal derivatives under SW drivers.
    float4 n0 = ar_bilerp_tex(inTex1, uv0, srcW, srcH);
    float4 n1 = ar_bilerp_tex(inTex1, uv1, srcW, srcH);
    float4 n2 = ar_bilerp_tex(inTex1, uv2, srcW, srcH);

    float s0 = w0 * max(1.0 + heightSharp * 1.5 * (n0.a - 0.5), 0.15);
    float s1 = w1 * max(1.0 + heightSharp * 1.5 * (n1.a - 0.5), 0.15);
    float s2 = w2 * max(1.0 + heightSharp * 1.5 * (n2.a - 0.5), 0.15);
    float p0 = s0 * s0 * s0;
    float p1 = s1 * s1 * s1;
    float p2 = s2 * s2 * s2;
    float invSum = 1.0 / max(p0 + p1 + p2, 1e-6);
    float W0 = p0 * invSum;
    float W1 = p1 * invSum;
    float W2 = p2 * invSum;

    float wNorm = sqrt(max(W0 * W0 + W1 * W1 + W2 * W2, 0.34));
    float invVar = lerp(1.0, min(1.0 / wNorm, 1.55), contrastAmt);

    float3 albOut;
    if (linearAlb) {
        float3 encBlend = W0 * a0.rgb + W1 * a1.rgb + W2 * a2.rgb;
        albOut = clamp(meanAlb + (encBlend - meanAlb) * invVar, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
    } else {
        float3 lin0 = srgb_to_linear(a0.rgb);
        float3 lin1 = srgb_to_linear(a1.rgb);
        float3 lin2 = srgb_to_linear(a2.rgb);
        float3 linBlend = W0 * lin0 + W1 * lin1 + W2 * lin2;
        float3 linOut = clamp(meanAlb + (linBlend - meanAlb) * invVar, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
        albOut = linear_to_srgb(linOut);
    }

    float rghBlend = W0 * a0.a + W1 * a1.a + W2 * a2.a;
    float rghOut = clamp(meanRgh + (rghBlend - meanRgh) * invVar, 0.045, 0.98);

    float3 N0, N1, N2;
    if (isDiscrete) {
        float2 nx0 = ar_rot_nxy((n0.xy * 2.0 - 1.0) * nr, r0);
        float2 nx1 = ar_rot_nxy((n1.xy * 2.0 - 1.0) * nr, r1);
        float2 nx2 = ar_rot_nxy((n2.xy * 2.0 - 1.0) * nr, r2);
        N0 = normalize(float3(nx0, sqrt(max(1.0 - dot(nx0, nx0), 0.01))));
        N1 = normalize(float3(nx1, sqrt(max(1.0 - dot(nx1, nx1), 0.01))));
        N2 = normalize(float3(nx2, sqrt(max(1.0 - dot(nx2, nx2), 0.01))));
    } else {
        N0 = ar_covariant_normal_gl(n0.xy, nr, j0c0, j0c1);
        N1 = ar_covariant_normal_gl(n1.xy, nr, j1c0, j1c1);
        N2 = ar_covariant_normal_gl(n2.xy, nr, j2c0, j2c1);
    }
    float3 Nout = normalize(W0 * N0 + W1 * N1 + W2 * N2);
    float2 nEnc = (nr < 0.9999) ? clamp(Nout.xy / nr, float2(-1.0, -1.0), float2(1.0, 1.0)) : Nout.xy;

    float aoOut = clamp(W0 * n0.b + W1 * n1.b + W2 * n2.b, 0.0, 1.0);
    float hOut  = clamp(W0 * n0.a + W1 * n1.a + W2 * n2.a, 0.0, 1.0);

    outTex0.Store(gid.xy, float4(albOut, rghOut));
    outTex1.Store(gid.xy, float4(0.5 + 0.5 * nEnc.x, 0.5 + 0.5 * nEnc.y, aoOut, hOut));
}
