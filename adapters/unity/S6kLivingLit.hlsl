// Synth-6K v2 Live Physical PBR Library for Unity URP / HDRP (adapters/unity/S6kLivingLit.hlsl)
#ifndef S6K_LIVING_LIT_INCLUDED
#define S6K_LIVING_LIT_INCLUDED

struct S6kSurface
{
    float3 albedo;
    float  roughness;
    float3 normalTS;
    float  ao;
    float  height;
};

float3 S6kKmCoating(float3 rhoSub, float3 Kc, float3 Sc, float d)
{
    if (d <= 1e-5) return rhoSub;
    float3 S = max(Sc, float3(1e-4, 1e-4, 1e-4));
    float3 a = 1.0 + max(Kc, 0.0) / S;
    float3 b = sqrt(max(a * a - 1.0, 1e-6));
    float3 bd = min(b * S * d, 20.0);
    float3 e = exp(-2.0 * bd);
    float3 num = (1.0 - e) * (1.0 - a * rhoSub) + b * rhoSub * (1.0 + e);
    float3 den = (a - rhoSub) * (1.0 - e) + b * (1.0 + e);
    return saturate(num / max(den, 1e-4));
}

float3 S6kLeknerDorfWet(float3 rhoDry, float W)
{
    if (W <= 1e-5) return rhoDry;
    const float rInt = 0.58;
    float3 rhoSat = ((1.0 - 0.020059) * (1.0 - rInt) * rhoDry) / max(1.0 - rInt * rhoDry, 0.05);
    return saturate(lerp(rhoDry, rhoSat, W));
}

S6kSurface UnpackS6kTexels(float4 t0, float4 t1)
{
    S6kSurface s;
    s.albedo = t0.rgb; // sRGB BC7 texture already sampled into linear by hardware
    s.roughness = clamp(t0.a, 0.045, 0.98);
    float2 nxy = t1.rg * 2.0 - 1.0;
    s.normalTS = normalize(float3(nxy, sqrt(max(1.0 - dot(nxy, nxy), 0.0025))));
    s.ao = saturate(t1.b);
    s.height = saturate(t1.a);
    return s;
}

// _S6kLiveParams = (wetness, patina_moss, edge_wear, rough_bias)
S6kSurface ApplyS6kLivingMaterial(S6kSurface m, float4 liveParams, float worldUpDot, float3 mossKc, float3 mossSc, float mossDepth)
{
    S6kSurface o = m;

    if (liveParams.z > 1e-4)
    {
        float wMask = liveParams.z * smoothstep(0.55, 0.90, o.height) * smoothstep(0.60, 0.92, o.ao);
        o.albedo = saturate(o.albedo * (1.0 + 0.25 * wMask));
        o.roughness = clamp(o.roughness - 0.24 * wMask, 0.045, 0.98);
    }
    if (liveParams.y > 1e-4)
    {
        float crevice = smoothstep(0.56, 0.16, o.height) * 0.65 + smoothstep(0.86, 0.30, o.ao) * 0.85;
        float concav = smoothstep(0.22, 0.85, crevice * (0.50 + 0.50 * saturate(worldUpDot)));
        float dCoat = liveParams.y * mossDepth * concav;
        o.albedo = S6kKmCoating(o.albedo, mossKc, mossSc, dCoat);
        o.roughness = clamp(lerp(o.roughness, 0.88, saturate(dCoat * 0.75) * 0.85), 0.045, 0.98);
    }
    if (liveParams.x > 1e-4)
    {
        float wPore = saturate(liveParams.x * (1.35 - 0.50 * o.height));
        o.albedo = lerp(o.albedo, S6kLeknerDorfWet(o.albedo, wPore), smoothstep(0.0, 0.35, wPore));
        float puddle = smoothstep(o.height - 0.04, o.height + 0.04, 0.85 * liveParams.x * liveParams.x);
        float flatAmt = max(smoothstep(0.18, 0.92, wPore) * 0.55, puddle);
        o.roughness = clamp(lerp(o.roughness, 0.028, flatAmt), 0.025, 0.98);
        float2 nf = lerp(o.normalTS.xy, 0.0, flatAmt);
        o.normalTS = normalize(float3(nf, sqrt(max(1.0 - dot(nf, nf), 0.0025))));
        o.ao = lerp(o.ao, 1.0 - (1.0 - o.ao) * 0.65, flatAmt);
    }
    o.roughness = clamp(o.roughness + liveParams.w, 0.025, 0.98);
    return o;
}

#endif
