// Synth-6K v2 Module B: Universal 4-Mechanism Constructive 3D Surface Scaffold
// One branch-free universal compute kernel covering ALL material classes:
//   1A: Generalized Warped Staggered-Bond & Anisotropic Laguerre/Voronoi Cells
//   1B: Phase-Locked Warped 2D Fourier-Gabor Harmonic & Weave Bank (16 Core + up to 48 Ultra)
//   1C: Dictionary-Sampled Toroidal Point-Process Bent Atoms (24 Core + up to 72 Ultra, O(1)/px)
//   1D: Singularity-Free Stress-Relieved Fracture & Raised-Vein Network + Macro Relief
// Strict baseline WebGPU 1.0: <= 5 storage buffers, 0 B workgroup SRAM.

#include "s6k_common.slang"

struct TileCfg {
    int4 origin;  // (originX, originY, tileW, fullSz)
    uint4 flags;  // (seedOffset, heightOnly, unboundedOverride, ultraFlags)
};

[[vk::binding(0, 0)]] ConstantBuffer<PresetCore> u_preset;
[[vk::binding(1, 0)]] ConstantBuffer<TileCfg> u_tile;
[[vk::binding(2, 0)]] StructuredBuffer<float> u_ultra; // Optional Ultra HARM + ATOM extension (dummy 16f in Classic)
[[vk::binding(3, 0)]] RWStructuredBuffer<float> outH;
[[vk::binding(4, 0)]] RWStructuredBuffer<uint> outAlbR0;
[[vk::binding(5, 0)]] RWStructuredBuffer<uint> outAlbR1;
[[vk::binding(6, 0)]] RWStructuredBuffer<uint> outExtra;

float p_f32(uint idx) {
    return u_preset.data[idx >> 2u][idx & 3u];
}

int4 p_lat(uint k) {
    float4 v = u_preset.data[4u + k];
    return int4(int(round(v.x)), int(round(v.y)), int(round(v.z)), int(round(v.w)));
}

float nyq_w(float freq, float fullSz) {
    float fs = max(fullSz, 1.0);
    return 1.0 - smoothstep(0.24 * fs, 0.46 * fs, freq);
}

struct ScafOut {
    float height;
    float3 alb_lin;
    float rough;
    float cav_hint;
    float wet_hint;
    float groove_mask;
    float frac_mask;
};

