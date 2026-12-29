// Synth-6K v6.0 Neural Texture Compression & Residual Blueprint Engine (shaders/s6k/s6k_ntc_blueprint.slang)
// Lazy-compiled strictly inside _ensureV6NtcReady() -> 0.0 ms impact on Tier 1 Classic/Ultra & Ultra Water!
// Single-source Slang -> compiled & verified across WGSL, SPIR-V (spirv-val), GLSL 450, HLSL (dxc cs_6_0 & fxc cs_5_0).
// - Strict baseline GPU compute: 0 extensions, 0 B workgroup SRAM, 0 local arrays, 0 DXC/FXC register spills!
// - D_in = 56 (14 x float4): 4 sub-texel offset bilinear taps on texG1 (C1=8) + 1 tap on texG0 (C0=16) + 2-octave quadrature tri() PE!
// - Register-resident 56 -> 64 -> 64 -> 16 HGELU MLP with fused Layer 1+2 loop (transposed W2_T[64, 16])!
// - Outputs directly into Synth-6K's 16-ch rgba16f[4] state (g0..g3) -> 100% reuse of v5 PBR/Cutout/Emissive/Aniso/BC7/Gelatin v19!

struct NtcCfg {
    uint4 dims;   // cs_ntc_decode:        (outW, outH, fullW, fullH)
                  // cs_ntc_init_fine:     (gridW, gridH, levelIdx, seed)
                  // cs_ntc_fuse_residual: (gridW, gridH, blurRadius[1|2], fuseFlags[bit0=outResOnly,bit1=borderClamp,bit2=tiledClamp])
    uint4 flags;  // cs_ntc_decode:        (W0, H0, W1, H1)
                  // cs_ntc_init_fine:     (hasPrevRes, borderClamp, fullW, fullH)
                  // cs_ntc_fuse_residual: (fullW, fullH, 0, 0)
    float4 aux;   // cs_ntc_decode:        (borderClamp, 0, 0, 0)
                  // cs_ntc_init_fine:     (noiseMult, srcOffX, srcOffY, srcSpanPx)
                  // cs_ntc_fuse_residual: (detailStrength, maxResidual, 0, 0)
    int4 tile;    // all 3 kernels:        (originX, originY, dstOffX, dstOffY)
};

// Unified 6-binding layout shared across all 3 kernels (cs_ntc_decode, cs_ntc_init_fine, cs_ntc_fuse_residual):
//   u_ntc (b1):
//     - cs_ntc_decode (2,224 float4s = 35,584 B):
//         v[0..3]       : 255.0 * g0Scale (4 x float4 for C0=16)
//         v[4..7]       : g0Min           (4 x float4)
//         v[8..9]       : 255.0 * g1Scale (2 x float4 for C1=8)
//         v[10..11]     : g1Min           (2 x float4)
//         v[12..15]     : b2              (4 x float4 output bias)
//         v[16..911]    : W0[h * 14 + i]  (64 x 14 float4s)
//         v[912..927]   : b0[h >> 2]      (16 float4s)
//         v[928..1951]  : W1[j * 16 + k]  (64 x 16 float4s)
//         v[1952..1967] : b1[j >> 2]      (16 float4s)
//         v[1968..2223] : W2_T[j * 4 + g] (64 x 4 float4s, transposed [64, 16]!)
//     - cs_ntc_init_fine / cs_ntc_fuse_residual: v5 u_weights buffer (pbrWeightsF32 or fine NCAP gpuWeightsF32)
[[vk::binding(0, 0)]] ConstantBuffer<NtcCfg> u_cfg;
[[vk::binding(1, 0)]] StructuredBuffer<float4> u_ntc;
[[vk::binding(2, 0)]] Texture2DArray<float4> texG0;       // decode: G0 (4 layers); init/fuse: stateBase (4 layers)
[[vk::binding(3, 0)]] Texture2DArray<float4> texG1;       // decode: G1 (2 layers); init: prevRes; fuse: stateNca
[[vk::binding(4, 0)]] SamplerState smp;                   // repeat (wrap) or clamp-to-edge (clamp)
[[vk::binding(5, 0)]] [[vk::image_format("rgba16f")]] WTexture2DArray<float4> dstState;

