// Synth-6K v2 Module C2: Coarse 512^2 B-Spline Macro Field + Closed-Form 16x4 Height Morphology
// + Micro-Detail (L, C, R) Injection + Optional Ultra 32-Hidden Local PDE + 512^2 Box Height Diagnostic.
// Strict baseline WebGPU 1.0: <= 7 storage buffers/stage, 0 B workgroup SRAM.

#include "s6k_common.slang"

struct MacCfg {
    int4 origin;  // (originX, originY, tileW, fullSz)
    uint4 params; // (mode_or_ch, macW_or_halo, coarseW_or_flags, aux)
    float4 faux;  // (hBias, hInvScale, morphGain, microGain)
};

[[vk::binding(0, 0)]] ConstantBuffer<PresetCore> u_preset;
[[vk::binding(1, 0)]] ConstantBuffer<MacCfg> u_mac;
[[vk::binding(2, 0)]] StructuredBuffer<float> srcScalar;     // scalar field or ultra weights
[[vk::binding(3, 0)]] RWStructuredBuffer<float4> coarseMac;  // 512^2 float4 macro OR tileMicro4 (L, C, R, 0)
[[vk::binding(4, 0)]] RWStructuredBuffer<float> tileH;
[[vk::binding(5, 0)]] RWStructuredBuffer<uint> tileAlbR0;
[[vk::binding(6, 0)]] RWStructuredBuffer<uint> tileAlbR1;
[[vk::binding(7, 0)]] StructuredBuffer<uint> tileExtra;

float p_f32(uint idx) {
    return u_preset.data[idx >> 2u][idx & 3u];
}

