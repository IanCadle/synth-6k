// Synth-6K v2 Module C1: Complex Hilbert Phase-Coherent Variance-Calibrated Kahane Cascade
// - Exact zero-mean parentULog -> uLogOut recursion with CPU-exact 6x6 sigma_eta & Lambda_2(V, c)
// - Complex cross-channel Height coherence rho_{c,H} in C locking both bumps (Re) and 90-deg slopes (Im)!
// - 5 storage buffers/stage, 0 B workgroup SRAM.

#include "s6k_common.slang"

struct CasCfg {
    uint4 dims;    // (W, fullW_or_fullSz, level_or_jGlob, ch)
    int4 origin;   // fine: (originX>>j, originY>>j, hasParent, seedOff); coarse: (hasParent, hasRef, seedOff, 0)
    float4 sigEta0;
    float4 sigEta1;
    float4 aScale0;
    float4 aScale1;
    float4 lam2_0;
    float4 lam2_1;
};

[[vk::binding(0, 0)]] ConstantBuffer<PresetCore> u_preset;
[[vk::binding(1, 0)]] ConstantBuffer<CasCfg> u_cas;
[[vk::binding(2, 0)]] StructuredBuffer<float> parentW;
[[vk::binding(3, 0)]] StructuredBuffer<float> refOrScafW; // ch=0: scafW; ch=1..3 fine: wavHeightBands[j-1]; coarse: ref ch
[[vk::binding(4, 0)]] StructuredBuffer<float> parentULog;
[[vk::binding(5, 0)]] RWStructuredBuffer<float> childW;
[[vk::binding(6, 0)]] RWStructuredBuffer<float> uLogOut;

float p_f32(uint idx) {
    return u_preset.data[idx >> 2u][idx & 3u];
}

float cas_sig_eta(uint l) { return l < 4u ? u_cas.sigEta0[l] : u_cas.sigEta1[l - 4u]; }
float cas_a_scale(uint l) { return l < 4u ? u_cas.aScale0[l] : u_cas.aScale1[l - 4u]; }
float cas_lam2(uint l)    { return l < 4u ? u_cas.lam2_0[l]  : u_cas.lam2_1[l - 4u]; }

// All stored RMS parameters (RMS_FINE, RMS_COARSE, RMS_J8) are in exact 4K (4096^2) Parseval units!
// For an inverse DTCWT on grid width `gridW`, exact Parseval conversion is `gridW / 4096.0` for all channels,
// plus an additional `fullSz / 4096.0` for Height (ch == 0) so physical slopes dH/dx are resolution-invariant!
float raw_4k_rms(uint ch, uint j_glob, uint l) {
    if (j_glob <= 3u) {
        uint base = ch == 0u ? 672u : (ch == 1u ? 720u : (ch == 2u ? 738u : 756u));
        return max(p_f32(base + (j_glob - 1u) * 6u + l), 0.0);
    }
    if (j_glob <= 7u) {
        return max(p_f32(1104u + ch * 24u + (j_glob - 4u) * 6u + l), 0.0);
    }
    if (j_glob == 8u) {
        float s8 = max(p_f32(1098u + ch), 0.0);
        uint base7 = 1104u + ch * 24u + 18u;
        float sumSq = 0.0;
        for (uint k = 0u; k < 6u; k++) {
            float sk = max(p_f32(base7 + k), 0.0);
            sumSq += sk * sk;
        }
        float sl7 = max(p_f32(base7 + l), 0.0);
        float w_dir = sumSq > 1e-10 ? sl7 * sqrt(6.0 / max(sumSq, 1e-12)) : 1.0;
        return s8 * w_dir;
    }
    return 0.0;
}

// Coarse 512^2 inverse DTCWT (gridW = 512 => Parseval ratio 512/4096 = 0.125)
float coarse_rms(uint ch, uint j_glob, uint l, float h_sc) {
    float s = raw_4k_rms(ch, j_glob, l) * 0.125;
    return ch == 0u ? s * h_sc : s;
}

