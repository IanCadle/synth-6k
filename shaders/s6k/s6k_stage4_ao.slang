// Synth-6K v2 Module E1: Stage 4 32-Dir IGN Horizon AO & Sub-Texel Curvature Variance
// - Wrapped integer (gxi, gyi) + offset-first tile sampling -> bit-exact 0-px Mode-Q diff!
// - Supports both standard 1024^2 cores AND 1032^2 virtual-cache aproned tiles seamlessly (span <= tileW - 32).
// 3 storage buffers, 0 B workgroup SRAM.

#include "s6k_common.slang"

struct AoCfg {
    int4 origin;  // (originX, originY, tileW, fullSz)
    uint4 params; // (spanW, padStart, coarseW, nDirs)
    uint4 mOffs;  // coarse max-height pyramid mip offsets (m0, m1, m2, m3)
};

[[vk::binding(0, 0)]] ConstantBuffer<PresetCore> u_preset;
[[vk::binding(1, 0)]] ConstantBuffer<AoCfg> u_ao;
[[vk::binding(2, 0)]] StructuredBuffer<float> tileH;
[[vk::binding(3, 0)]] StructuredBuffer<float> coarseMaxPyr;
[[vk::binding(4, 0)]] RWStructuredBuffer<uint> outAoVar;

float p_f32(uint idx) {
    return u_preset.data[idx >> 2u][idx & 3u];
}

float sample_tile_h_off(int bx, int by, float dx, float dy, int tileW, bool wrap) {
    int ox = int(floor(dx));
    int oy = int(floor(dy));
    float fx = clamp(dx - floor(dx), 0.0, 1.0);
    float fy = clamp(dy - floor(dy), 0.0, 1.0);
    int x0, y0, x1, y1;
    if (wrap) {
        x0 = pmod_i32(bx + ox, tileW);
        y0 = pmod_i32(by + oy, tileW);
        x1 = pmod_i32(x0 + 1, tileW);
        y1 = pmod_i32(y0 + 1, tileW);
    } else {
        x0 = clamp(bx + ox, 0, tileW - 1);
        y0 = clamp(by + oy, 0, tileW - 1);
        x1 = clamp(bx + ox + 1, 0, tileW - 1);
        y1 = clamp(by + oy + 1, 0, tileW - 1);
    }
    uint w = uint(tileW);
    float h00 = tileH[uint(y0) * w + uint(x0)];
    float h10 = tileH[uint(y0) * w + uint(x1)];
    float h01 = tileH[uint(y1) * w + uint(x0)];
    float h11 = tileH[uint(y1) * w + uint(x1)];
    return lerp(lerp(h00, h10, fx), lerp(h01, h11, fx), fy);
}

