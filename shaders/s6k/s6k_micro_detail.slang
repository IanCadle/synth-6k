// Synth-6K v6.6.0 Procedural Micro-Detail Compute & Fragment Test Entry Points (shaders/s6k/s6k_micro_detail.slang)
// Thin harness exposing BOTH [shader("compute")] cs_micro_detail_test and [shader("fragment")] fs_micro_detail_test
// over s6k_micro_detail_lib.slang for portable multi-target verification (WGSL, SPIR-V, GLSL 450, HLSL cs_6_0/ps_6_0)
// and deterministic WGSL library extraction into src/s6k-micro-detail-wgsl.js.

#include "s6k_micro_detail_lib.slang"

struct MicroDetailTestCase {
    float4 ab;          // (a.x, a.y, b.x, b.y)
    float4 params0;     // (mode, strength, normalScale, roughScale)
    float4 params1;     // (albedoScale, anisoRatio, anisoAngleRad, fadeStartMag)
    float4 c0;          // edge-mask center sample
    float4 cE;          // east sample
    float4 cW;          // west sample
    float4 cS;          // south sample
    float4 cN;          // north sample
    float4 baseNrmRgh;  // (baseNrmTS.xyz, baseRough)
    float4 masks;       // (surfaceMask, edgeOverride (<0 uses s6k_md_edge_mask), normalYSign, outMode)
    int4   cTexPad;     // (cTex.x, cTex.y, 0, 0)
    float4 fTexPad;     // (fTex.x, fTex.y, 0, 0)
    uint4  sizeSeed;    // (bakedW, bakedH, isClamp, seed)
};

struct MicroDetailTestResult {
    float4 fp;          // (M, rhoJ, rhoAJ, gate)
    float4 nrmRgh;      // (outNrmTS.xyz, outRough)
    float4 aux;         // (edgeMask, effEdgeMask, 0, 0)
};

struct MicroDetailBatchMeta {
    uint4 countPad;     // (count, 0, 0, 0)
};

[[vk::binding(0, 0)]] ConstantBuffer<MicroDetailBatchMeta> u_mdMeta;
[[vk::binding(1, 0)]] StructuredBuffer<MicroDetailTestCase> inCases;
[[vk::binding(2, 0)]] RWStructuredBuffer<MicroDetailTestResult> outResults;
[[vk::binding(3, 0)]] ConstantBuffer<MicroDetailTestCase> u_fsCase;

[shader("compute")]
[numthreads(64, 1, 1)]
void cs_micro_detail_test(uint3 gid : SV_DispatchThreadID) {
    uint idx = gid.x;
    if (idx >= u_mdMeta.countPad.x) return;

    MicroDetailTestCase tc = inCases[idx];
    float4 fp = s6k_md_footprint(tc.ab.xy, tc.ab.zw, tc.params0, tc.params1);
    float em = s6k_md_edge_mask(tc.c0, tc.cE, tc.cW, tc.cS, tc.cN);
    float effEm = (tc.masks.y >= 0.0f) ? tc.masks.y : em;
    float4 outNR = s6k_md_apply(
        tc.cTexPad.xy,
        tc.fTexPad.xy,
        tc.sizeSeed.xy,
        tc.sizeSeed.z,
        tc.sizeSeed.w,
        fp,
        tc.baseNrmRgh.xyz,
        tc.baseNrmRgh.w,
        tc.masks.x,
        effEm,
        tc.masks.z,
        tc.params0,
        tc.params1
    );

    MicroDetailTestResult res;
    res.fp = fp;
    res.nrmRgh = outNR;
    res.aux = float4(em, effEm, 0.0f, 0.0f);
    outResults[idx] = res;
}

[shader("fragment")]
float4 fs_micro_detail_test(float4 svPos : SV_Position) : SV_Target0 {
    MicroDetailTestCase tc = u_fsCase;
    float4 fp = s6k_md_footprint(tc.ab.xy, tc.ab.zw, tc.params0, tc.params1);
    float em = s6k_md_edge_mask(tc.c0, tc.cE, tc.cW, tc.cS, tc.cN);
    float outMode = tc.masks.w;
    if (outMode > 1.5f) {
        return float4(em, svPos.x * 0.0f, 0.0f, 1.0f);
    }
    if (outMode > 0.5f) {
        return fp;
    }
    float effEm = (tc.masks.y >= 0.0f) ? tc.masks.y : em;
    return s6k_md_apply(
        tc.cTexPad.xy,
        tc.fTexPad.xy,
        tc.sizeSeed.xy,
        tc.sizeSeed.z,
        tc.sizeSeed.w,
        fp,
        tc.baseNrmRgh.xyz,
        tc.baseNrmRgh.w,
        tc.masks.x,
        effEm,
        tc.masks.z,
        tc.params0,
        tc.params1
    );
}