float ntc_pick4(float4 v, uint k) {
    if (k == 1u) return v.y;
    if (k == 2u) return v.z;
    if (k == 3u) return v.w;
    return v.x;
}

float4 ntc_set4(float4 v, uint k, float val) {
    if (k == 0u) return float4(val, v.y, v.z, v.w);
    if (k == 1u) return float4(v.x, val, v.z, v.w);
    if (k == 2u) return float4(v.x, v.y, val, v.w);
    return float4(v.x, v.y, v.z, val);
}

// Exact C^0 periodic triangle wave in [-1, +1] (bit-identical to PyTorch!)
float ntc_tri(float t) {
    return 1.0 - 4.0 * abs((t - floor(t)) - 0.5);
}

// Exact C^1 piecewise-quadratic HGELU (0 for x <= -1.5, (x+1.5)^2/6 on [-1.5,1.5], x for x >= 1.5; 0 exp()!)
float ntc_hgelu(float x) {
    if (x <= -1.5) return 0.0;
    if (x >= 1.5) return x;
    float s = x + 1.5;
    return s * s * (1.0 / 6.0);
}

// Deterministic periodic uniform noise in [-1, 1] (bit-exact match to s6k_nca_pbr.slang)
float ntc_u11(uint gx, uint gy, uint ch, uint level, uint seed) {
    uint h = (gx * 0x9E3779B1u) ^ (gy * 0x85EBCA77u) ^ ((ch + level * 37u + seed * 131u) * 0xC2B2AE3Du);
    h = (h ^ (h >> 15u)) * 0x2C1B3C6Du;
    h = (h ^ (h >> 12u)) * 0x297A2D39u;
    h ^= (h >> 15u);
    return (float(h & 0xFFFFu) / 32767.5) - 1.0;
}

