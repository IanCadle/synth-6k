// Synth-6K v5.0 Full-PBR 12-Channel Multi-Scale Neural Cellular Automaton (shaders/s6k/s6k_nca_pbr.slang)
// Single-source Slang -> compiled & verified across WGSL, SPIR-V (spirv-val), GLSL 450, and HLSL (dxc cs_6_0).
// - Strict baseline GPU compute: 0 extensions, 0 B workgroup SRAM, dynamic hiddenH (multiple of 4, 8..256; Classic=64, Ultra=128).
// - float4-vectorized u_weights (256-float header + W1[H*16] + transposed W2_T[H*4] + E + tBias) -> ~3x fewer cache misses!
// - Dual 3-Harmonic 2D-FFT Lattice Bank (up to 6 wavevectors: Bank A 0..2 -> g3.xy, Bank B 3..5 -> g3.zw).
// - Universal 12-ch Physical PBR inside 16-ch state (g0, g1 base 8 ch + g2 sequential bitmask extended <= 4 ch:
//   Metallic, Thickness, Truncated SDF Opacity, 4-stop Emissive Ramp / Hue-Preserving Radial-Deadzone Emissive RGB, Double-Angle Anisotropy).

#include "s6k_common.slang"

struct NcaStepCfg {
    uint4 dims;   // upsample/step/pack: (gridW, hiddenH, levelIdx, stepIdx); gltf_pack: (dstW, dstH, 0, 0)
    uint4 flags;  // upsample/step: (numSteps, seed, hasPrev, numLevels)
                  // pack_aux: (channelMode[0=gray,1=R,2=G,3=B,4=A], auxFlags[bit0=initZero,bit1=forceAlphaOne,bit2=useSlotOverride], slotOverride, numLevels)
                  // pack_ext: (writeMask[bit0=writeExtLinear,bit1=writeEmissiveSrgb], 0, 0, numLevels)
                  // gltf_pack:
                  //   legacy (flags.w == 0): (auxType[0=none,1=Met,2=Thick], packMode[0=PBR,1=HT,2=Occlusion], auxCh[0..3], 0)
                  //   v5     (flags.w != 0): (packedSlots4b[m|t<<4|o<<8|a<<12], packMode[0=PBR,1=HeightThickAniso,2=Occlusion], 0, 1 | (channelMask<<1))
    float4 aux;   // upsample/step: (stepFrac, srcOffX, srcOffY, noiseMult); gltf_pack: (fallbackMetallic, fallbackThickness, normalRange[<=0 => 1.0], 0)
    int4 tile;    // upsample: (originX, originY, fullW, srcSpanPx); pack/gltf: (srcOffX, srcOffY, dstOffX, dstOffY)
};

// Packed float4-aligned weight buffer layout (unpacked from v3.1/v4.0/v5.0 ABAC32 .s6k NCAP section):
//   v[0..1]   [0..7]        : outMean[0..7]  (Y, Co, Cg, Rough, Nx, Ny, AO, Height)
//   v[2..3]   [8..15]       : outStd[0..7]
//   v[4..35]  [16..143]     : noiseScale[level * 4 + g]  (L <= 8, g in 0..3 -> 32 vec4s)
//   v[36..37] [144..151]    : anchorGain[0..7]
//   v[38..43] [152..175]    : harmonic[0..5] = float4(kx_i, ky_i, amp_i, phi_i) (Bank A=0..2 -> g3.xy, Bank B=3..5 -> g3.zw)
//   v[44..45] [176..183]    : extMean[0..3], extStd[0..3] (for g2.xyzw)
//   v[46]     [184..187]    : float4(metallicSlot, thicknessSlot, opacitySlot, emissiveSlot) (-1 if absent else 0..3)
//   v[47]     [188..191]    : float4(anisoSlot, emissiveMode[0=none,1=ramp4,2=rgb_ycocg], emissiveIntensity, channelMask)
//   v[48..50] [192..203]    : emissiveRamp c1.rgb, c2.rgb, c3.rgb (.w = 0, c0 = (0,0,0) implicit)
//   v[51]     [204..207]    : float4(alphaCutoff, alphaSlope, alphaCoverage0, 0.0)
//   v[52..63] [208..255]    : reserved (0.0)
//   v[64 .. 64+H*16-1]      : W1[h * 16 + ch] = float4(w_id, w_dx, w_dy, w_lap)
//   v[64+H*16 .. 64+H*20-1] : W2_T[h * 4 + g] (transposed [H, 16] for coalesced float4 FMAs!)
//   v[64+H*20 .. +L*(H/4)-1]: E[level * (H/4) + h4]
//   v[64+H*20+L*(H/4)..+H/4]: tBias[h4]