// Fine fullSz inverse DTCWT (gridW = fullSz => Parseval ratio fullSz/4096 = h_sc)
float fine_rms(uint ch, uint j_glob, uint l, float h_sc) {
    float s = raw_4k_rms(ch, j_glob, l) * h_sc;
    return ch == 0u ? s * h_sc : s;
}

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_kahane_fine(uint3 gid : SV_DispatchThreadID) {
    uint W = u_cas.dims.x;
    if (gid.x >= W || gid.y >= W) return;
    uint fullW = u_cas.dims.y;
    uint level = u_cas.dims.z;
    uint ch = u_cas.dims.w; // 0 = Height, 1 = Luma, 2 = Chroma, 3 = Roughness
    uint seedOff = uint(max(u_cas.origin.w, 0));
    uint seed = uint(max(p_f32(2u), 1.0)) + seedOff + ch * 4099u + level * 997u;

    uint unb = p_f32(14u) > 0.5 ? 1u : 0u;
    uint gx = unb != 0u ? uint(u_cas.origin.x + int(gid.x) + 1048576) : uint(pmod_i32(u_cas.origin.x + int(gid.x), int(fullW)));
    uint gy = unb != 0u ? uint(u_cas.origin.y + int(gid.y) + 1048576) : uint(pmod_i32(u_cas.origin.y + int(gid.y), int(fullW)));
    uint idx = gid.y * W + gid.x;
    uint curLen = W * W;
    uint parW = max(W >> 1u, 1u);
    uint parLen = parW * parW;
    uint px = min(gid.x >> 1u, parW - 1u);
    uint py = min(gid.y >> 1u, parW - 1u);
    uint pIdx = py * parW + px;

    uint j0 = level - 1u;
    float alpha_cas = clamp(p_f32(664u + j0), 0.0, 1.0);
    float gamma_exp = clamp(p_f32(667u), 0.0, 1.0);
    float scaf_blend = clamp(p_f32(668u), 0.0, 1.0);
    uint fullSz = fullW << level;
    float h_res_scale = float(fullSz) * (1.0 / 4096.0);

    float pRe[6];
    float pIm[6];
    float pLogU[6];
    uint pgx = gx >> 1u;
    uint pgy = gy >> 1u;
    uint vSeed = uint(max(p_f32(2u), 1.0)) + seedOff + ch * 4099u + 4u * 997u;

    for (uint l = 0u; l < 6u; l++) {
        uint s_pair = l >> 1u;
        uint is_odd = l & 1u;
        if (u_cas.origin.z != 0) {
            uint baseP = s_pair * 4u * parLen;
            pRe[l] = parentW[baseP + (is_odd * 2u) * parLen + pIdx];
            pIm[l] = parentW[baseP + (is_odd * 2u + 1u) * parLen + pIdx];
            pLogU[l] = parentULog[l * parLen + pIdx];
        } else {
            uint baseS = s_pair * 4u * curLen;
            pRe[l] = refOrScafW[baseS + (is_odd * 2u) * curLen + idx];
            pIm[l] = refOrScafW[baseS + (is_odd * 2u + 1u) * curLen + idx];
            float v4 = clamp(p_f32(696u + 18u + l), 0.0, 2.2);
            float4 hz = hash4_u32(pgx, pgy, vSeed + l * 131u);
            pLogU[l] = sqrt(v4) * box_muller(hz.xy).x;
        }
    }

    uint j_shift = fullSz == 2048u ? 1u : (fullSz == 1024u ? 2u : 0u);
    uint j_glob = level + j_shift;

    for (uint l = 0u; l < 6u; l++) {
        float s_target = fine_rms(ch, j_glob, l, h_res_scale);
        float u_acc = alpha_cas * pLogU[l];
        uint dA_base = 882u + j0 * 36u + l * 6u;
        for (uint lp = 0u; lp < 6u; lp++) {
            u_acc += p_f32(dA_base + lp) * pLogU[lp];
        }
        u_acc *= cas_a_scale(l);

        float4 h_rng = hash4_u32(gx, gy, seed + l * 131u);
        float2 g2 = box_muller(h_rng.xy);
        float u_raw = u_acc + cas_sig_eta(l) * g2.x;
        uLogOut[l * curLen + idx] = u_raw;

        float u_clip = clamp(u_raw, -2.2, 2.2);
        float m_mag = s_target * exp(u_clip - cas_lam2(l));

        uint g_base = 990u + j0 * 36u + l * 6u;
        float gRe[3];
        float gIm[3];
        float gNorm2 = 0.0;
        for (uint d = 0u; d < 3u; d++) {
            gRe[d] = p_f32(g_base + d * 2u);
            gIm[d] = p_f32(g_base + d * 2u + 1u);
            gNorm2 += gRe[d] * gRe[d] + gIm[d] * gIm[d];
        }
        float gNorm = sqrt(max(gNorm2, 1e-14));
        float gScale = min(1.0, 0.995 / max(gNorm, 1e-7));
        float gCappedSq = min(gNorm2 * gScale * gScale, 0.995 * 0.995);
        float sigma_innov = sqrt(max(0.0, 1.0 - gCappedSq));

        float z_ang = h_rng.z * TWO_PI;
        float2 z_fb = float2(cos(z_ang), sin(z_ang));
        float2 V_ph = sigma_innov * z_fb;

        for (uint d = 0u; d < 3u; d++) {
            uint lp = (l + 5u + d) % 6u;
            float2 pz = float2(pRe[lp], pIm[lp]);
            float2 dp = double_phase(pz);
            float s_p = max(fine_rms(ch, min(j_glob + 1u, 8u), lp, h_res_scale), 1e-5);
            float w_m = clamp(pow(max(length(pz), 1e-7) / s_p, gamma_exp), 0.0, 2.5);
            float gr = gRe[d] * gScale;
            float gi = gIm[d] * gScale;
            V_ph += w_m * float2(gr * dp.x - gi * dp.y, gr * dp.y + gi * dp.x);
        }

        float2 syn_z = m_mag * safe_cunit(V_ph, z_fb);
        uint s_pair = l >> 1u;
        uint is_odd = l & 1u;
        uint baseC = s_pair * 4u * curLen;
        float2 out_z = syn_z;

        if (ch == 0u) {
            float2 sc_z = float2(refOrScafW[baseC + (is_odd * 2u) * curLen + idx],
                                 refOrScafW[baseC + (is_odd * 2u + 1u) * curLen + idx]);
            out_z = sc_z * scaf_blend + syn_z;
        } else {
            // Complex Hilbert phase-coherent coupling with synthesized fine Height subband w_{H,j,l}!
            float s_h = fine_rms(0u, j_glob, l, h_res_scale);
            if (s_h > 1e-6 && s_target > 1e-7) {
                uint rhoBase = (ch == 1u ? 774u : (ch == 2u ? 810u : 846u)) + (j0 * 6u + l) * 2u;
                float2 rho = float2(p_f32(rhoBase + 0u), p_f32(rhoBase + 1u));
                float rLen = length(rho);
                if (rLen > 0.94) rho *= (0.94 / rLen);
                float r2 = dot(rho, rho);
                float rOrth = sqrt(max(1.0 - r2, 0.0));
                float2 h_z = float2(refOrScafW[baseC + (is_odd * 2u) * curLen + idx],
                                    refOrScafW[baseC + (is_odd * 2u + 1u) * curLen + idx]);
                float2 rho_h = float2(rho.x * h_z.x - rho.y * h_z.y, rho.x * h_z.y + rho.y * h_z.x);
                out_z = (s_target / s_h) * rho_h + rOrth * syn_z;
            }
        }
        childW[baseC + (is_odd * 2u) * curLen + idx] = out_z.x;
        childW[baseC + (is_odd * 2u + 1u) * curLen + idx] = out_z.y;
    }
}

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_kahane_coarse(uint3 gid : SV_DispatchThreadID) {
    uint W = u_cas.dims.x;
    if (gid.x >= W || gid.y >= W) return;
    uint fullSz = u_cas.dims.y;
    uint j_glob = u_cas.dims.z;
    uint ch = u_cas.dims.w;
    uint idx = gid.y * W + gid.x;
    uint curLen = W * W;

    uint band_hi = 2048u >> (j_glob - 1u);
    if (band_hi > (fullSz >> 4u)) {
        for (uint l = 0u; l < 6u; l++) {
            uint baseC = (l >> 1u) * 4u * curLen;
            uint is_odd = l & 1u;
            childW[baseC + (is_odd * 2u) * curLen + idx] = 0.0;
            childW[baseC + (is_odd * 2u + 1u) * curLen + idx] = 0.0;
            uLogOut[l * curLen + idx] = 0.0;
        }
        return;
    }

    uint seedOff = uint(max(u_cas.origin.z, 0));
    uint seed = uint(max(p_f32(2u), 1.0)) + seedOff + 31337u + ch * 7919u + j_glob * 1013u;
    float h_sc = float(fullSz) * (1.0 / 4096.0);
    float alpha_cas = clamp(p_f32(663u), 0.0, 0.92);
    float gamma_exp = clamp(p_f32(667u), 0.0, 1.0);
    uint parW = max(W >> 1u, 1u);
    uint parLen = parW * parW;
    uint pIdx = min(gid.y >> 1u, parW - 1u) * parW + min(gid.x >> 1u, parW - 1u);

    float2 g_mac = float2(p_f32(658u), p_f32(659u));
    float g_len = length(g_mac);
    if (g_len > 0.95) g_mac *= (0.95 / g_len);
    float sigma_innov = sqrt(max(0.0, 1.0 - dot(g_mac, g_mac)));

    bool hasParent = u_cas.origin.x != 0;
    bool hasRef = u_cas.origin.y != 0;
    float rho = clamp(ch == 1u ? p_f32(661u) : p_f32(662u), -0.90, 0.90);
    float rho_orth = sqrt(max(1.0 - rho * rho, 0.0));

    for (uint l = 0u; l < 6u; l++) {
        uint s_pair = l >> 1u;
        uint is_odd = l & 1u;
        uint baseC = s_pair * 4u * curLen;
        float s_target = coarse_rms(ch, j_glob, l, h_sc);
        float2 p_z = float2(0.0, 0.0);
        float p_log = 0.0;
        float s_par = 1e-5;
        if (hasParent) {
            uint baseP = s_pair * 4u * parLen;
            p_z = float2(parentW[baseP + (is_odd * 2u) * parLen + pIdx],
                         parentW[baseP + (is_odd * 2u + 1u) * parLen + pIdx]);
            s_par = max(coarse_rms(ch, j_glob + 1u, l, h_sc), 1e-5);
            p_log = parentULog[l * parLen + pIdx];
        }

        float4 h_rng = hash4_u32(gid.x, gid.y, seed + l * 131u);
        float2 g2 = box_muller(h_rng.xy);
        float u_raw = alpha_cas * cas_a_scale(l) * p_log + cas_sig_eta(l) * g2.x;
        uLogOut[l * curLen + idx] = u_raw;

        if (s_target <= 1e-7) {
            childW[baseC + (is_odd * 2u) * curLen + idx] = 0.0;
            childW[baseC + (is_odd * 2u + 1u) * curLen + idx] = 0.0;
            continue;
        }

        float u_clip = clamp(u_raw, -1.5, 1.5);
        float m_mag = s_target * exp(u_clip - cas_lam2(l));
        float z_ang = h_rng.z * TWO_PI;
        float2 z_fb = float2(cos(z_ang), sin(z_ang));
        float2 V_ph = sigma_innov * z_fb;
        if (hasParent && dot(p_z, p_z) > 1e-14) {
            float2 dp = double_phase(p_z);
            float w_m = clamp(pow(max(length(p_z), 1e-7) / s_par, gamma_exp), 0.0, 2.2);
            V_ph += w_m * float2(g_mac.x * dp.x - g_mac.y * dp.y, g_mac.x * dp.y + g_mac.y * dp.x);
        }
        float2 syn_z = m_mag * safe_cunit(V_ph, z_fb);

        float2 out_z = syn_z;
        if (hasRef) {
            float s_ref = coarse_rms(ch - 1u, j_glob, l, h_sc);
            if (s_ref > 1e-6) {
                float2 ref_z = float2(refOrScafW[baseC + (is_odd * 2u) * curLen + idx],
                                      refOrScafW[baseC + (is_odd * 2u + 1u) * curLen + idx]);
                out_z = (rho * (s_target / s_ref)) * ref_z + rho_orth * syn_z;
            }
        }
        childW[baseC + (is_odd * 2u) * curLen + idx] = out_z.x;
        childW[baseC + (is_odd * 2u + 1u) * curLen + idx] = out_z.y;
    }
}
