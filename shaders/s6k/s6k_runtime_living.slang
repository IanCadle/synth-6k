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
        float crevice = smoothstep(0.56, 0.16, o.height) * 0.65 + smoothstep(0.86, 0.30, o.ao) * 0.85;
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

// Compute shader entry point for live preview & runtime validation of living-material math
[[vk::binding(0, 0)]] ConstantBuffer<S6kLiveParams> u_live;
[[vk::binding(1, 0)]] Texture2D<float4> inTex0;
[[vk::binding(2, 0)]] Texture2D<float4> inTex1;
[[vk::binding(3, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> outTex0;
[[vk::binding(4, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> outTex1;

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_apply_living_preview(uint3 gid : SV_DispatchThreadID) {
    uint w, h;
    inTex0.GetDimensions(w, h);
    if (gid.x >= w || gid.y >= h) return;
    float4 t0 = inTex0.Load(int3(gid.xy, 0));
    float4 t1 = inTex1.Load(int3(gid.xy, 0));
    S6kSample s = unpack_s6k_texels(t0, t1);
    S6kSample m = apply_s6k_living_material(s, u_live, 0.85);
    outTex0.Store(gid.xy, float4(linear_to_srgb(m.albedo), m.roughness));
    outTex1.Store(gid.xy, float4(0.5 + 0.5 * m.normalTS.x, 0.5 + 0.5 * m.normalTS.y, m.ao, m.height));
}