[[vk::binding(0, 0)]] ConstantBuffer<NcaStepCfg> u_cfg;
[[vk::binding(1, 0)]] StructuredBuffer<float4> u_weights;
[[vk::binding(2, 0)]] Texture2DArray<float4> srcState;
[[vk::binding(3, 0)]] SamplerState wrapSmp;
[[vk::binding(4, 0)]] [[vk::image_format("rgba16f")]] WTexture2DArray<float4> dstState;
[[vk::binding(5, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> outAlbedoRough;
[[vk::binding(6, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> outNormalAoHeight;
[[vk::binding(7, 0)]] Texture2D<float4> srcAuxOrAlb;      // pack_aux: prev RGBA8 aux; gltf_pack: Synth-6K Alb+Rgh
[[vk::binding(8, 0)]] Texture2D<float4> srcNrmAoH;        // gltf_pack: Synth-6K Nrm+AO+H
[[vk::binding(9, 0)]] Texture2D<float4> srcAuxMap;        // gltf_pack: Synth-6K workExtLinear (or v4 Aux / 1x1 dummy)
[[vk::binding(10, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> outGltfOrm; // gltf_pack: ORM (mode 0) or Aniso/HT (mode 1)

// Deterministic periodic uniform noise in [-1, 1] (bit-exact across all backends)
float nca_u11(uint gx, uint gy, uint ch, uint level, uint seed) {
    uint h = (gx * 0x9E3779B1u) ^ (gy * 0x85EBCA77u) ^ ((ch + level * 37u + seed * 131u) * 0xC2B2AE3Du);
    h = (h ^ (h >> 15u)) * 0x2C1B3C6Du;
    h = (h ^ (h >> 12u)) * 0x297A2D39u;
    h ^= (h >> 15u);
    return (float(h & 0xFFFFu) / 32767.5) - 1.0;
}

float pick_f4(float4 v, uint idx) {
    if (idx == 1u) return v.y;
    if (idx == 2u) return v.z;
    if (idx == 3u) return v.w;
    return v.x;
}

float nca_anchor_gain(uint level) {
    uint lv = min(level, 7u);
    float4 g = (lv < 4u) ? u_weights[36u] : u_weights[37u];
    return pick_f4(g, lv & 3u);
}

float3 nca_ycocg_to_srgb(float Y, float Co, float Cg) {
    float t = Y - 0.5 * Cg;
    float g = t + Cg;
    float b = t - 0.5 * Co;
    float r = b + Co;
    return clamp(float3(r, g, b), float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
}

// Kernel 1: Initialize level 0 (16x16) OR bilinearly upsample previous octave + inject periodic noise & Dual-Bank 6-Harmonic Lattice
// Supports both full periodic T^2 grids (tile.z == W, tile.w == 0) and haloed Mode-Q 2K/4K tiles!
[shader("compute")]
[numthreads(8, 8, 1)]
void cs_nca_upsample(uint3 gid : SV_DispatchThreadID) {
    uint W = u_cfg.dims.x;
    if (gid.x >= W || gid.y >= W) return;
    uint level = u_cfg.dims.z;
    uint seed = u_cfg.flags.y;
    bool hasPrev = u_cfg.flags.z != 0u;
    float noiseMult = u_cfg.aux.w > 0.0 ? u_cfg.aux.w : 1.0;

    int fullW = u_cfg.tile.z > 0 ? u_cfg.tile.z : int(W);
    int gx_i = ((int(gid.x) + u_cfg.tile.x) % fullW + fullW) % fullW;
    int gy_i = ((int(gid.y) + u_cfg.tile.y) % fullW + fullW) % fullW;
    uint gx = uint(gx_i);
    uint gy = uint(gy_i);

    float2 uv;
    if (u_cfg.tile.w > 0) {
        uv = (float2(gid.xy) + float2(0.5, 0.5) + float2(u_cfg.aux.y, u_cfg.aux.z)) / float(u_cfg.tile.w);
    } else {
        uv = (float2(float(gx), float(gy)) + 0.5) / float(fullW);
    }

    // Dual 3-Harmonic 2D-FFT Lattice Anchor on hidden channels 12..15 (g == 3):
    //   Bank A (i = 0..2) -> g3.xy (complex sum)
    //   Bank B (i = 3..5) -> g3.zw (complex sum)
    // Shared toroidal shift (du, dv) preserves exact inter-harmonic relative phases phi_i across seeds!
    float aGain = nca_anchor_gain(level);
    float4 anchor3 = float4(0.0, 0.0, 0.0, 0.0);
    if (aGain > 1e-5) {
        float du = 0.5 + 0.5 * nca_u11(0u, 0u, 91u, 0u, seed);
        float dv = 0.5 + 0.5 * nca_u11(0u, 0u, 97u, 0u, seed);
        float gu = (float(gx) + 0.5) / float(fullW) + du;
        float gv = (float(gy) + 0.5) / float(fullW) + dv;
        float nyq = float(fullW) * 0.49;

        for (uint i = 0u; i < 3u; i++) {
            float4 hA = u_weights[38u + i];
            if (hA.z > 1e-5 && (abs(hA.x) > 0.5 || abs(hA.y) > 0.5) && abs(hA.x) < nyq && abs(hA.y) < nyq) {
                float ph = TWO_PI * (hA.x * gu + hA.y * gv) + hA.w;
                float sc = aGain * hA.z;
                anchor3.x += sc * cos(ph);
                anchor3.y += sc * sin(ph);
            }
            float4 hB = u_weights[41u + i];
            if (hB.z > 1e-5 && (abs(hB.x) > 0.5 || abs(hB.y) > 0.5) && abs(hB.x) < nyq && abs(hB.y) < nyq) {
                float ph = TWO_PI * (hB.x * gu + hB.y * gv) + hB.w;
                float sc = aGain * hB.z;
                anchor3.z += sc * cos(ph);
                anchor3.w += sc * sin(ph);
            }
        }
    }

    uint nsBase = 4u + min(level, 7u) * 4u;
    for (uint g = 0u; g < 4u; g++) {
        float4 base = hasPrev ? srcState.SampleLevel(wrapSmp, float3(uv, float(g)), 0.0) : float4(0.0, 0.0, 0.0, 0.0);
        float4 ns = u_weights[nsBase + g] * noiseMult;
        uint c0 = g * 4u;
        float4 n = float4(
            ns.x * nca_u11(gx, gy, c0 + 0u, level, seed),
            ns.y * nca_u11(gx, gy, c0 + 1u, level, seed),
            ns.z * nca_u11(gx, gy, c0 + 2u, level, seed),
            ns.w * nca_u11(gx, gy, c0 + 3u, level, seed)
        );
        float4 add = (g == 3u) ? (n + anchor3) : n;
        dstState.Store(uint3(gid.xy, g), clamp(base + add, float4(-4.0, -4.0, -4.0, -4.0), float4(4.0, 4.0, 4.0, 4.0)));
    }
}

void nca_perceive_slice(
    int2 px, float2 u, float2 v, int g,
    out float4 cur, out float4 q0, out float4 q1, out float4 q2, out float4 q3
) {
    float fg = float(g);
    float4 w = srcState.Load(int4(px.x, px.y, g, 0));
    float4 a = srcState.SampleLevel(wrapSmp, float3(u.x, u.y, fg), 0.0);
    float4 b = srcState.SampleLevel(wrapSmp, float3(v.x, u.y, fg), 0.0);
    float4 c = srcState.SampleLevel(wrapSmp, float3(u.x, v.y, fg), 0.0);
    float4 d = srcState.SampleLevel(wrapSmp, float3(v.x, v.y, fg), 0.0);

    float4 dx  = (b + d - a - c) * 0.5;
    float4 dy  = (c + d - a - b) * 0.5;
    float4 lap = (a + b + c + d) * 0.5 - 2.0 * w;

    cur = w;
    q0 = float4(w.x, dx.x, dy.x, lap.x);
    q1 = float4(w.y, dx.y, dy.y, lap.y);
    q2 = float4(w.z, dx.z, dy.z, lap.z);
    q3 = float4(w.w, dx.w, dy.w, lap.w);
}

// Kernel 2: Exact 4-tap bilinear 3x3 perception + 100% Register-Resident Unrolled float4 Residual ReLU PDE Step
// Zero dynamic array indexing (zero DXC/FXC local-memory spills!), dynamic H (multiple of 4, 8..256), 0 B workgroup SRAM!
[shader("compute")]
[numthreads(8, 8, 1)]
void cs_nca_step(uint3 gid : SV_DispatchThreadID) {
    uint W = u_cfg.dims.x;
    if (gid.x >= W || gid.y >= W) return;
    uint H = u_cfg.dims.y;
    uint level = u_cfg.dims.z;
    uint nLevels = max(u_cfg.flags.w, 1u);
    float stepFrac = u_cfg.aux.x;

    float invW = 1.0 / float(W);
    float2 u = float2(gid.xy) * invW;
    float2 v = u + float2(invW, invW);
    int2 px = int2(int(gid.x), int(gid.y));

    // 16 channels x float4(id, dx, dy, lap) in named SSA registers (ZERO dynamic-indexed local arrays!)
    float4 cur0, cur1, cur2, cur3;
    float4 p0,  p1,  p2,  p3;
    float4 p4,  p5,  p6,  p7;
    float4 p8,  p9,  p10, p11;
    float4 p12, p13, p14, p15;

    nca_perceive_slice(px, u, v, 0, cur0, p0,  p1,  p2,  p3);
    nca_perceive_slice(px, u, v, 1, cur1, p4,  p5,  p6,  p7);
    nca_perceive_slice(px, u, v, 2, cur2, p8,  p9,  p10, p11);
    nca_perceive_slice(px, u, v, 3, cur3, p12, p13, p14, p15);

    uint H4 = H >> 2u;
    uint w1Base4 = 64u;
    uint w2Base4 = 64u + H * 16u;
    uint eBase4  = 64u + H * 20u + level * H4;
    uint tBase4  = 64u + H * 20u + nLevels * H4;

    float4 d0 = float4(0.0, 0.0, 0.0, 0.0);
    float4 d1 = float4(0.0, 0.0, 0.0, 0.0);
    float4 d2 = float4(0.0, 0.0, 0.0, 0.0);
    float4 d3 = float4(0.0, 0.0, 0.0, 0.0);

    // Compact single-loop cached-4 bias load (8C1): 4x fewer bias loads with ~14 KB SPIR-V (0 I-cache bloat!)
    float4 bias4 = float4(0.0, 0.0, 0.0, 0.0);
    for (uint h = 0u; h < H; h++) {
        uint lane = h & 3u;
        if (lane == 0u) {
            uint h4 = h >> 2u;
            bias4 = u_weights[eBase4 + h4] + u_weights[tBase4 + h4] * stepFrac;
        }
        uint row1 = w1Base4 + h * 16u;
        float acc = pick_f4(bias4, lane)
            + dot(u_weights[row1 +  0u], p0)  + dot(u_weights[row1 +  1u], p1)
            + dot(u_weights[row1 +  2u], p2)  + dot(u_weights[row1 +  3u], p3)
            + dot(u_weights[row1 +  4u], p4)  + dot(u_weights[row1 +  5u], p5)
            + dot(u_weights[row1 +  6u], p6)  + dot(u_weights[row1 +  7u], p7)
            + dot(u_weights[row1 +  8u], p8)  + dot(u_weights[row1 +  9u], p9)
            + dot(u_weights[row1 + 10u], p10) + dot(u_weights[row1 + 11u], p11)
            + dot(u_weights[row1 + 12u], p12) + dot(u_weights[row1 + 13u], p13)
            + dot(u_weights[row1 + 14u], p14) + dot(u_weights[row1 + 15u], p15);
        float act = max(acc, 0.0);
        if (act > 0.0) {
            uint row2 = w2Base4 + h * 4u;
            d0 += u_weights[row2 + 0u] * act;
            d1 += u_weights[row2 + 1u] * act;
            d2 += u_weights[row2 + 2u] * act;
            d3 += u_weights[row2 + 3u] * act;
        }
    }

    float4 limLo = float4(-1.25, -1.25, -1.25, -1.25);
    float4 limHi = float4( 1.25,  1.25,  1.25,  1.25);
    float4 stLo  = float4(-4.0, -4.0, -4.0, -4.0);
    float4 stHi  = float4( 4.0,  4.0,  4.0,  4.0);

    dstState.Store(uint3(gid.xy, 0u), clamp(cur0 + clamp(d0, limLo, limHi), stLo, stHi));
    dstState.Store(uint3(gid.xy, 1u), clamp(cur1 + clamp(d1, limLo, limHi), stLo, stHi));
    dstState.Store(uint3(gid.xy, 2u), clamp(cur2 + clamp(d2, limLo, limHi), stLo, stHi));
    dstState.Store(uint3(gid.xy, 3u), clamp(cur3 + clamp(d3, limLo, limHi), stLo, stHi));
}

// Kernel 3: Un-normalize 8 base physical PBR channels -> exact YCoCg-to-sRGB, radial normal disk (<=0.96),
// Roughness, AO, Height -> RGBA8 textures ready for Toksvig/LEAN mips & hardware BC7/BC5 compression!
[shader("compute")]
[numthreads(8, 8, 1)]
void cs_nca_pack_pbr(uint3 gid : SV_DispatchThreadID) {
    uint W = u_cfg.dims.x;
    if (gid.x >= W || gid.y >= W) return;

    int sx = int(gid.x) + u_cfg.tile.x;
    int sy = int(gid.y) + u_cfg.tile.y;
    uint2 dstXY = uint2(uint(int(gid.x) + u_cfg.tile.z), uint(int(gid.y) + u_cfg.tile.w));

    float4 g0 = srcState.Load(int4(sx, sy, 0, 0));
    float4 g1 = srcState.Load(int4(sx, sy, 1, 0));

    float4 m0 = u_weights[0u];
    float4 m1 = u_weights[1u];
    float4 s0 = u_weights[2u];
    float4 s1 = u_weights[3u];

    float4 p0 = m0 + s0 * g0;
    float4 p1 = m1 + s1 * g1;

    float3 alb_srgb = nca_ycocg_to_srgb(p0.x, p0.y, p0.z);
    float rgh = clamp(p0.w, 0.045, 0.98);
    float nr = u_cfg.aux.x > 0.0 ? clamp(u_cfg.aux.x, 0.05, 1.0) : 1.0;
    float2 nxy = clamp_normal_disk(p1.xy, 0.96);
    float2 nEnc = (nr < 0.9999) ? clamp(nxy / nr, float2(-1.0, -1.0), float2(1.0, 1.0)) : nxy;
    float ao = clamp(p1.z, 0.0, 1.0);
    float height = clamp(p1.w, 0.0, 1.0);

    outAlbedoRough.Store(dstXY, float4(alb_srgb, rgh));
    outNormalAoHeight.Store(dstXY, float4(0.5 + 0.5 * nEnc.x, 0.5 + 0.5 * nEnc.y, ao, height));
}

// Kernel 4: Legacy v4.0 + v5.0 single-scalar Aux packer (Metallic / Thickness / Opacity -> R/G/B/A or Grayscale)
[shader("compute")]
[numthreads(8, 8, 1)]
void cs_nca_pack_aux(uint3 gid : SV_DispatchThreadID) {
    uint W = u_cfg.dims.x;
    if (gid.x >= W || gid.y >= W) return;

    int sx = int(gid.x) + u_cfg.tile.x;
    int sy = int(gid.y) + u_cfg.tile.y;
    uint2 dstXY = uint2(uint(int(gid.x) + u_cfg.tile.z), uint(int(gid.y) + u_cfg.tile.w));

    float4 slotsA = u_weights[46u]; // (metallicSlot, thicknessSlot, opacitySlot, emissiveSlot)
    int metSlot = int(round(slotsA.x));
    int thkSlot = int(round(slotsA.y));
    int opaSlot = int(round(slotsA.z));

    uint chMode = u_cfg.flags.x;
    uint pFlags = u_cfg.flags.y;
    int targetSlot = -1;
    if ((pFlags & 4u) != 0u) {
        targetSlot = int(u_cfg.flags.z);
    } else if (metSlot >= 0) {
        targetSlot = metSlot;
    } else if (thkSlot >= 0) {
        targetSlot = thkSlot;
    } else if (opaSlot >= 0) {
        targetSlot = opaSlot;
    }

    float auxVal = 0.0;
    if (targetSlot >= 0 && targetSlot < 4) {
        float4 g2 = srcState.Load(int4(sx, sy, 2, 0));
        float4 extVal = u_weights[44u] + u_weights[45u] * g2;
        float raw = pick_f4(extVal, uint(targetSlot));
        if (targetSlot == opaSlot) {
            float4 aMeta = u_weights[51u];
            float cutoff = aMeta.x > 0.0 ? aMeta.x : 0.5;
            float slope  = aMeta.y > 0.0 ? aMeta.y : 2.5;
            auxVal = clamp(cutoff + slope * raw, 0.0, 1.0);
        } else {
            auxVal = clamp(raw, 0.0, 1.0);
        }
    }

    float4 outVal;
    if (chMode == 0u) {
        outVal = float4(auxVal, auxVal, auxVal, 1.0);
    } else {
        float4 base = float4(0.0, 0.0, 0.0, 1.0);
        if ((pFlags & 1u) == 0u) {
            base = srcAuxOrAlb.Load(int3(int(dstXY.x), int(dstXY.y), 0));
        }
        if (chMode == 1u) base.x = auxVal;
        else if (chMode == 2u) base.y = auxVal;
        else if (chMode == 3u) base.z = auxVal;
        else if (chMode == 4u) base.w = auxVal;
        if ((pFlags & 2u) != 0u) base.w = 1.0;
        outVal = base;
    }
    outAlbedoRough.Store(dstXY, outVal);
}

// Kernel 5: Synth-6K v5.0 Extended Physical g2 Unpacker (single pass at mip 0!)
//   outAlbedoRough (b5)    <- workExtLinear (if flags.x & 1): mip-safe linear RGBA8 holding g2 slots:
//                              Metallic [0,1], Thickness [0,1], Opacity = clamp(cutoff + slope*d, 0, 1),
//                              Anisotropy = (0.5 + 0.5*ax, 0.5 + 0.5*ay) radially clamped ||(ax,ay)|| <= 1!
//   outNormalAoHeight (b6) <- workEmissiveSrgb (if flags.x & 2): decoded sRGB HDR-normalized emission
//                              with exact 0.025 deadzone (4-stop ramp for 0x08; hue-preserving radial max-ch gate for 0x10)!
[shader("compute")]
[numthreads(8, 8, 1)]
void cs_nca_pack_ext(uint3 gid : SV_DispatchThreadID) {
    uint W = u_cfg.dims.x;
    if (gid.x >= W || gid.y >= W) return;

    int sx = int(gid.x) + u_cfg.tile.x;
    int sy = int(gid.y) + u_cfg.tile.y;
    uint2 dstXY = uint2(uint(int(gid.x) + u_cfg.tile.z), uint(int(gid.y) + u_cfg.tile.w));

    float4 g2 = srcState.Load(int4(sx, sy, 2, 0));
    float4 extVal = u_weights[44u] + u_weights[45u] * g2;

    float4 slotsA = u_weights[46u]; // (metallicSlot, thicknessSlot, opacitySlot, emissiveSlot)
    float4 slotsB = u_weights[47u]; // (anisoSlot, emissiveMode, emissiveIntensity, channelMask)
    int metSlot = int(round(slotsA.x));
    int thkSlot = int(round(slotsA.y));
    int opaSlot = int(round(slotsA.z));
    int emSlot  = int(round(slotsA.w));
    int aniSlot = int(round(slotsB.x));
    uint emMode = uint(max(round(slotsB.y), 0.0));

    uint writeMask = u_cfg.flags.x;
    if ((writeMask & 1u) != 0u) {
        float4 aMeta = u_weights[51u];
        float cutoff = aMeta.x > 0.0 ? aMeta.x : 0.5;
        float slope  = aMeta.y > 0.0 ? aMeta.y : 2.5;

        // Pre-clamp double-angle anisotropy disk ||(ax, ay)|| <= 1.0 before [0, 1] linear encoding
        float2 aniso01 = float2(0.5, 0.5);
        if (aniSlot >= 0 && aniSlot <= 2) {
            float2 a2 = float2(pick_f4(extVal, uint(aniSlot)), pick_f4(extVal, uint(aniSlot + 1)));
            float al = length(a2);
            if (al > 1.0) a2 *= (1.0 / max(al, 1e-7));
            aniso01 = float2(0.5 + 0.5 * a2.x, 0.5 + 0.5 * a2.y);
        }

        float outCh[4] = { 1.0, 1.0, 1.0, 1.0 };
        for (int s = 0; s < 4; s++) {
            float raw = pick_f4(extVal, uint(s));
            if (s == metSlot || s == thkSlot) {
                outCh[s] = clamp(raw, 0.0, 1.0);
            } else if (s == opaSlot) {
                outCh[s] = clamp(cutoff + slope * raw, 0.0, 1.0);
            } else if (s == aniSlot) {
                outCh[s] = aniso01.x;
            } else if (aniSlot >= 0 && s == aniSlot + 1) {
                outCh[s] = aniso01.y;
            }
        }
        outAlbedoRough.Store(dstXY, float4(outCh[0], outCh[1], outCh[2], outCh[3]));
    }

    if ((writeMask & 2u) != 0u) {
        float3 em_srgb = float3(0.0, 0.0, 0.0);
        if (emMode == 1u && emSlot >= 0 && emSlot < 4) {
            // 0x08 CH_EMISSIVE_RAMP: exact 0.025 deadzone + 4-stop sRGB ramp (0, c1, c2, c3) at eL in {0, 1/3, 2/3, 1}
            float eL_raw = pick_f4(extVal, uint(emSlot));
            float eL = clamp((eL_raw - 0.025) / 0.975, 0.0, 1.0);
            float3 c1 = u_weights[48u].xyz;
            float3 c2 = u_weights[49u].xyz;
            float3 c3 = u_weights[50u].xyz;
            float t = eL * 3.0;
            if (t <= 1.0) em_srgb = lerp(float3(0.0, 0.0, 0.0), c1, t);
            else if (t <= 2.0) em_srgb = lerp(c1, c2, t - 1.0);
            else em_srgb = lerp(c2, c3, t - 2.0);
            em_srgb = clamp(em_srgb, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
        } else if (emMode == 2u && emSlot >= 0 && emSlot <= 1) {
            // 0x10 CH_EMISSIVE_RGB: YCoCg -> sRGB + hue-preserving radial max-channel deadzone (m > 0.025)
            float eY  = pick_f4(extVal, uint(emSlot));
            float eCo = pick_f4(extVal, uint(emSlot + 1));
            float eCg = pick_f4(extVal, uint(emSlot + 2));
            float3 rgb_raw = nca_ycocg_to_srgb(eY, eCo, eCg);
            float m = max(rgb_raw.x, max(rgb_raw.y, rgb_raw.z));
            if (m > 0.025) {
                em_srgb = clamp(rgb_raw * ((m - 0.025) / (0.975 * m)), float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
            }
        }
        outNormalAoHeight.Store(dstXY, float4(em_srgb, 1.0));
    }
}

// Kernel 6: Swizzle Synth-6K (Alb+Rgh, Nrm+AO+H, workExtLinear/Aux) -> standard glTF 2.0 / Gelatin v19 PBR textures!
//   Supports both Legacy v4 (flags.w == 0) and v5 Unified 12-Ch Slot Mode (flags.w != 0):
//     packMode == 0 (Core PBR maps):
//       outAlbedoRough (b5)    -> baseColor         (sRGB.rgb, opacity_or_1.0)
//       outNormalAoHeight (b6) -> normal            (Nx01, Ny01, Nz01, 1.0) with exact hemisphere Nz
//       outGltfOrm (b10)       -> metallicRoughness (R=AO, G=Roughness, B=Metallic, A=1.0)
//     packMode == 1 (Auxiliary maps):
//       outAlbedoRough (b5)    -> height            (H, H, H, 1.0)
//       outNormalAoHeight (b6) -> thickness         (T, T, T, 1.0)
//       outGltfOrm (b10)       -> anisotropy        (0.5+0.5*cosT, 0.5+0.5*sinT, strength, 1.0) if hasAniso else (H, T, 0, 1)
//     packMode == 2 (Separate Occlusion map):
//       outAlbedoRough (b5)    -> occlusion         (AO, AO, AO, 1.0)
[shader("compute")]
[numthreads(8, 8, 1)]
void cs_pack_gltf_pbr(uint3 gid : SV_DispatchThreadID) {
    uint W = u_cfg.dims.x;
    uint H = u_cfg.dims.y > 0u ? u_cfg.dims.y : W;
    if (gid.x >= W || gid.y >= H) return;

    int2 sp = int2(int(gid.x) + u_cfg.tile.x, int(gid.y) + u_cfg.tile.y);
    uint2 dstXY = uint2(uint(int(gid.x) + u_cfg.tile.z), uint(int(gid.y) + u_cfg.tile.w));

    float4 nrmAoH = srcNrmAoH.Load(int3(sp, 0));
    uint packMode = u_cfg.flags.y;
    if (packMode == 2u) {
        float aoOnly = clamp(nrmAoH.z, 0.0, 1.0);
        outAlbedoRough.Store(dstXY, float4(aoOnly, aoOnly, aoOnly, 1.0));
        return;
    }

    float4 albRgh = srcAuxOrAlb.Load(int3(sp, 0));
    bool isV5 = u_cfg.flags.w != 0u;

    int metSlot = -1;
    int thkSlot = -1;
    int opaSlot = -1;
    int aniSlot = -1;
    if (isV5) {
        uint pk = u_cfg.flags.x;
        metSlot = int(pk & 0xFu) - 1;
        thkSlot = int((pk >> 4u) & 0xFu) - 1;
        opaSlot = int((pk >> 8u) & 0xFu) - 1;
        aniSlot = int((pk >> 12u) & 0xFu) - 1;
    } else {
        uint auxType = u_cfg.flags.x;
        int auxCh = int(u_cfg.flags.z & 3u);
        if (auxType == 1u) metSlot = auxCh;
        else if (auxType == 2u) thkSlot = auxCh;
    }

    float4 extPx = float4(0.0, 0.0, 0.0, 1.0);
    if (metSlot >= 0 || thkSlot >= 0 || opaSlot >= 0 || aniSlot >= 0) {
        extPx = srcAuxMap.Load(int3(sp, 0));
    }

    if (packMode == 1u) {
        float hVal = clamp(nrmAoH.w, 0.0, 1.0);
        float tVal = clamp(u_cfg.aux.y, 0.0, 1.0);
        if (thkSlot >= 0 && thkSlot < 4) {
            tVal = clamp(pick_f4(extPx, uint(thkSlot)), 0.0, 1.0);
        }
        outAlbedoRough.Store(dstXY, float4(hVal, hVal, hVal, 1.0));
        outNormalAoHeight.Store(dstXY, float4(tVal, tVal, tVal, 1.0));

        if (aniSlot >= 0 && aniSlot <= 2) {
            // Decode mip-filtered continuous double-angle (ax, ay) -> exact glTF KHR_materials_anisotropy (R=cosT, G=sinT, B=s)!
            float2 a2 = float2(
                pick_f4(extPx, uint(aniSlot)) * 2.0 - 1.0,
                pick_f4(extPx, uint(aniSlot + 1)) * 2.0 - 1.0
            );
            float s = clamp(length(a2), 0.0, 1.0);
            float2 u2 = s > 1e-4 ? (a2 / s) : float2(1.0, 0.0);
            float cosT = sqrt(max(0.5 * (1.0 + u2.x), 0.0));
            float sinT = (u2.y >= 0.0 ? 1.0 : -1.0) * sqrt(max(0.5 * (1.0 - u2.x), 0.0));
            outGltfOrm.Store(dstXY, float4(0.5 + 0.5 * cosT, 0.5 + 0.5 * sinT, s, 1.0));
        } else {
            outGltfOrm.Store(dstXY, float4(hVal, tVal, 0.0, 1.0));
        }
        return;
    }

    float nr = u_cfg.aux.z > 0.0 ? clamp(u_cfg.aux.z, 0.05, 1.0) : 1.0;
    float2 nxy = clamp_normal_disk((nrmAoH.xy * 2.0 - 1.0) * nr, 0.96);
    float nz = sqrt(max(1.0 - dot(nxy, nxy), 0.01));
    float3 n01 = float3(0.5 + 0.5 * nxy.x, 0.5 + 0.5 * nxy.y, 0.5 + 0.5 * nz);

    float ao  = clamp(nrmAoH.z, 0.0, 1.0);
    float rgh = clamp(albRgh.w, 0.045, 0.98);
    float met = clamp(u_cfg.aux.x, 0.0, 1.0);
    if (metSlot >= 0 && metSlot < 4) {
        met = clamp(pick_f4(extPx, uint(metSlot)), 0.0, 1.0);
    }
    float opa = 1.0;
    if (opaSlot >= 0 && opaSlot < 4) {
        opa = clamp(pick_f4(extPx, uint(opaSlot)), 0.0, 1.0);
    }

    outAlbedoRough.Store(dstXY, float4(albRgh.xyz, opa));
    outNormalAoHeight.Store(dstXY, float4(n01, 1.0));
    outGltfOrm.Store(dstXY, float4(ao, rgh, met, 1.0));
}