float sample_coarse_max(float gx_f, float gy_f, float fullSz, uint mip) {
    uint cW = max(u_ao.params.z >> mip, 1u);
    int cWi = int(cW);
    uint off = mip == 0u ? u_ao.mOffs.x : (mip == 1u ? u_ao.mOffs.y : (mip == 2u ? u_ao.mOffs.z : u_ao.mOffs.w));
    float u = frac((gx_f + 0.5) / fullSz) * float(cW) - 0.5;
    float v = frac((gy_f + 0.5) / fullSz) * float(cW) - 0.5;
    uint x0 = uint(pmod_i32(int(floor(u)), cWi));
    uint y0 = uint(pmod_i32(int(floor(v)), cWi));
    uint x1 = uint(pmod_i32(int(x0) + 1, cWi));
    uint y1 = uint(pmod_i32(int(y0) + 1, cWi));
    float fx = clamp(u - floor(u), 0.0, 1.0);
    float fy = clamp(v - floor(v), 0.0, 1.0);
    float h00 = coarseMaxPyr[off + y0 * cW + x0];
    float h10 = coarseMaxPyr[off + y0 * cW + x1];
    float h01 = coarseMaxPyr[off + y1 * cW + x0];
    float h11 = coarseMaxPyr[off + y1 * cW + x1];
    return lerp(lerp(h00, h10, fx), lerp(h01, h11, fx), fy);
}

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_horizon_ao(uint3 gid : SV_DispatchThreadID) {
    uint span = u_ao.params.x;
    if (gid.x >= span || gid.y >= span) return;
    uint padStart = u_ao.params.y;
    uint tileW = uint(u_ao.origin.z);
    bool wrap = (padStart == 0u && span == tileW);

    uint tx = padStart + gid.x;
    uint ty = padStart + gid.y;
    int tw_i = int(tileW);
    int fullSzI = u_ao.origin.w;
    float fullSz = float(fullSzI);
    int gxi = pmod_i32(u_ao.origin.x + int(tx), fullSzI);
    int gyi = pmod_i32(u_ao.origin.y + int(ty), fullSzI);
    float gx = float(gxi);
    float gy = float(gyi);

    uint idx = ty * tileW + tx;
    float hc = tileH[idx];

    uint xm = wrap ? ((tx + tileW - 1u) % tileW) : (tx - 1u);
    uint xp = wrap ? ((tx + 1u) % tileW)         : (tx + 1u);
    uint ym = wrap ? ((ty + tileW - 1u) % tileW) : (ty - 1u);
    uint yp = wrap ? ((ty + 1u) % tileW)         : (ty + 1u);

    float h_ul = tileH[ym * tileW + xm]; float h_u = tileH[ym * tileW + tx]; float h_ur = tileH[ym * tileW + xp];
    float h_l  = tileH[ty * tileW + xm];                                     float h_r  = tileH[ty * tileW + xp];
    float h_dl = tileH[yp * tileW + xm]; float h_d = tileH[yp * tileW + tx]; float h_dr = tileH[yp * tileW + xp];

    float slope_sc = max(p_f32(5u), 0.005);
    float dx_px = 1.0 / max(slope_sc, 1e-4);
    float hx = ((3.0 * h_ur + 10.0 * h_r + 3.0 * h_dr) - (3.0 * h_ul + 10.0 * h_l + 3.0 * h_dl)) * (1.0 / 32.0) * slope_sc;
    float hy = ((3.0 * h_dl + 10.0 * h_d + 3.0 * h_dr) - (3.0 * h_ul + 10.0 * h_u + 3.0 * h_ur)) * (1.0 / 32.0) * slope_sc;

    float dxx = ((h_ul + 2.0 * h_l + h_dl) - 2.0 * (h_u + 2.0 * hc + h_d) + (h_ur + 2.0 * h_r + h_dr)) * 0.25 * slope_sc;
    float dyy = ((h_ul + 2.0 * h_u + h_ur) - 2.0 * (h_l + 2.0 * hc + h_r) + (h_dl + 2.0 * h_d + h_dr)) * 0.25 * slope_sc;
    float dxy = ((h_dr - h_dl) - (h_ur - h_ul)) * 0.25 * slope_sc;
    float sigma_g2 = 0.25 * (dxx * dxx + dyy * dyy + 2.0 * dxy * dxy);

    float inv_n = rsqrt(1.0 + hx * hx + hy * hy);
    float nz = inv_n;
    float coarse_to_full = fullSz / max(float(u_ao.params.z), 1.0);
    float res_scale = max(fullSz / 1024.0, 1.0);
    float R_ao = max(p_f32(6u), 12.0) * res_scale;
    float near_w = clamp(p_f32(1230u), 0.0, 2.0);
    float far_w  = clamp(p_f32(1231u), 0.0, 2.0);
    float ign = frac(52.9829189 * frac(0.06711056 * gx + 0.00583715 * gy));

    // Strictly cap near-field Mip-0 radius <= 12.5 * 1.28 = 16.0 px (< 64 px halo)
    float near_scale = min(res_scale, 1.28);
    float r_near[6] = { 1.35, 2.5, 4.3, 6.8, 9.7, 12.5 };
    float r_far[7]  = { 6.5, 11.0, 17.0, 26.0, 40.0, 62.0, 96.0 };
    uint  m_far[7]  = { 0u, 0u, 0u, 1u, 1u, 2u, 3u };

    uint n_dirs = max(u_ao.params.w, 1u);
    float inv_dirs = 1.0 / float(n_dirs);
    float v_sum = 0.0;
    for (uint d = 0u; d < n_dirs; d++) {
        float ang = (TWO_PI * inv_dirs) * (float(d) + ign);
        float cd = cos(ang);
        float sd = sin(ang);
        float g_d_dir = hx * cd + hy * sd;
        float max_m = max(0.0, g_d_dir);

        for (uint s = 0u; s < 6u; s++) {
            float r = r_near[s] * near_scale;
            float w_fall = clamp(1.0 - (r * r) / (R_ao * R_ao), 0.0, 1.0);
            float hs = sample_tile_h_off(int(tx), int(ty), cd * r, sd * r, tw_i, wrap);
            float m_s = near_w * w_fall * (hs - hc) / max(r * dx_px, 1e-5);
            max_m = max(max_m, m_s);
        }
        for (uint s = 0u; s < 7u; s++) {
            float r = r_far[s] * res_scale;
            if (r <= 12.5 * near_scale) continue;
            if (r > R_ao) break;
            float w_fall = clamp(1.0 - (r * r) / (R_ao * R_ao), 0.0, 1.0);
            float hs = sample_coarse_max(gx + cd * r, gy + sd * r, fullSz, m_far[s]) * coarse_to_full;
            float m_s = far_w * w_fall * (hs - hc) / max(r * dx_px, 1e-5);
            max_m = max(max_m, m_s);
        }

        float alpha_d = atan(max_m);
        float inv_1m2 = 1.0 / (1.0 + max_m * max_m);
        float term = inv_1m2 - g_d_dir * (0.5 * PI - alpha_d - max_m * inv_1m2);
        v_sum += max(term, 0.0);
    }

    float norm_plane = 2.0 / (1.0 + nz);
    float V_raw = clamp((v_sum * inv_dirs * inv_n) * norm_plane, 0.0, 1.0);
    outAoVar[idx] = pack2f16(float2(V_raw, sigma_g2));
}
