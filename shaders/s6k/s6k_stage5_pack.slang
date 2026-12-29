// Synth-6K v2 Module E2: Stage 5 Physical Optics + 2/3-Pass 7D Decoupled-AO FOBI-OT
// + Radial Normal Disk (<= 0.96) + Exact Multi-Bounce Cavity Pack.
// - Supports both standard 1024^2 quadrants AND 1032^2 aproned tiles for Mode-Q Virtual Cache!
// - 7 storage buffers (incl. optional Ultra Pass-3 OT), 2 write-only rgba8unorm storage textures.

#include "s6k_common.slang"

struct PackCfg {
    int4 origin;  // (originX, originY, tileW, fullSz)
    uint4 params; // (outW, srcStartInTile, weathW, ultraOtFlag)
    uint4 dstOrg; // (dstX, dstY, globalOriginX_for_weath, globalOriginY_for_weath)
};

[[vk::binding(0, 0)]] ConstantBuffer<PresetCore> u_preset;
[[vk::binding(1, 0)]] ConstantBuffer<PackCfg> u_pk;
[[vk::binding(2, 0)]] StructuredBuffer<float> tileH;
[[vk::binding(3, 0)]] StructuredBuffer<uint> tileAlbR0;
[[vk::binding(4, 0)]] StructuredBuffer<uint> tileAlbR1;
[[vk::binding(5, 0)]] StructuredBuffer<uint> tileExtra;
[[vk::binding(6, 0)]] StructuredBuffer<uint> tileAoVar;
[[vk::binding(7, 0)]] StructuredBuffer<uint2> coarseWeath;
[[vk::binding(8, 0)]] StructuredBuffer<float> u_ultraOt3; // Optional Pass-3 OT: [U3 (49), knots3 (7*64=448)]
[[vk::binding(9, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> dstAlbedoRough;
[[vk::binding(10, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> dstNormalAoHeight;

float p_f32(uint idx) {
    return u_preset.data[idx >> 2u][idx & 3u];
}

float eval_ot_knot48(uint base, float u01) {
    float t = clamp(u01, 0.0, 1.0) * 47.0;
    uint i0 = min(uint(floor(t)), 46u);
    float f = t - float(i0);
    return lerp(p_f32(base + i0), p_f32(base + i0 + 1u), f);
}

float eval_ot_knot64_ultra(uint base, float u01) {
    float t = clamp(u01, 0.0, 1.0) * 63.0;
    uint i0 = min(uint(floor(t)), 62u);
    float f = t - float(i0);
    return lerp(u_ultraOt3[base + i0], u_ultraOt3[base + i0 + 1u], f);
}

void mat7_mul_core(uint base, inout float x[7], out float y[7]) {
    for (uint r = 0u; r < 7u; r++) {
        float acc = 0.0;
        uint row = base + r * 7u;
        for (uint c = 0u; c < 7u; c++) acc += p_f32(row + c) * x[c];
        y[r] = acc;
    }
}

void mat7_mulT_core(uint base, inout float x[7], out float y[7]) {
    for (uint r = 0u; r < 7u; r++) {
        float acc = 0.0;
        for (uint c = 0u; c < 7u; c++) acc += p_f32(base + c * 7u + r) * x[c];
        y[r] = acc;
    }
}

void mat7_mul_ultra(uint base, inout float x[7], out float y[7]) {
    for (uint r = 0u; r < 7u; r++) {
        float acc = 0.0;
        uint row = base + r * 7u;
        for (uint c = 0u; c < 7u; c++) acc += u_ultraOt3[row + c] * x[c];
        y[r] = acc;
    }
}

void mat7_mulT_ultra(uint base, inout float x[7], out float y[7]) {
    for (uint r = 0u; r < 7u; r++) {
        float acc = 0.0;
        for (uint c = 0u; c < 7u; c++) acc += u_ultraOt3[base + c * 7u + r] * x[c];
        y[r] = acc;
    }
}

struct PrePackPbr {
    float3 rho_phys;
    float rough;
    float2 nxy;
    float V_sky;
    float h_pack;
};

PrePackPbr eval_prepack_texel(uint2 gid_xy) {
    uint srcStart = u_pk.params.y;
    uint tileW = uint(u_pk.origin.z);
    int fullSzI = u_pk.origin.w;
    float fullSz = float(fullSzI);
    bool wrap = (srcStart == 0u && u_pk.params.x == tileW);

    uint tx = srcStart + gid_xy.x;
    uint ty = srcStart + gid_xy.y;
    uint idx = ty * tileW + tx;

    float hc = tileH[idx];
    float2 ar0 = unpack2f16(tileAlbR0[idx]);
    float2 ar1 = unpack2f16(tileAlbR1[idx]);
    float2 ext = unpack2f16(tileExtra[idx]);

    uint xm = wrap ? ((tx + tileW - 1u) % tileW) : (tx - 1u);
    uint xp = wrap ? ((tx + 1u) % tileW)         : (tx + 1u);
    uint ym = wrap ? ((ty + tileW - 1u) % tileW) : (ty - 1u);
    uint yp = wrap ? ((ty + 1u) % tileW)         : (ty + 1u);

    float h_ul = tileH[ym * tileW + xm]; float h_u = tileH[ym * tileW + tx]; float h_ur = tileH[ym * tileW + xp];
    float h_l  = tileH[ty * tileW + xm];                                     float h_r  = tileH[ty * tileW + xp];
    float h_dl = tileH[yp * tileW + xm]; float h_d = tileH[yp * tileW + tx]; float h_dr = tileH[yp * tileW + xp];

    float slope_sc = max(p_f32(5u), 0.005);
    float hx = ((3.0 * h_ur + 10.0 * h_r + 3.0 * h_dr) - (3.0 * h_ul + 10.0 * h_l + 3.0 * h_dl)) * (1.0 / 32.0) * slope_sc;
    float hy = ((3.0 * h_dl + 10.0 * h_d + 3.0 * h_dr) - (3.0 * h_ul + 10.0 * h_u + 3.0 * h_ur)) * (1.0 / 32.0) * slope_sc;
    float nz_floor = clamp(p_f32(1226u), 0.28, 0.95);
    float3 n_vec = normalize(float3(-hx, +hy, max(1.0, nz_floor)));

    // 3x3 height-bilateral AO filter
    float sig_h = max(p_f32(1229u), 0.005);
    float inv_2sh2 = 1.0 / (2.0 * sig_h * sig_h);
    float2 v_num = float2(0.0, 0.0);
    float v_den = 0.0;
    for (int oy = -1; oy <= 1; oy++) {
        uint sy = wrap ? ((ty + tileW + uint(oy)) % tileW) : uint(int(ty) + oy);
        for (int ox = -1; ox <= 1; ox++) {
            uint sx = wrap ? ((tx + tileW + uint(ox)) % tileW) : uint(int(tx) + ox);
            uint sIdx = sy * tileW + sx;
            float dh = tileH[sIdx] - hc;
            float w_b = exp(-(dh * dh) * inv_2sh2);
            v_num += w_b * unpack2f16(tileAoVar[sIdx]);
            v_den += w_b;
        }
    }
    float2 ao_bilat = v_num / max(v_den, 1e-6);
    float V_sky = clamp(ao_bilat.x * (1.0 - clamp(p_f32(1225u), 0.0, 1.0) * ext.x), 0.0, 1.0);

    // Bilinear global weathering PDE lookup (exact toroidal wrapping across aproned tiles!)
    uint cW = u_pk.params.z;
    uint cm = cW - 1u;
    int gx = pmod_i32(u_pk.origin.x + int(tx), fullSzI);
    int gy = pmod_i32(u_pk.origin.y + int(ty), fullSzI);
    float fx = ((float(gx) + 0.5) / fullSz) * float(cW) - 0.5;
    float fy = ((float(gy) + 0.5) / fullSz) * float(cW) - 0.5;
    uint cx0 = uint(pmod_i32(int(floor(fx)), int(cW)));
    uint cy0 = uint(pmod_i32(int(floor(fy)), int(cW)));
    uint cx1 = (cx0 + 1u) & cm;
    uint cy1 = (cy0 + 1u) & cm;
    float2 ft = float2(fx - floor(fx), fy - floor(fy));

    uint2 s00 = coarseWeath[cy0 * cW + cx0]; uint2 s10 = coarseWeath[cy0 * cW + cx1];
    uint2 s01 = coarseWeath[cy1 * cW + cx0]; uint2 s11 = coarseWeath[cy1 * cW + cx1];
    float2 wc = lerp(lerp(unpack2f16(s00.x), unpack2f16(s10.x), ft.x),
                     lerp(unpack2f16(s01.x), unpack2f16(s11.x), ft.x), ft.y);
    float2 bt = lerp(lerp(unpack2f16(s00.y), unpack2f16(s10.y), ft.x),
                     lerp(unpack2f16(s01.y), unpack2f16(s11.y), ft.x), ft.y);

    // Kubelka-Munk weathering coating
    float3 rho_dry = clamp(float3(ar0.x, ar0.y, ar1.x), float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
    float3 coat_Kc = float3(p_f32(1208u), p_f32(1209u), p_f32(1210u));
    float3 coat_Sc = float3(p_f32(1211u), p_f32(1212u), p_f32(1213u));
    float coat_d = max(p_f32(1214u), 0.0) * clamp(0.45 * wc.y + 0.55 * bt.x, 0.0, 1.0);
    rho_dry = km_coating(rho_dry, coat_Kc, coat_Sc, coat_d);

    // Nonlinear Lekner-Dorf wetness + LEAN curvature roughness + meniscus flattening
    float W_loc = clamp(p_f32(8u) * (0.65 + 0.35 * wc.x + 0.25 * ext.y), 0.0, 1.0);
    float3 rho_phys = lekner_dorf_wet(rho_dry, W_loc, p_f32(1216u), p_f32(1217u),
                                      float3(p_f32(1218u), p_f32(1219u), p_f32(1220u)), p_f32(9u));

    float r0_base = clamp(ar1.y + coat_d * (p_f32(1215u) - ar1.y), 0.045, 0.98);
    float alpha0 = r0_base * r0_base;
    float alpha_eff = sqrt(clamp(alpha0 * alpha0 + 2.0 * max(p_f32(1224u), 0.0) * max(ao_bilat.y, 0.0),
                                 0.045 * 0.045 * 0.045 * 0.045, 0.99 * 0.99 * 0.99 * 0.99));
    float rough = clamp(sqrt(alpha_eff), 0.045, 0.98);

    float men_lvl = clamp(p_f32(1221u), 0.05, 1.0);
    float men_hi = max(min(men_lvl + 0.15, 1.0), men_lvl + 1e-4);
    float men_raw = smoothstep(men_lvl, men_hi, W_loc);
    float men_w = (men_lvl < 0.999 ? men_raw : (W_loc >= 1.0 ? 1.0 : 0.0)) * p_f32(1223u);
    rough = lerp(rough, clamp(p_f32(1222u), 0.06, 0.30), men_w);
    n_vec = normalize(lerp(n_vec, float3(0.0, 0.0, 1.0), men_w));

    // 2-Pass (Classic) or 3-Pass (Ultra) Decoupled-AO 7D Whitened-FOBI Optimal Transport
    float rad_lim = min(clamp(p_f32(1453u), 0.25, 0.96), 0.96);
    if (p_f32(12u) > 0.5) {
        float3 lab0 = linear_to_oklab(rho_phys);
        float x7[7] = { lab0.x, lab0.y, lab0.z, n_vec.x, n_vec.y, rough, V_sky };
        float xc[7];
        for (uint i = 0u; i < 7u; i++) xc[i] = x7[i] - p_f32(1232u + i);
        float z[7];
        mat7_mul_core(1248u, xc, z);

        float w_ot1 = clamp(p_f32(1246u), 0.0, 1.0);
        float w_ot2 = clamp(p_f32(1247u), 0.0, 1.0);
        if (w_ot1 > 0.001) {
            float s1[7];
            mat7_mulT_core(1346u, z, s1);
            float s1m[7];
            for (uint d = 0u; d < 7u; d++) s1m[d] = lerp(s1[d], eval_ot_knot48(1456u + d * 48u, gauss_cdf_f32(s1[d])), w_ot1);
            mat7_mul_core(1346u, s1m, z);
        }
        if (w_ot2 > 0.001) {
            float s2[7];
            mat7_mulT_core(1395u, z, s2);
            float s2m[7];
            for (uint d = 0u; d < 7u; d++) s2m[d] = lerp(s2[d], eval_ot_knot48(1792u + d * 48u, gauss_cdf_f32(s2[d])), w_ot2);
            mat7_mul_core(1395u, s2m, z);
        }
        float w_ot3 = clamp(p_f32(2149u), 0.0, 1.0);
        if (u_pk.params.w != 0u && w_ot3 > 0.001) {
            float s3[7];
            mat7_mulT_ultra(0u, z, s3);
            float s3m[7];
            for (uint d = 0u; d < 7u; d++) s3m[d] = lerp(s3[d], eval_ot_knot64_ultra(49u + d * 64u, gauss_cdf_f32(s3[d])), w_ot3);
            mat7_mul_ultra(0u, s3m, z);
        }

        float cal[7];
        mat7_mul_core(1297u, z, cal);
        float xo[7];
        for (uint i = 0u; i < 7u; i++) xo[i] = p_f32(1239u + i) + cal[i];

        float3 lab_c = float3(
            clamp(xo[0], max(p_f32(1444u), 0.0),  min(p_f32(1451u), 1.0)),
            clamp(xo[1], max(p_f32(1445u), -0.4), min(p_f32(1452u), 0.4)),
            clamp(xo[2], max(p_f32(1446u), -0.4), min(p_f32(1452u), 0.4))
        );
        rho_phys = oklab_to_linear(lab_c);
        float2 nxy_ot = clamp_normal_disk(float2(xo[3], xo[4]), rad_lim);
        float nz_c = sqrt(max(1.0 - dot(nxy_ot, nxy_ot), nz_floor * nz_floor));
        n_vec = normalize(float3(nxy_ot.x, nxy_ot.y, nz_c));
        rough = clamp(xo[5], max(p_f32(1449u), 0.045), min(p_f32(1454u), 0.98));
        V_sky = clamp(xo[6], max(p_f32(1450u), 0.0),   min(p_f32(1455u), 1.0));
    }

    float2 nxy_safe = clamp_normal_disk(n_vec.xy, 0.96);
    float px_sc = max(p_f32(2151u), 0.05) * fullSz;
    float h_bias = p_f32(1227u);
    float h_gain = max(p_f32(1228u), 0.05);
    float h_pack = clamp(h_bias + (hc / max(px_sc, 1.0)) * h_gain, 0.0, 1.0);

    PrePackPbr res;
    res.rho_phys = clamp(rho_phys, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
    res.rough = rough;
    res.nxy = nxy_safe;
    res.V_sky = V_sky;
    res.h_pack = h_pack;
    return res;
}

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_optics_ot_pack(uint3 gid : SV_DispatchThreadID) {
    uint outW = u_pk.params.x;
    if (gid.x >= outW || gid.y >= outW) return;
    PrePackPbr pp = eval_prepack_texel(gid.xy);
    float4 packed_cav = pack_multibounce_cavity(pp.rho_phys, pp.V_sky, p_f32(7u));
    float3 alb_srgb = linear_to_srgb(packed_cav.xyz);
    uint2 dstCoord = uint2(u_pk.dstOrg.x + gid.x, u_pk.dstOrg.y + gid.y);
    dstAlbedoRough.Store(dstCoord, float4(alb_srgb, pp.rough));
    dstNormalAoHeight.Store(dstCoord, float4(0.5 + 0.5 * pp.nxy.x, 0.5 + 0.5 * pp.nxy.y, packed_cav.w, pp.h_pack));
}