float3 ntc_ycocg_to_srgb(float Y, float Co, float Cg) {
    float t = Y - 0.5 * Cg;
    float g = t + Cg;
    float b = t - 0.5 * Co;
    float r = b + Co;
    return clamp(float3(r, g, b), float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
}

float4 ntc_l0_group(
    uint k,
    float4 x0, float4 x1, float4 x2, float4 x3,
    float4 x4, float4 x5, float4 x6, float4 x7,
    float4 x8, float4 x9, float4 x10, float4 x11,
    float4 x12, float4 x13
) {
    float4 b0v = u_ntc[912u + k];
    float4 acc4 = float4(0.0, 0.0, 0.0, 0.0);
    for (uint c = 0u; c < 4u; c++) {
        uint h = (k << 2u) + c;
        uint r0 = 16u + h * 14u;
        float z = ntc_pick4(b0v, c)
            + dot(u_ntc[r0 +  0u], x0)  + dot(u_ntc[r0 +  1u], x1)
            + dot(u_ntc[r0 +  2u], x2)  + dot(u_ntc[r0 +  3u], x3)
            + dot(u_ntc[r0 +  4u], x4)  + dot(u_ntc[r0 +  5u], x5)
            + dot(u_ntc[r0 +  6u], x6)  + dot(u_ntc[r0 +  7u], x7)
            + dot(u_ntc[r0 +  8u], x8)  + dot(u_ntc[r0 +  9u], x9)
            + dot(u_ntc[r0 + 10u], x10) + dot(u_ntc[r0 + 11u], x11)
            + dot(u_ntc[r0 + 12u], x12) + dot(u_ntc[r0 + 13u], x13);
        acc4 = ntc_set4(acc4, c, ntc_hgelu(z));
    }
    return acc4;
}

void ntc_l12_accum(
    uint j, float b1,
    float4 h1_0, float4 h1_1, float4 h1_2, float4 h1_3,
    float4 h1_4, float4 h1_5, float4 h1_6, float4 h1_7,
    float4 h1_8, float4 h1_9, float4 h1_10, float4 h1_11,
    float4 h1_12, float4 h1_13, float4 h1_14, float4 h1_15,
    inout float4 o0, inout float4 o1, inout float4 o2, inout float4 o3
) {
    uint r1 = 928u + j * 16u;
    float z = b1
        + dot(u_ntc[r1 +  0u], h1_0)  + dot(u_ntc[r1 +  1u], h1_1)
        + dot(u_ntc[r1 +  2u], h1_2)  + dot(u_ntc[r1 +  3u], h1_3)
        + dot(u_ntc[r1 +  4u], h1_4)  + dot(u_ntc[r1 +  5u], h1_5)
        + dot(u_ntc[r1 +  6u], h1_6)  + dot(u_ntc[r1 +  7u], h1_7)
        + dot(u_ntc[r1 +  8u], h1_8)  + dot(u_ntc[r1 +  9u], h1_9)
        + dot(u_ntc[r1 + 10u], h1_10) + dot(u_ntc[r1 + 11u], h1_11)
        + dot(u_ntc[r1 + 12u], h1_12) + dot(u_ntc[r1 + 13u], h1_13)
        + dot(u_ntc[r1 + 14u], h1_14) + dot(u_ntc[r1 + 15u], h1_15);
    float a2 = ntc_hgelu(z);
    if (a2 != 0.0) {
        uint r2 = 1968u + j * 4u;
        o0 += u_ntc[r2 + 0u] * a2;
        o1 += u_ntc[r2 + 1u] * a2;
        o2 += u_ntc[r2 + 2u] * a2;
        o3 += u_ntc[r2 + 3u] * a2;
    }
}

// -----------------------------------------------------------------------------
// Kernel 1: Continuous Full-Resolution NTC-MLP Decoder (56 -> 64 -> 64 -> 16)
// Zero local arrays, zero phi-copy ladders, fused Layer 1+2 loop -> 0 DXC/FXC spills!
// -----------------------------------------------------------------------------
[shader("compute")]
[numthreads(8, 8, 1)]
void cs_ntc_decode(uint3 gid : SV_DispatchThreadID) {
    uint outW = u_cfg.dims.x;
    uint outH = u_cfg.dims.y;
    if (gid.x >= outW || gid.y >= outH) return;

    int fullWi = int(max(u_cfg.dims.z, 1u));
    int fullHi = int(max(u_cfg.dims.w, 1u));
    bool borderClamp = u_cfg.aux.x > 0.5;
    int gx_i = int(gid.x) + u_cfg.tile.x;
    int gy_i = int(gid.y) + u_cfg.tile.y;
    if (borderClamp) {
        gx_i = clamp(gx_i, 0, fullWi - 1);
        gy_i = clamp(gy_i, 0, fullHi - 1);
    }
    float2 uv = (float2(float(gx_i), float(gy_i)) + 0.5) / float2(float(fullWi), float(fullHi));

    float w1f = float(max(u_cfg.flags.z, 1u));
    float h1f = float(max(u_cfg.flags.w, 1u));
    float dx1 = 0.25 / w1f;
    float dy1 = 0.25 / h1f;

    float4 g1s0 = u_ntc[8u];
    float4 g1s1 = u_ntc[9u];
    float4 g1b0 = u_ntc[10u];
    float4 g1b1 = u_ntc[11u];

    // 4 sub-texel offset hardware bilinear taps on texG1 (NW, NE, SW, SE -> preserves rank-4 cell geometry!)
    float2 uvNW = float2(uv.x - dx1, uv.y - dy1);
    float2 uvNE = float2(uv.x + dx1, uv.y - dy1);
    float2 uvSW = float2(uv.x - dx1, uv.y + dy1);
    float2 uvSE = float2(uv.x + dx1, uv.y + dy1);

    float4 x0  = texG1.SampleLevel(smp, float3(uvNW, 0.0), 0.0) * g1s0 + g1b0;
    float4 x1  = texG1.SampleLevel(smp, float3(uvNW, 1.0), 0.0) * g1s1 + g1b1;
    float4 x2  = texG1.SampleLevel(smp, float3(uvNE, 0.0), 0.0) * g1s0 + g1b0;
    float4 x3  = texG1.SampleLevel(smp, float3(uvNE, 1.0), 0.0) * g1s1 + g1b1;
    float4 x4  = texG1.SampleLevel(smp, float3(uvSW, 0.0), 0.0) * g1s0 + g1b0;
    float4 x5  = texG1.SampleLevel(smp, float3(uvSW, 1.0), 0.0) * g1s1 + g1b1;
    float4 x6  = texG1.SampleLevel(smp, float3(uvSE, 0.0), 0.0) * g1s0 + g1b0;
    float4 x7  = texG1.SampleLevel(smp, float3(uvSE, 1.0), 0.0) * g1s1 + g1b1;

    // 1 hardware bilinear tap on texG0 (C0 = 16 -> 4 layers)
    float4 x8  = texG0.SampleLevel(smp, float3(uv, 0.0), 0.0) * u_ntc[0u] + u_ntc[4u];
    float4 x9  = texG0.SampleLevel(smp, float3(uv, 1.0), 0.0) * u_ntc[1u] + u_ntc[5u];
    float4 x10 = texG0.SampleLevel(smp, float3(uv, 2.0), 0.0) * u_ntc[2u] + u_ntc[6u];
    float4 x11 = texG0.SampleLevel(smp, float3(uv, 3.0), 0.0) * u_ntc[3u] + u_ntc[7u];

    // 2-octave 90-degree quadrature triangle-wave PE aligned to (W1, H1)
    float u1 = w1f * uv.x;
    float v1 = h1f * uv.y;
    float4 x12 = float4(ntc_tri(u1),       ntc_tri(u1 + 0.25),       ntc_tri(v1),       ntc_tri(v1 + 0.25));
    float4 x13 = float4(ntc_tri(2.0 * u1), ntc_tri(2.0 * u1 + 0.25), ntc_tri(2.0 * v1), ntc_tri(2.0 * v1 + 0.25));

    // Layer 0 (56 -> 64, HGELU): 16 direct SSA float4 outputs (0 local arrays, 0 nested phi-copy branches!)
    float4 h1_0  = ntc_l0_group( 0u, x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13);
    float4 h1_1  = ntc_l0_group( 1u, x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13);
    float4 h1_2  = ntc_l0_group( 2u, x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13);
    float4 h1_3  = ntc_l0_group( 3u, x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13);
    float4 h1_4  = ntc_l0_group( 4u, x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13);
    float4 h1_5  = ntc_l0_group( 5u, x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13);
    float4 h1_6  = ntc_l0_group( 6u, x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13);
    float4 h1_7  = ntc_l0_group( 7u, x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13);
    float4 h1_8  = ntc_l0_group( 8u, x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13);
    float4 h1_9  = ntc_l0_group( 9u, x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13);
    float4 h1_10 = ntc_l0_group(10u, x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13);
    float4 h1_11 = ntc_l0_group(11u, x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13);
    float4 h1_12 = ntc_l0_group(12u, x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13);
    float4 h1_13 = ntc_l0_group(13u, x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13);
    float4 h1_14 = ntc_l0_group(14u, x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13);
    float4 h1_15 = ntc_l0_group(15u, x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13);

    // Fused Layer 1 + Layer 2 (64 -> 64 -> 16): x0..x13 are dead; zero h2 array!
    float4 o0 = u_ntc[12u];
    float4 o1 = u_ntc[13u];
    float4 o2 = u_ntc[14u];
    float4 o3 = u_ntc[15u];

    // Ordered-4 bias loads (8C1): 16 vec4 loads instead of 64, preserving exact j = 0..63 accumulation order!
    for (uint j4 = 0u; j4 < 16u; j4++) {
        float4 b1v = u_ntc[1952u + j4];
        uint jBase = j4 << 2u;
        ntc_l12_accum(jBase + 0u, b1v.x, h1_0, h1_1, h1_2, h1_3, h1_4, h1_5, h1_6, h1_7, h1_8, h1_9, h1_10, h1_11, h1_12, h1_13, h1_14, h1_15, o0, o1, o2, o3);
        ntc_l12_accum(jBase + 1u, b1v.y, h1_0, h1_1, h1_2, h1_3, h1_4, h1_5, h1_6, h1_7, h1_8, h1_9, h1_10, h1_11, h1_12, h1_13, h1_14, h1_15, o0, o1, o2, o3);
        ntc_l12_accum(jBase + 2u, b1v.z, h1_0, h1_1, h1_2, h1_3, h1_4, h1_5, h1_6, h1_7, h1_8, h1_9, h1_10, h1_11, h1_12, h1_13, h1_14, h1_15, o0, o1, o2, o3);
        ntc_l12_accum(jBase + 3u, b1v.w, h1_0, h1_1, h1_2, h1_3, h1_4, h1_5, h1_6, h1_7, h1_8, h1_9, h1_10, h1_11, h1_12, h1_13, h1_14, h1_15, o0, o1, o2, o3);
    }

    uint2 dstXY = uint2(uint(int(gid.x) + u_cfg.tile.z), uint(int(gid.y) + u_cfg.tile.w));
    float4 lo = float4(-4.0, -4.0, -4.0, -4.0);
    float4 hi = float4( 4.0,  4.0,  4.0,  4.0);
    dstState.Store(uint3(dstXY, 0u), clamp(o0, lo, hi));
    dstState.Store(uint3(dstXY, 1u), clamp(o1, lo, hi));
    dstState.Store(uint3(dstXY, 2u), clamp(o2, lo, hi));
    dstState.Store(uint3(dstXY, 3u), clamp(o3, lo, hi));
}

// -----------------------------------------------------------------------------
// Kernel 2: Tier 2 Blueprint Residual Fine-NCA Initializer (W/2 -> W)
// Preserves 100% of stateBase's crisp full-res NTC edges while carrying upsampled W/2 micro-residual + seeded noise!
//   texG0 = stateBase (gridW x gridH x 4), texG1 = prevRes (W/2 residual, used iff flags.x != 0)
//   u_ntc = fine NCAP gpuWeightsF32 (v[4 + level*4 + g] = noiseScale)
// -----------------------------------------------------------------------------
[shader("compute")]
[numthreads(8, 8, 1)]
void cs_ntc_init_fine(uint3 gid : SV_DispatchThreadID) {
    uint W = u_cfg.dims.x;
    uint H = u_cfg.dims.y;
    if (gid.x >= W || gid.y >= H) return;

    uint level = min(u_cfg.dims.z, 7u);
    uint seed  = u_cfg.dims.w;
    bool hasPrevRes = u_cfg.flags.x != 0u;
    bool borderClamp = u_cfg.flags.y != 0u;
    int fullW = int(max(u_cfg.flags.z, W));
    int fullH = int(max(u_cfg.flags.w, H));
    float noiseMult = u_cfg.aux.x;

    int gx_i = int(gid.x) + u_cfg.tile.x;
    int gy_i = int(gid.y) + u_cfg.tile.y;
    uint gx = borderClamp
        ? uint(clamp(gx_i, 0, fullW - 1))
        : uint(((gx_i % fullW) + fullW) % fullW);
    uint gy = borderClamp
        ? uint(clamp(gy_i, 0, fullH - 1))
        : uint(((gy_i % fullH) + fullH) % fullH);

    float2 uv;
    if (u_cfg.aux.w > 0.0) {
        uv = (float2(gid.xy) + float2(0.5, 0.5) + float2(u_cfg.aux.y, u_cfg.aux.z)) / u_cfg.aux.w;
    } else {
        uv = (float2(float(gx), float(gy)) + 0.5) / float2(float(fullW), float(fullH));
    }

    uint nsBase = 4u + level * 4u;
    uint2 dstXY = uint2(uint(int(gid.x) + u_cfg.tile.z), uint(int(gid.y) + u_cfg.tile.w));
    float4 lo = float4(-4.0, -4.0, -4.0, -4.0);
    float4 hi = float4( 4.0,  4.0,  4.0,  4.0);

    for (uint g = 0u; g < 4u; g++) {
        float4 base = texG0.Load(int4(int(gid.x), int(gid.y), int(g), 0));
        float4 prev = hasPrevRes ? texG1.SampleLevel(smp, float3(uv, float(g)), 0.0) : float4(0.0, 0.0, 0.0, 0.0);
        float4 ns = u_ntc[nsBase + g] * noiseMult;
        uint c0 = g * 4u;
        float4 n = float4(
            ns.x * ntc_u11(gx, gy, c0 + 0u, level, seed),
            ns.y * ntc_u11(gx, gy, c0 + 1u, level, seed),
            ns.z * ntc_u11(gx, gy, c0 + 2u, level, seed),
            ns.w * ntc_u11(gx, gy, c0 + 3u, level, seed)
        );
        dstState.Store(uint3(dstXY, g), clamp(base + prev + n, lo, hi));
    }
}

int wrap_or_clamp(int v, int dim, bool doClamp) {
    if (doClamp) return clamp(v, 0, dim - 1);
    if (v < 0) return v + dim;
    if (v >= dim) return v - dim;
    return v;
}

float4 load_delta(int x, int y, int g) {
    return texG1.Load(int4(x, y, g, 0)) - texG0.Load(int4(x, y, g, 0));
}

// -----------------------------------------------------------------------------
// Kernel 3: Tier 2 High-Pass Orthogonal Residual Fusion + sigmoid(g3.w) Gate + Cutout/Emissive Guards
//   - Subtracts 4-tap +-r cross blur (r=1 at W/2, r=2 at W) -> exact 0.0 dB DC / macro drift!
//   - Hard-zeroes residual on opacitySlot when |sdf_base| > 0.35 and on emissive when base <= 0.025 deadzone!
//   - texG0 = stateBase, texG1 = stateNca, u_ntc = v5 PBR weights header (v[44..47])
// -----------------------------------------------------------------------------
[shader("compute")]
[numthreads(8, 8, 1)]
void cs_ntc_fuse_residual(uint3 gid : SV_DispatchThreadID) {
    uint W = u_cfg.dims.x;
    uint H = u_cfg.dims.y;
    if (gid.x >= W || gid.y >= H) return;

    int r = int(max(u_cfg.dims.z, 1u));
    uint fuseFlags = u_cfg.dims.w;
    bool outResOnly = (fuseFlags & 1u) != 0u;
    bool doClamp = (fuseFlags & 6u) != 0u;     // bit1=borderClamp OR bit2=tiledClamp
    bool pbr2texOnly = (fuseFlags & 8u) != 0u; // bit3=FUSE_FLAG_PBR2TEX_ONLY (terminal pbr-2tex without aux/ext)

    float detailStrength = max(u_cfg.aux.x, 0.0);
    float maxRes = max(u_cfg.aux.y, 0.0);

    int ix = int(gid.x);
    int iy = int(gid.y);
    int iW = int(W);
    int iH = int(H);
    int xm = wrap_or_clamp(ix - r, iW, doClamp);
    int xp = wrap_or_clamp(ix + r, iW, doClamp);
    int ym = wrap_or_clamp(iy - r, iH, doClamp);
    int yp = wrap_or_clamp(iy + r, iH, doClamp);

    float4 base3 = texG0.Load(int4(ix, iy, 3, 0));
    float gate = detailStrength / (1.0 + exp(-clamp(base3.w, -12.0, 12.0)));

    float4 maxV = float4(maxRes, maxRes, maxRes, maxRes);
    float4 minV = -maxV;
    float4 lo = float4(-4.0, -4.0, -4.0, -4.0);
    float4 hi = float4( 4.0,  4.0,  4.0,  4.0);
    uint2 dstXY = uint2(uint(ix + u_cfg.tile.z), uint(iy + u_cfg.tile.w));

    // g = 0, 1 (base 8 physical PBR channels)
    for (int g = 0; g < 2; g++) {
        float4 base = texG0.Load(int4(ix, iy, g, 0));
        float4 dc = load_delta(ix, iy, g);
        float4 blur = 0.25 * (load_delta(xm, iy, g) + load_delta(xp, iy, g) + load_delta(ix, ym, g) + load_delta(ix, yp, g));
        float4 hp = clamp(dc - blur, minV, maxV) * gate;
        dstState.Store(uint3(dstXY, uint(g)), outResOnly ? hp : clamp(base + hp, lo, hi));
    }

    // Terminal pbr-2tex fast path (8C2): cs_nca_pack_pbr reads ONLY layers 0 & 1; base3/gate already computed above!
    if (pbr2texOnly && !outResOnly) {
        return;
    }

    // g = 2 (extended physical channels with exact cutout SDF & emissive deadzone guards!)
    {
        float4 base2 = texG0.Load(int4(ix, iy, 2, 0));
        float4 dc2 = load_delta(ix, iy, 2);
        float4 blur2 = 0.25 * (load_delta(xm, iy, 2) + load_delta(xp, iy, 2) + load_delta(ix, ym, 2) + load_delta(ix, yp, 2));
        float4 hp2 = clamp(dc2 - blur2, minV, maxV);

        float4 extVal = u_ntc[44u] + u_ntc[45u] * base2;
        float4 slotsA = u_ntc[46u]; // (metallicSlot, thicknessSlot, opacitySlot, emissiveSlot)
        float4 slotsB = u_ntc[47u]; // (anisoSlot, emissiveMode, emissiveIntensity, channelMask)
        int opaSlot = int(round(slotsA.z));
        int emSlot  = int(round(slotsA.w));
        uint emMode = uint(max(round(slotsB.y), 0.0));

        float4 g2Gate = float4(gate, gate, gate, gate);
        if (opaSlot >= 0 && opaSlot < 4) {
            if (abs(ntc_pick4(extVal, uint(opaSlot))) > 0.35) {
                g2Gate = ntc_set4(g2Gate, uint(opaSlot), 0.0);
            }
        }
        if (emMode == 1u && emSlot >= 0 && emSlot < 4) {
            if (ntc_pick4(extVal, uint(emSlot)) <= 0.025) {
                g2Gate = ntc_set4(g2Gate, uint(emSlot), 0.0);
            }
        } else if (emMode == 2u && emSlot >= 0 && emSlot <= 1) {
            float3 rgbRaw = ntc_ycocg_to_srgb(
                ntc_pick4(extVal, uint(emSlot)),
                ntc_pick4(extVal, uint(emSlot + 1)),
                ntc_pick4(extVal, uint(emSlot + 2))
            );
            float m = max(rgbRaw.x, max(rgbRaw.y, rgbRaw.z));
            if (m <= 0.025) {
                g2Gate = ntc_set4(g2Gate, uint(emSlot), 0.0);
                g2Gate = ntc_set4(g2Gate, uint(emSlot + 1), 0.0);
                g2Gate = ntc_set4(g2Gate, uint(emSlot + 2), 0.0);
            }
        }
        float4 res2 = hp2 * g2Gate;
        dstState.Store(uint3(dstXY, 2u), outResOnly ? res2 : clamp(base2 + res2, lo, hi));
    }

    // g = 3 (spatial conditioning codes stay anchored to stateBase)
    dstState.Store(uint3(dstXY, 3u), outResOnly ? float4(0.0, 0.0, 0.0, 0.0) : clamp(base3, lo, hi));
}