float4 bspline_w(float t) {
    float t2 = t * t;
    float t3 = t2 * t;
    float omt = 1.0 - t;
    return float4(
        omt * omt * omt,
        3.0 * t3 - 6.0 * t2 + 4.0,
        -3.0 * t3 + 3.0 * t2 + 3.0 * t + 1.0,
        t3
    ) * (1.0 / 6.0);
}

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_pack_coarse_mac(uint3 gid : SV_DispatchThreadID) {
    uint W = u_mac.params.y;
    if (gid.x >= W || gid.y >= W) return;
    uint m = W - 1u;
    float kw[5] = { 0.125, 0.25, 0.25, 0.25, 0.125 };
    float v = 0.0;
    for (uint dy = 0u; dy < 5u; dy++) {
        uint row = ((gid.y + W + dy - 2u) & m) * W;
        float rs = 0.0;
        for (uint dx = 0u; dx < 5u; dx++) {
            rs += kw[dx] * srcScalar[row + ((gid.x + W + dx - 2u) & m)];
        }
        v += kw[dy] * rs;
    }
    uint idx = gid.y * W + gid.x;
    uint ch = u_mac.params.x;
    float4 cur = coarseMac[idx];
    if (ch == 0u) cur.x = v;
    else if (ch == 1u) cur.y = v;
    else if (ch == 2u) cur.z = v;
    else cur.w = v;
    coarseMac[idx] = cur;
}

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_add_coarse_field(uint3 gid : SV_DispatchThreadID) {
    uint tileW = uint(u_mac.origin.z);
    if (gid.x >= tileW || gid.y >= tileW) return;
    int fullSz = u_mac.origin.w;
    uint mode = u_mac.params.x;
    uint macW = u_mac.params.y;
    int macM = int(macW - 1u);

    int gridSz = mode == 1u ? int(u_mac.params.z) : fullSz;
    int gx = pmod_i32(u_mac.origin.x + int(gid.x), gridSz);
    int gy = pmod_i32(u_mac.origin.y + int(gid.y), gridSz);
    float u = (float(gx) + 0.5) / float(gridSz);
    float v = (float(gy) + 0.5) / float(gridSz);

    float fx = u * float(macW) - 0.5;
    float fy = v * float(macW) - 0.5;
    int ix = int(floor(fx));
    int iy = int(floor(fy));
    float4 wx = bspline_w(fx - float(ix));
    float4 wy = bspline_w(fy - float(iy));
    float wxa[4] = { wx.x, wx.y, wx.z, wx.w };
    float wya[4] = { wy.x, wy.y, wy.z, wy.w };

    float4 mac = float4(0.0, 0.0, 0.0, 0.0);
    for (int oy = 0; oy < 4; oy++) {
        uint sy = uint((iy + oy - 1) & macM) * macW;
        float4 row = float4(0.0, 0.0, 0.0, 0.0);
        for (int ox = 0; ox < 4; ox++) {
            uint sx = uint((ix + ox - 1) & macM);
            row += wxa[ox] * coarseMac[sy + sx];
        }
        mac += wya[oy] * row;
    }

    uint idx = gid.y * tileW + gid.x;
    if (mode == 1u) {
        float c_scale = float(u_mac.params.z) / max(float(fullSz), 1.0);
        tileH[idx] = tileH[idx] + mac.x * c_scale;
        return;
    }

    tileH[idx] = tileH[idx] + mac.x;
    if (abs(mac.y) + abs(mac.z) + abs(mac.w) > 1e-6) {
        float2 ar0 = unpack2f16(tileAlbR0[idx]);
        float2 ar1 = unpack2f16(tileAlbR1[idx]);
        float3 alb_lin = clamp(float3(ar0.x, ar0.y, ar1.x), float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
        float3 lab0 = linear_to_oklab(alb_lin);
        float c_th = p_f32(656u);
        float s_th = p_f32(657u);
        float3 lab1 = float3(
            clamp(lab0.x + mac.y, 0.01, 0.99),
            clamp(lab0.y + mac.z * c_th, -0.38, 0.38),
            clamp(lab0.z + mac.z * s_th, -0.38, 0.38)
        );
        float3 alb_out = oklab_to_linear(lab1);
        float rgh_out = clamp(ar1.y + mac.w, 0.045, 0.98);
        tileAlbR0[idx] = pack2f16(float2(alb_out.x, alb_out.y));
        tileAlbR1[idx] = pack2f16(float2(alb_out.z, rgh_out));
    }
}

// Packs fine DTCWT scalar channel (ch = 0: L, 1: C, 2: R, 3: zero) into tileMicro4 (bound at coarseMac)
[shader("compute")]
[numthreads(8, 8, 1)]
void cs_pack_micro(uint3 gid : SV_DispatchThreadID) {
    uint W = uint(u_mac.origin.z);
    if (gid.x >= W || gid.y >= W) return;
    uint idx = gid.y * W + gid.x;
    uint ch = u_mac.params.x;
    if (ch == 3u) {
        coarseMac[idx] = float4(0.0, 0.0, 0.0, 0.0);
        return;
    }
    float4 cur = ch == 0u ? float4(0.0, 0.0, 0.0, 0.0) : coarseMac[idx];
    float v = srcScalar[idx];
    if (ch == 0u) cur.x = v;
    else if (ch == 1u) cur.y = v;
    else cur.z = v;
    coarseMac[idx] = cur;
}

// Applies fine complex-coherent DTCWT micro-(L, C, R) AND Closed-Form 16x4 Height-to-Appearance Morphology Regressor!
// Reach <= 4 px (well within HALO_PX = 64 for exact Mode-Q parity!).
[shader("compute")]
[numthreads(8, 8, 1)]
void cs_apply_morphology(uint3 gid : SV_DispatchThreadID) {
    uint tileW = uint(u_mac.origin.z);
    if (gid.x >= tileW || gid.y >= tileW) return;
    uint halo = u_mac.params.y;
    uint idx = gid.y * tileW + gid.x;

    // Fetch micro (L, C, R) from tileMicro4 (bound at coarseMac)
    float4 mic = coarseMac[idx];
    float2 ar0 = unpack2f16(tileAlbR0[idx]);
    float2 ar1 = unpack2f16(tileAlbR1[idx]);
    float2 ext = unpack2f16(tileExtra[idx]);

    float3 lab = linear_to_oklab(float3(ar0.x, ar0.y, ar1.x));
    float rgh = ar1.y;

    float mStr = max(p_f32(15u), 0.0);
    float c_th = p_f32(656u);
    float s_th = p_f32(657u);
    lab.x += mStr * p_f32(669u) * mic.x;
    lab.y += mStr * p_f32(670u) * mic.y * c_th;
    lab.z += mStr * p_f32(670u) * mic.y * s_th;
    rgh   += mStr * p_f32(671u) * mic.z;

    float morphGain = clamp(p_f32(2150u), 0.0, 1.0);
    if (morphGain > 1e-4) {
        int tw = int(tileW);
        int tx = int(gid.x);
        int ty = int(gid.y);
        bool wrap = (halo == 0u);

        int xm1 = wrap ? pmod_i32(tx - 1, tw) : clamp(tx - 1, 0, tw - 1);
        int xp1 = wrap ? pmod_i32(tx + 1, tw) : clamp(tx + 1, 0, tw - 1);
        int ym1 = wrap ? pmod_i32(ty - 1, tw) : clamp(ty - 1, 0, tw - 1);
        int yp1 = wrap ? pmod_i32(ty + 1, tw) : clamp(ty + 1, 0, tw - 1);
        int xm4 = wrap ? pmod_i32(tx - 4, tw) : clamp(tx - 4, 0, tw - 1);
        int xp4 = wrap ? pmod_i32(tx + 4, tw) : clamp(tx + 4, 0, tw - 1);
        int ym4 = wrap ? pmod_i32(ty - 4, tw) : clamp(ty - 4, 0, tw - 1);
        int yp4 = wrap ? pmod_i32(ty + 4, tw) : clamp(ty + 4, 0, tw - 1);

        float inv_sc = u_mac.faux.y; // 1 / (fullSz * px_scale * h_amp_ref) -> normalized height ~[-1, 1]
        float hc  = tileH[idx] * inv_sc;
        float hl1 = tileH[uint(ty) * tileW + uint(xm1)] * inv_sc;
        float hr1 = tileH[uint(ty) * tileW + uint(xp1)] * inv_sc;
        float hu1 = tileH[uint(ym1) * tileW + uint(tx)] * inv_sc;
        float hd1 = tileH[uint(yp1) * tileW + uint(tx)] * inv_sc;

        float hl4 = tileH[uint(ty) * tileW + uint(xm4)] * inv_sc;
        float hr4 = tileH[uint(ty) * tileW + uint(xp4)] * inv_sc;
        float hu4 = tileH[uint(ym4) * tileW + uint(tx)] * inv_sc;
        float hd4 = tileH[uint(yp4) * tileW + uint(tx)] * inv_sc;

        float slope_sc = max(p_f32(5u), 0.005);
        float hx = clamp((hr1 - hl1) * 0.5 * slope_sc * 6.0, -3.0, 3.0);
        float hy = clamp((hd1 - hu1) * 0.5 * slope_sc * 6.0, -3.0, 3.0);
        float gradMag = sqrt(hx * hx + hy * hy + 1e-6);
        float lap1 = clamp((0.25 * (hl1 + hr1 + hu1 + hd1) - hc) * slope_sc * 12.0, -3.0, 3.0);
        float lap4 = clamp((0.25 * (hl4 + hr4 + hu4 + hd4) - hc) * slope_sc * 6.0,  -3.0, 3.0);
        float hNorm = clamp(hc, -3.0, 3.0);

        // 16 physical morphology basis features
        float phi[16];
        phi[0]  = 1.0;
        phi[1]  = hNorm;
        phi[2]  = gradMag;
        phi[3]  = lap1;
        phi[4]  = lap4;
        phi[5]  = max(lap1, 0.0);
        phi[6]  = max(-lap1, 0.0);
        phi[7]  = max(lap4, 0.0);
        phi[8]  = max(-lap4, 0.0);
        phi[9]  = hx;
        phi[10] = hy;
        phi[11] = hx * hx - hy * hy;
        phi[12] = 2.0 * hx * hy;
        phi[13] = tanh(2.0 * hNorm);
        phi[14] = ext.x; // cavity hint
        phi[15] = ext.y; // groove/fracture mask

        float4 delta = float4(0.0, 0.0, 0.0, 0.0);
        for (uint b = 0u; b < 16u; b++) {
            uint wb = 592u + b * 4u;
            delta += phi[b] * float4(p_f32(wb + 0u), p_f32(wb + 1u), p_f32(wb + 2u), p_f32(wb + 3u));
        }
        delta = clamp(delta * morphGain, float4(-0.35, -0.18, -0.18, -0.35), float4(0.35, 0.18, 0.18, 0.35));
        lab.x += delta.x;
        lab.y += delta.y;
        lab.z += delta.z;
        rgh   += delta.w;
    }

    float3 alb_out = oklab_to_linear(float3(clamp(lab.x, 0.01, 0.99),
                                            clamp(lab.y, -0.38, 0.38),
                                            clamp(lab.z, -0.38, 0.38)));
    tileAlbR0[idx] = pack2f16(float2(alb_out.x, alb_out.y));
    tileAlbR1[idx] = pack2f16(float2(alb_out.z, clamp(rgh, 0.045, 0.98)));
}

// Diagnostic: Post-Stage-2 512^2 Box-Average Height Extractor (writes into tileAlbR0 as f32 via bitcast or dedicated pass -> use tileH read + coarseMac write!)
// Here we write 512^2 box-averaged unclamped heights into coarseMac[gy512*512 + gx512].x cleanly!
[shader("compute")]
[numthreads(8, 8, 1)]
void cs_box_height512(uint3 gid : SV_DispatchThreadID) {
    uint subW = u_mac.params.x;
    if (gid.x >= subW || gid.y >= subW) return;
    uint stepN = u_mac.params.y;
    uint tileW = uint(u_mac.origin.z);
    uint halo  = u_mac.params.z;
    uint baseX = halo + gid.x * stepN;
    uint baseY = halo + gid.y * stepN;
    float acc = 0.0;
    for (uint dy = 0u; dy < stepN; dy++) {
        uint row = (baseY + dy) * tileW + baseX;
        for (uint dx = 0u; dx < stepN; dx++) {
            acc += tileH[row + dx];
        }
    }
    float avgH = acc / float(stepN * stepN);
    float hUnclamped = u_mac.faux.x + avgH * u_mac.faux.y;
    uint gx512 = uint(u_mac.origin.x) + gid.x;
    uint gy512 = uint(u_mac.origin.y) + gid.y;
    coarseMac[gy512 * 512u + gx512] = float4(hUnclamped, 0.0, 0.0, 0.0);
}