ScafOut eval_universal_stage1(float2 uv, float fullSz, uint seedOff, uint unb) {
    uint seed = uint(max(p_f32(2u), 1.0)) + seedOff;
    float h_px = 1.0 / fullSz;
    float aa = 1.20 * h_px;

    // Shared multi-scale periodic domain warp
    float3 n0 = t2_noise_grad(uv, p_lat(0u), seed + 11u, unb);
    float3 n1 = t2_noise_grad(uv, p_lat(1u), seed + 29u, unb);
    float3 n2 = t2_noise_grad(uv, p_lat(2u), seed + 53u, unb);
    float w_amp = p_f32(10u) * 0.015;
    float2 warp_off = w_amp * float2(0.60 * n0.x + 0.28 * n1.x + 0.12 * n2.x,
                                     0.60 * n1.x - 0.28 * n0.x + 0.12 * n2.x);
    float2 w_uv = uv + warp_off;

    // Base substrate OKLab + Roughness + Macro relief
    float3 lab_acc = float3(p_f32(576u), p_f32(577u), p_f32(578u));
    float rough_acc = clamp(p_f32(579u), 0.05, 0.98);
    float c_cos = p_f32(656u);
    float c_sin = p_f32(657u);

    float m3 = t2_pnoise(w_uv, p_lat(3u), seed + 101u, unb);
    float m4 = t2_pnoise(w_uv, p_lat(4u), seed + 137u, unb);
    float m5 = t2_pnoise(w_uv, p_lat(5u), seed + 173u, unb);
    float z_mac = 0.50 * m3 + 0.32 * m4 + 0.18 * m5;
    float rid1 = 1.0 - abs(m4);
    float rid2 = 1.0 - abs(m5);

    float h_acc = p_f32(572u) * z_mac
                + p_f32(573u) * (0.60 * (rid1 * rid1 - 0.45) + 0.40 * (rid2 - 0.50))
                + p_f32(574u) * tanh(2.2 * z_mac);

    // Optional broad strata bands
    float strata_amp = p_f32(575u);
    if (abs(strata_amp) > 1e-5) {
        float sf = max(round(p_f32(583u)), 1.0);
        float sdip = round(p_f32(585u));
        float ssharp = max(p_f32(584u), 0.5);
        float2 uvi = floor(uv);
        float2 uvf = uv - uvi;
        float bint = sf * uvi.y + sdip * uvi.x;
        float bcyc = sf * (uvf.y + warp_off.y) + sdip * (uvf.x + warp_off.x) + (bint - floor(bint)) + 0.30 * m3;
        h_acc += strata_amp * tanh(ssharp * sin(TWO_PI * bcyc));
    }

    lab_acc.x += p_f32(580u) * z_mac;
    lab_acc.y += p_f32(581u) * z_mac * c_cos;
    lab_acc.z += p_f32(581u) * z_mac * c_sin;
    rough_acc += p_f32(582u) * z_mac;

    float cav_hint = 0.0;
    float wet_hint = 0.0;
    float groove_mask = 0.0;
    float frac_mask = 0.0;
    float2 cell_uv_jump = float2(0.0, 0.0);
    float cell_rot90 = 0.0;

    // -------------------------------------------------------------------------
    // OPERATOR 1A: Generalized Warped Staggered-Bond & Laguerre/Voronoi Cells
    // -------------------------------------------------------------------------
    float cell_w = clamp(p_f32(64u), 0.0, 1.0);
    if (cell_w > 1e-4) {
        int4 Mb = int4(int(round(p_f32(65u))), int(round(p_f32(66u))),
                       int(round(p_f32(67u))), int(round(p_f32(68u))));
        if (Mb.x * Mb.w - Mb.y * Mb.z == 0) Mb = int4(6, 0, 0, 6);

        float bw_amp = p_f32(86u) * 0.015;
        float2 b_uv = uv + bw_amp * float2(n0.x + 0.45 * n1.x, n1.x - 0.45 * n0.x);
        LatCoord lcb = eval_lat_coord(b_uv, Mb);

        float stag_num = round(p_f32(69u));
        float stag_den = max(round(p_f32(70u)), 1.0);
        float stag_frac = stag_num / stag_den;
        float parquet90 = p_f32(71u) > 0.5 ? 1.0 : 0.0;
        float jit = clamp(p_f32(72u), 0.0, 0.92);
        float lp = clamp(p_f32(73u), 2.0, 12.0);
        float facet_amp = clamp(p_f32(74u), 0.0, 0.5);
        float rad_var = clamp(p_f32(87u), 0.0, 0.45);
        float aspect = clamp(p_f32(105u), 0.25, 4.0);

        // Apply row stagger in lattice cell coordinates (exact periodicity when Mb row is multiple of stag_den!)
        float row_shift = frac(float(lcb.cell.y) * stag_frac);
        float sx_f = lcb.frac.x + row_shift;
        int sx_carry = int(floor(sx_f));
        int2 c0 = int2(lcb.cell.x + sx_carry, lcb.cell.y);
        float2 f0 = float2(sx_f - floor(sx_f), lcb.frac.y);

        float d1 = 1e6;
        float d2 = 1e6;
        float4 best_h = float4(0.5, 0.5, 0.5, 0.5);
        float2 best_local = float2(0.0, 0.0);
        int2 best_cell = c0;

        for (int oy = -1; oy <= 1; oy++) {
            int row_y = lcb.cell.y + oy;
            float rshift_n = frac(float(row_y) * stag_frac);
            for (int ox = -1; ox <= 1; ox++) {
                // Convert staggered cell back to canonical lattice coordinates for periodic hashing
                int2 cand_stag = int2(c0.x + ox, row_y);
                float4 hc = hash4_adj_t2(cand_stag, Mb, seed + 211u, unb);
                float2 site = float2(float(ox) + 0.5 + jit * (hc.x - 0.5) - (rshift_n - row_shift),
                                     float(oy) + 0.5 + jit * (hc.y - 0.5));
                float2 delta = f0 - site;
                // Keep Voronoi search isotropic in cell coordinates so non-square grids (bricks/planks)
                // never distort into hexagons; apply metric `aspect` to box-wall edge distance below!
                float ax = abs(delta.x) + 1e-6;
                float ay = abs(delta.y) + 1e-6;
                float dm = max(ax, ay);
                float dn = min(ax, ay) / dm;
                float dist_lp = dm * pow(1.0 + pow(dn, lp), 1.0 / lp);
                float dist = dist_lp + facet_amp * (ax * ay) / max(dm, 1e-4) - rad_var * (hc.z - 0.5) * 0.35;
                if (dist < d1) {
                    d2 = d1;
                    d1 = dist;
                    best_h = hc;
                    best_local = delta;
                    best_cell = cand_stag;
                } else if (dist < d2) {
                    d2 = dist;
                }
            }
        }

        // Exact edge distance: Voronoi bisector for organic cells, smoothly blended with uniform-metric
        // rectangular box border for regular grids (uniform mortar width across wide bricks & tall planks!)
        float edge_vor = max(0.5 * (d2 - d1), 0.0);
        float box_dx = max(0.5 - abs(best_local.x), 0.0);
        float box_dy = max(0.5 - abs(best_local.y), 0.0);
        // aspect = clamp(nx_cells / ny_cells, 0.25, 4.0) -> converts both axes to uniform world UV thickness!
        float metric_dx = aspect <= 1.0 ? box_dx : (box_dx / aspect);
        float metric_dy = aspect <= 1.0 ? (box_dy * aspect) : box_dy;
        float edge_box = min(metric_dx, metric_dy);
        float reg_w = 1.0 - smoothstep(0.08, 0.32, jit);
        float edge_d = lerp(edge_vor, min(edge_vor, edge_box), reg_w);
        float gw_noise = 1.0 + p_f32(110u) * (0.6 * m4 + 0.4 * m5);
        float max_lat_f = max(length(float2(float(Mb.x), float(Mb.z))), length(float2(float(Mb.y), float(Mb.w))));
        float groove_w = max(p_f32(75u) * gw_noise, 1.5 * h_px * max(max_lat_f, 1.0));
        float bevel_w = max(p_f32(76u), 1e-4);
        float cell_aa = max(aa * max(max_lat_f, 1.0), 0.002);

        float gm = 1.0 - aa_step(edge_d - groove_w, cell_aa);
        float bev_t = clamp((edge_d - groove_w) / bevel_w, 0.0, 1.0);
        float dome_g = max(p_f32(79u), 0.35);
        float bev_s = quintic_smooth(bev_t);
        float bev_prof = (bev_s > 0.0 ? pow(bev_s, dome_g) : 0.0) + p_f32(109u) * sin(bev_t * PI) * 0.15;
        float h_cell = p_f32(104u)
                     - p_f32(77u) * gm
                     + p_f32(78u) * (bev_prof - 0.5) * (1.0 - gm)
                     + p_f32(80u) * (best_h.z - 0.5) * (1.0 - gm)
                     + p_f32(81u) * dot(best_local, (best_h.xy - 0.5)) * (1.0 - gm);

        // Per-cell material phase blend (3 KM/linear phases + mortar)
        float4 hb2 = hash4_adj_t2(best_cell, Mb, seed + 577u, unb);
        float3 c0_rgb = float3(p_f32(92u), p_f32(93u), p_f32(94u));
        float3 c1_rgb = float3(p_f32(96u), p_f32(97u), p_f32(98u));
        float3 c2_rgb = float3(p_f32(100u), p_f32(101u), p_f32(102u));
        float3 mort_rgb = float3(p_f32(88u), p_f32(89u), p_f32(90u));

        float p1 = clamp(p_f32(111u), 0.05, 0.95);
        float p2 = clamp(p_f32(112u), p1 + 0.02, 0.99);
        float w1 = smoothstep(p1 - 0.08, p1 + 0.08, best_h.w);
        float w2 = smoothstep(p2 - 0.08, p2 + 0.08, best_h.w);
        float3 cell_rgb = lerp(lerp(c0_rgb, c1_rgb, w1), c2_rgb, w2);
        float cell_rgh = lerp(lerp(p_f32(95u), p_f32(99u), w1), p_f32(103u), w2);

        float shade_j = 1.0 + p_f32(83u) * (hb2.x - 0.5) * 2.0;
        cell_rgb = clamp(cell_rgb * shade_j, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
        cell_rgh = clamp(cell_rgh + p_f32(84u) * (hb2.y - 0.5) * 2.0, 0.04, 0.98);

        float3 mixed_rgb = lerp(cell_rgb, mort_rgb, gm);
        float mixed_rgh = lerp(cell_rgh, clamp(p_f32(91u), 0.04, 0.98), gm);
        float3 mixed_lab = linear_to_oklab(mixed_rgb);

        h_acc += cell_w * h_cell;
        lab_acc = lerp(lab_acc, mixed_lab, cell_w);
        rough_acc = lerp(rough_acc, mixed_rgh, cell_w);
        groove_mask = gm * cell_w;
        cav_hint = max(cav_hint, groove_mask * clamp(p_f32(106u), 0.0, 1.0));
        wet_hint = max(wet_hint, groove_mask * clamp(p_f32(107u), 0.0, 1.0));

        // Discontinuous per-cell grain UV phase jump + optional checkerboard 90-deg rotation!
        cell_uv_jump = (hb2.zw - 0.5) * p_f32(82u) * (1.0 - gm);
        cell_rot90 = parquet90 * float((best_cell.x + best_cell.y) & 1);
    }

    // -------------------------------------------------------------------------
    // OPERATOR 1B: Phase-Locked Warped 2D Fourier-Gabor Harmonic & Weave Bank
    // -------------------------------------------------------------------------
    float2 u_h = w_uv + cell_uv_jump;
    if (cell_rot90 > 0.5) {
        u_h = float2(-u_h.y, u_h.x);
    }
    float2 uh_i = floor(u_h);
    float2 uh_f = u_h - uh_i;

    for (uint k = 0u; k < 16u; k++) {
        uint b = 128u + k * 8u;
        float mx = round(p_f32(b + 0u));
        float my = round(p_f32(b + 1u));
        float ah = p_f32(b + 4u);
        float al = p_f32(b + 5u);
        float ac = p_f32(b + 6u);
        float ar = p_f32(b + 7u);
        if (abs(ah) + abs(al) + abs(ac) + abs(ar) < 1e-6) continue;
        float freq = length(float2(mx, my));
        float nw = nyq_w(freq, fullSz);
        if (nw <= 1e-5) continue;
        float ph = p_f32(b + 2u);
        float kap = p_f32(b + 3u);
        float cyc_i = mx * uh_i.x + my * uh_i.y;
        float th = TWO_PI * (mx * uh_f.x + my * uh_f.y + (cyc_i - floor(cyc_i))) + ph;
        float g = abs(kap) > 0.08 ? tanh(kap * cos(th)) / tanh(abs(kap)) : cos(th);
        float gn = g * nw;
        h_acc += ah * gn;
        lab_acc.x += al * gn;
        lab_acc.y += ac * gn * c_cos;
        lab_acc.z += ac * gn * c_sin;
        rough_acc += ar * gn;
    }

    // Optional Ultra Harmonics (modes 16..63 stored at u_ultra[0..383])
    uint extraHarm = min(uint(round(max(p_f32(2146u), 0.0))), 48u);
    if ((u_tile.flags.w & 1u) != 0u && extraHarm > 0u) {
        for (uint k = 0u; k < extraHarm; k++) {
            uint b = k * 8u;
            float mx = round(u_ultra[b + 0u]);
            float my = round(u_ultra[b + 1u]);
            float ah = u_ultra[b + 4u];
            float al = u_ultra[b + 5u];
            float ac = u_ultra[b + 6u];
            float ar = u_ultra[b + 7u];
            if (abs(ah) + abs(al) + abs(ac) + abs(ar) < 1e-6) continue;
            float nw = nyq_w(length(float2(mx, my)), fullSz);
            if (nw <= 1e-5) continue;
            float ph = u_ultra[b + 2u];
            float kap = u_ultra[b + 3u];
            float cyc_i = mx * uh_i.x + my * uh_i.y;
            float th = TWO_PI * (mx * uh_f.x + my * uh_f.y + (cyc_i - floor(cyc_i))) + ph;
            float g = abs(kap) > 0.08 ? tanh(kap * cos(th)) / tanh(abs(kap)) : cos(th);
            float gn = g * nw;
            h_acc += ah * gn;
            lab_acc.x += al * gn;
            lab_acc.y += ac * gn * c_cos;
            lab_acc.z += ac * gn * c_sin;
            rough_acc += ar * gn;
        }
    }

    // -------------------------------------------------------------------------
    // OPERATOR 1C: Dictionary-Sampled Toroidal Point-Process Bent Atoms (O(1)/px)
    // 4 multi-scale rotated T^2 lattices (M[8..11]) x 6 Core prototypes (+ up to 18 Ultra/scale)
    // -------------------------------------------------------------------------
    uint extraAtomsTotal = min(uint(round(max(p_f32(2147u), 0.0))), 72u);
    uint extraPerScale = ((u_tile.flags.w & 2u) != 0u) ? (extraAtomsTotal / 4u) : 0u;
    uint ultraAtomBase = 384u; // after max 48 * 8 = 384 Ultra harmonic floats

    for (uint s = 0u; s < 4u; s++) {
        uint protoBaseCore = 256u + s * 6u * 12u;
        // Quick skip if scale has zero density across core prototypes
        float scaleDens = p_f32(protoBaseCore + 0u) + p_f32(protoBaseCore + 12u) + p_f32(protoBaseCore + 24u)
                        + p_f32(protoBaseCore + 36u) + p_f32(protoBaseCore + 48u) + p_f32(protoBaseCore + 60u);
        if (scaleDens < 1e-4 && extraPerScale == 0u) continue;

        int4 Ma = p_lat(8u + s);
        float latFreq = max(length(float2(float(Ma.x), float(Ma.z))), 1.0);
        float nw_a = nyq_w(latFreq * 1.5, fullSz);
        if (nw_a <= 1e-4) continue;

        LatCoord lca = eval_lat_coord(w_uv, Ma);
        uint nProtos = 6u + extraPerScale;

        for (int oy = -1; oy <= 1; oy++) {
            for (int ox = -1; ox <= 1; ox++) {
                int2 cell = lca.cell + int2(ox, oy);
                float4 ha = hash4_adj_t2(cell, Ma, seed + 701u + s * 197u, unb);
                uint pIdx = min(uint(floor(ha.w * float(nProtos))), nProtos - 1u);

                float dens, invW, invL, bend, sharpK, angMu, angSpr, dH_sym, dH_step, dL, dC, dR;
                if (pIdx < 6u) {
                    uint pb = protoBaseCore + pIdx * 12u;
                    dens    = p_f32(pb + 0u);
                    invW    = p_f32(pb + 1u);
                    invL    = p_f32(pb + 2u);
                    bend    = p_f32(pb + 3u);
                    sharpK  = p_f32(pb + 4u);
                    angMu   = p_f32(pb + 5u);
                    angSpr  = p_f32(pb + 6u);
                    dH_sym  = p_f32(pb + 7u);
                    dH_step = p_f32(pb + 8u);
                    dL      = p_f32(pb + 9u);
                    dC      = p_f32(pb + 10u);
                    dR      = p_f32(pb + 11u);
                } else {
                    uint ep = s * extraPerScale + (pIdx - 6u);
                    uint pb = ultraAtomBase + ep * 12u;
                    dens    = u_ultra[pb + 0u];
                    invW    = u_ultra[pb + 1u];
                    invL    = u_ultra[pb + 2u];
                    bend    = u_ultra[pb + 3u];
                    sharpK  = u_ultra[pb + 4u];
                    angMu   = u_ultra[pb + 5u];
                    angSpr  = u_ultra[pb + 6u];
                    dH_sym  = u_ultra[pb + 7u];
                    dH_step = u_ultra[pb + 8u];
                    dL      = u_ultra[pb + 9u];
                    dC      = u_ultra[pb + 10u];
                    dR      = u_ultra[pb + 11u];
                }

                if (ha.z > clamp(dens, 0.0, 1.0)) continue;
                float4 hb = hash4_adj_t2(cell, Ma, seed + 919u + s * 223u, unb);
                float2 dcell = float2(float(ox) + 0.15 + 0.70 * ha.x - lca.frac.x,
                                      float(oy) + 0.15 + 0.70 * ha.y - lca.frac.y);
                float ang = angMu + (hb.x - 0.5) * angSpr;
                float ca = cos(ang);
                float sa = sin(ang);
                float scaleJit = 0.80 + 0.40 * hb.y;
                float v = (ca * dcell.y - sa * dcell.x) * (invL / scaleJit);
                float u = (ca * dcell.x + sa * dcell.y - bend * min(v * v, 4.0)) * (invW / scaleJit);
                float r2 = u * u + v * v;
                float e = sharpK * (r2 - 1.0);
                if (r2 > 4.0 && e > 12.0) continue;

                float m = (1.0 / (1.0 + exp(min(e, 40.0)))) * nw_a;
                float f = max(0.0, 1.0 - r2 * 0.25);
                float f4 = f * f * f * f;
                float step_term = dH_step * tanh(min(sharpK * abs(u), 16.0)) * (u >= 0.0 ? 1.0 : -1.0) * f4 * nw_a;
                h_acc += m * dH_sym + step_term;
                lab_acc.x += m * dL;
                lab_acc.y += m * dC * c_cos;
                lab_acc.z += m * dC * c_sin;
                rough_acc += m * dR;
                if (dH_sym < -0.002) cav_hint = max(cav_hint, m * clamp(-dH_sym * 12.0, 0.0, 0.55));
            }
        }
    }

    // -------------------------------------------------------------------------
    // OPERATOR 1D: Singularity-Free Stress-Relieved Fracture & Raised-Vein Network
    // -------------------------------------------------------------------------
    float frac_w = clamp(p_f32(544u), 0.0, 1.0);
    if (frac_w > 1e-4) {
        float vsign = p_f32(545u) >= 0.0 ? 1.0 : -1.0; // -1 = crack, +1 = raised/infilled vein
        float f1 = max(round(p_f32(546u)), 1.0);
        float f2 = max(p_f32(547u), 1.0);
        float f3 = max(p_f32(548u), 1.0);
        float w1 = max(p_f32(549u), 1.5 * h_px);
        float w2 = max(p_f32(550u), 1.2 * h_px);
        float w3 = max(p_f32(551u), 1.0 * h_px);
        float d1_dep = p_f32(552u);
        float d2_dep = p_f32(553u);
        float d3_dep = p_f32(554u);
        float l_sig2 = max(p_f32(555u), 1e-4);
        float l_sig3 = max(p_f32(556u), 1e-4);
        float beta_sig = clamp(p_f32(557u), 0.80, 1.0);
        float tau_min = clamp(p_f32(558u), 0.12, 0.50);
        float fw_amp = p_f32(560u);

        float2 uvi = floor(uv);
        float2 uvf = uv - uvi;
        float warp1 = fw_amp * (0.055 * n0.x + 0.018 * n1.x);
        float2 dwarp1 = fw_amp * (0.055 * n0.yz + 0.018 * n1.yz);

        // Primary direction quantized onto integer wavevector for exact T^2 periodicity
        float ang1 = p_f32(559u) * (PI / 180.0);
        float2 k1 = float2(round(f1 * cos(ang1)), round(f1 * sin(ang1)));
        if (abs(k1.x) + abs(k1.y) < 1.0) k1 = float2(f1, 0.0);
        float f1_eff = max(length(k1), 1.0);
        float k1_int = dot(k1, uvi);
        float phi1_f = dot(k1, uvf) + (k1_int - floor(k1_int)) + f1_eff * warp1;
        float2 g1_raw = k1 + f1_eff * dwarp1;
        float g1_len = max(length(g1_raw), 0.25);
        int g1_mod = gcd_i32(int(k1.x), int(k1.y));
        int b1_i = pmod_i32(int(floor(k1_int)) + int(floor(phi1_f)), max(g1_mod, 1));
        float fr1 = phi1_f - floor(phi1_f);
        float sgn1 = fr1 >= 0.5 ? 1.0 : -1.0;
        float u1 = abs(fr1 - 0.5) / g1_len;
        // +sgn1 ensures g1_hat === +grad(u1)/||grad(u1)|| -> orthogonal 90-deg T-junction arrest!
        float2 g1_hat = safe_norm2(g1_raw * sgn1, float2(1.0, 0.0));
        float2 t1_hat = float2(-g1_hat.y, g1_hat.x);

        // Gen 2: stress-relieved orthogonal cross-joints
        float4 hb1 = hash4_u32(uint(b1_i), 17u, seed + 311u);
        float ang2 = hb1.x * PI;
        float2 k2 = float2(round(f2 * cos(ang2)), round(f2 * sin(ang2)));
        if (abs(k2.x) + abs(k2.y) < 1.0) k2 = float2(0.0, max(round(f2), 1.0));
        float f2_eff = max(length(k2), 1.0);
        float3 m4g = t2_noise_grad(w_uv, p_lat(4u), seed + 137u, unb);
        float2 grad2_inf = k2 / f2_eff + 0.025 * m4g.yz;
        float psi_sig2 = l_sig2 * (1.0 - exp(-u1 / l_sig2));
        float proj2 = dot(grad2_inf, g1_hat);
        float2 grad2 = grad2_inf - beta_sig * proj2 * exp(-u1 / l_sig2) * g1_hat;
        float tau2 = abs(dot(grad2_inf, t1_hat));
        float sh2 = lerp(quintic_smooth((tau2 - 0.12) / max(tau_min, 0.15)), 1.0, 1.0 - exp(-u1 / l_sig2));
        float k2_int = dot(k2, uvi);
        float p2_f = dot(k2, uvf) + (k2_int - floor(k2_int)) + f2_eff * (hb1.y + 0.025 * m4g.x - beta_sig * proj2 * psi_sig2);
        int g2_mod = gcd_i32(int(k2.x), int(k2.y));
        int b2_i = pmod_i32(int(floor(k2_int)) + int(floor(p2_f)), max(g2_mod, 1)) ^ (b1_i * 73856093);
        float fr2 = p2_f - floor(p2_f);
        float sgn2 = fr2 >= 0.5 ? 1.0 : -1.0;
        float u2 = abs(fr2 - 0.5) / max(f2_eff * length(grad2), 0.25);
        float2 g2_hat = safe_norm2(grad2 * sgn2, t1_hat);

        // Smooth harmonic multi-wall distance u12
        float u12 = harmonic_wall_dist(u1, u2);
        float2 g12_hat = safe_norm2(u2 * (u2 * u2 + 1e-8) * g1_hat + u1 * (u1 * u1 + 1e-8) * g2_hat, g1_hat);
        float2 t12_hat = float2(-g12_hat.y, g12_hat.x);

        // Gen 3 micro-fissures / branching veins
        float3 dend3 = t2_noise_grad(uv, p_lat(6u), seed + 409u, unb);
        float4 hb2 = hash4_u32(uint(b2_i & 0xFFFF), uint((b2_i >> 16) & 0xFFFF), seed + 617u);
        float ang3 = hb2.x * PI;
        float2 k3 = float2(round(f3 * cos(ang3)), round(f3 * sin(ang3)));
        if (abs(k3.x) + abs(k3.y) < 1.0) k3 = float2(max(round(f3), 1.0), 0.0);
        float f3_eff = max(length(k3), 1.0);
        float da3 = p_f32(570u);
        float2 grad3_inf = k3 / f3_eff + da3 * dend3.yz;
        float psi_sig3 = l_sig3 * (1.0 - exp(-u12 / l_sig3));
        float proj3 = dot(grad3_inf, g12_hat);
        float2 grad3 = grad3_inf - beta_sig * proj3 * exp(-u12 / l_sig3) * g12_hat;
        float tau3 = abs(dot(grad3_inf, t12_hat));
        float sh3 = lerp(quintic_smooth((tau3 - 0.12) / max(tau_min, 0.15)), 1.0, 1.0 - exp(-u12 / l_sig3));
        float k3_int = dot(k3, uvi);
        float p3_f = dot(k3, uvf) + (k3_int - floor(k3_int)) + f3_eff * (hb2.y + da3 * dend3.x - beta_sig * proj3 * psi_sig3);
        float u3 = abs((p3_f - floor(p3_f)) - 0.5) / max(f3_eff * length(grad3), 0.25);

        float brk_th = clamp(p_f32(569u), 0.0, 1.0);
        float brk = smoothstep(brk_th - 0.30, brk_th + 0.30, 0.55 + 0.55 * m3 + 0.45 * m4);
        float clip1 = aa_step(u1 - 0.5 * w1, aa);
        float clip2 = clip1 * aa_step(u2 - 0.5 * w2, aa);
        float c1 = (1.0 - aa_step(u1 - 0.5 * w1, aa)) * brk;
        float c2 = (1.0 - aa_step(u2 - 0.5 * w2, aa)) * clip1 * sh2 * brk;
        float c3 = (1.0 - aa_step(u3 - 0.5 * w3, aa)) * clip2 * sh3 * brk;

        float bev_w = max(p_f32(561u), 2.5 * h_px);
        float bev = (1.0 - quintic_smooth(u1 / bev_w)) * 0.35 * brk + (1.0 - quintic_smooth(u2 / bev_w)) * 0.22 * clip1 * brk;
        float h_fr = vsign * ((d1_dep * c1 + d2_dep * c2 + d3_dep * c3) + 0.22 * d1_dep * bev)
                   + p_f32(562u) * (hb2.z - 0.5) * clip1
                   + p_f32(563u) * ((hb2.w - 0.5) * (fr1 - 0.5) + (hb1.z - 0.5) * (fr2 - 0.5));

        float f_tot = clamp(c1 + 0.85 * c2 + 0.70 * c3, 0.0, 1.0) * frac_w;
        float3 infill_lab = linear_to_oklab(float3(p_f32(564u), p_f32(565u), p_f32(566u)));
        float in_blend = clamp(p_f32(568u), 0.0, 1.0) * f_tot;

        h_acc += frac_w * h_fr;
        lab_acc = lerp(lab_acc, infill_lab, in_blend);
        rough_acc = lerp(rough_acc, clamp(p_f32(567u), 0.04, 0.98), in_blend);
        frac_mask = f_tot;
        if (vsign < 0.0) {
            cav_hint = max(cav_hint, f_tot * clamp(p_f32(571u), 0.0, 1.0));
            wet_hint = max(wet_hint, f_tot * 0.55);
        }
    }

    ScafOut outS;
    outS.height = h_acc;
    outS.alb_lin = oklab_to_linear(float3(clamp(lab_acc.x, 0.01, 0.99),
                                          clamp(lab_acc.y, -0.38, 0.38),
                                          clamp(lab_acc.z, -0.38, 0.38)));
    outS.rough = clamp(rough_acc, 0.045, 0.98);
    outS.cav_hint = clamp(cav_hint, 0.0, 1.0);
    outS.wet_hint = clamp(wet_hint, 0.0, 1.0);
    outS.groove_mask = clamp(groove_mask, 0.0, 1.0);
    outS.frac_mask = clamp(frac_mask, 0.0, 1.0);
    return outS;
}

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_stage1_universal(uint3 gid : SV_DispatchThreadID) {
    uint tileW = uint(u_tile.origin.z);
    if (gid.x >= tileW || gid.y >= tileW) return;
    int fullSz = u_tile.origin.w;
    uint unb = (u_tile.flags.z != 0u || p_f32(14u) > 0.5) ? 1u : 0u;
    float2 uv;
    if (unb != 0u) {
        uv = (float2(float(u_tile.origin.x + int(gid.x)), float(u_tile.origin.y + int(gid.y))) + 0.5) / float(fullSz);
    } else {
        uv = (float2(float(pmod_i32(u_tile.origin.x + int(gid.x), fullSz)),
                     float(pmod_i32(u_tile.origin.y + int(gid.y), fullSz))) + 0.5) / float(fullSz);
    }

    ScafOut s = eval_universal_stage1(uv, float(fullSz), u_tile.flags.x, unb);
    float h_amp = max(p_f32(4u), 1e-4);
    float px_sc = max(p_f32(2151u), 0.05) * float(fullSz);
    uint idx = gid.y * tileW + gid.x;
    outH[idx] = s.height * h_amp * px_sc;
    if (u_tile.flags.y == 0u) {
        outAlbR0[idx] = pack2f16(float2(s.alb_lin.x, s.alb_lin.y));
        outAlbR1[idx] = pack2f16(float2(s.alb_lin.z, s.rough));
        // Pack (cav_hint, wet_hint) in low/high f16 AND encode groove/frac masks in upper bits via outExtra?
        // Keep exact f16 pair (cav_hint, max(groove, frac)) in outExtra so Stage 2 morphology + Stage 5 AO share it cleanly!
        outExtra[idx] = pack2f16(float2(s.cav_hint, max(s.groove_mask, s.frac_mask)));
    }
}

// Diagnostic: Unwrapped U/V/UV unit shifts (NO fract()!) + one-sided edge limits + analytic vs central-FD gradient!
[shader("compute")]
[numthreads(64, 1, 1)]
void cs_diag_grad_wrap(uint3 gid : SV_DispatchThreadID) {
    if (gid.x >= 1024u) return;
    uint ix = gid.x % 32u;
    uint iy = gid.x / 32u;
    float u = (float((ix * 127u + 19u) & 4095u) + 0.5) / 4096.0;
    float v = (float((iy * 127u + 37u) & 4095u) + 0.5) / 4096.0;
    float2 uv = float2(u, v);
    float fullSz = float(max(u_tile.origin.w, 1024));
    uint seed = uint(max(p_f32(2u), 1.0));

    ScafOut s0  = eval_universal_stage1(uv, fullSz, 0u, 0u);
    ScafOut sU  = eval_universal_stage1(float2(u + 1.0, v), fullSz, 0u, 0u);
    ScafOut sV  = eval_universal_stage1(float2(u, v + 1.0), fullSz, 0u, 0u);
    ScafOut sUV = eval_universal_stage1(float2(u + 1.0, v + 1.0), fullSz, 0u, 0u);

    float errU  = max(abs(sU.height - s0.height),  max(length(sU.alb_lin - s0.alb_lin),  abs(sU.rough - s0.rough)));
    float errV  = max(abs(sV.height - s0.height),  max(length(sV.alb_lin - s0.alb_lin),  abs(sV.rough - s0.rough)));
    float errUV = max(abs(sUV.height - s0.height), max(length(sUV.alb_lin - s0.alb_lin), abs(sUV.rough - s0.rough)));

    uint latIdx = gid.x % 12u;
    int4 M = p_lat(latIdx);
    float eps = 0.00002;
    float3 a0 = t2_noise_grad(uv, M, seed + 11u + latIdx * 17u, 0u);
    float3 aU = t2_noise_grad(float2(u + 1.0, v), M, seed + 11u + latIdx * 17u, 0u);
    float3 aV = t2_noise_grad(float2(u, v + 1.0), M, seed + 11u + latIdx * 17u, 0u);

    float eLim = 0.00001;
    float edgeLo = t2_noise_grad(float2(eLim, v), M, seed + 11u + latIdx * 17u, 0u).x;
    float edgeHi = t2_noise_grad(float2(1.0 - eLim, v), M, seed + 11u + latIdx * 17u, 0u).x;
    float edgeErr = abs(edgeHi - edgeLo);

    float hpx = t2_noise_grad(float2(u + eps, v), M, seed + 11u + latIdx * 17u, 0u).x;
    float hmx = t2_noise_grad(float2(u - eps, v), M, seed + 11u + latIdx * 17u, 0u).x;
    float hpy = t2_noise_grad(float2(u, v + eps), M, seed + 11u + latIdx * 17u, 0u).x;
    float hmy = t2_noise_grad(float2(u, v - eps), M, seed + 11u + latIdx * 17u, 0u).x;
    float2 gfd = float2((hpx - hmx) / (2.0 * eps), (hpy - hmy) / (2.0 * eps));
    float relGradErr = length(a0.yz - gfd) / max(1e-2, max(length(a0.yz), length(gfd)));

    outH[gid.x * 8u + 0u] = max(errU, abs(aU.x - a0.x));
    outH[gid.x * 8u + 1u] = max(errV, abs(aV.x - a0.x));
    outH[gid.x * 8u + 2u] = errUV;
    outH[gid.x * 8u + 3u] = edgeErr;
    outH[gid.x * 8u + 4u] = relGradErr;
    outH[gid.x * 8u + 5u] = a0.y;
    outH[gid.x * 8u + 6u] = a0.z;
    outH[gid.x * 8u + 7u] = s0.height;
}

// Diagnostic: Exact V == 0 & endpoint cavity check (reads 8 floats/case from u_ultra, writes 4 floats/case to outH)
[shader("compute")]
[numthreads(64, 1, 1)]
void cs_diag_cavity(uint3 gid : SV_DispatchThreadID) {
    uint i = gid.x;
    if (i >= 128u) return;
    float3 rho = float3(u_ultra[i * 8u + 0u], u_ultra[i * 8u + 1u], u_ultra[i * 8u + 2u]);
    float V    = u_ultra[i * 8u + 3u];
    float beta = u_ultra[i * 8u + 4u];
    float4 res = pack_multibounce_cavity(rho, V, beta);
    outH[i * 4u + 0u] = res.x;
    outH[i * 4u + 1u] = res.y;
    outH[i * 4u + 2u] = res.z;
    outH[i * 4u + 3u] = res.w;
}
