// Synth-6K v2 Shared Slang Library (shaders/s6k/s6k_common.slang)
// Compiles cleanly to WGSL (WebGPU), SPIR-V (Vulkan/Godot 4), GLSL 450, and HLSL (DX12/Unity).
// Strict baseline GPU compute: 0 extensions, 0 B workgroup SRAM.

static const float PI = 3.14159265359;
static const float TWO_PI = 6.28318530718;
static const float INV_SQRT2 = 0.7071067811865475;

struct PresetCore {
    float4 data[544]; // 2,176 float32 words = 8,704 B
};

uint pack2f16(float2 v) {
    return (f32tof16(v.x) & 0xFFFFu) | ((f32tof16(v.y) & 0xFFFFu) << 16u);
}

float2 unpack2f16(uint p) {
    return float2(f16tof32(p & 0xFFFFu), f16tof32((p >> 16u) & 0xFFFFu));
}

int pmod_i32(int v, int p) {
    int r = v % p;
    return r < 0 ? r + p : r;
}

int gcd_i32(int a_in, int b_in) {
    int a = abs(a_in);
    int b = abs(b_in);
    for (uint it = 0u; it < 12u; it++) {
        if (b == 0) break;
        int t = a % b;
        a = b;
        b = t;
    }
    return max(a, 1);
}

uint pcg_u32(uint v_in) {
    uint h = v_in;
    h = (h ^ (h >> 16u)) * 0x7FEB352Du;
    h = (h ^ (h >> 15u)) * 0x846CA68Bu;
    return h ^ (h >> 16u);
}

float2 hash2_u32(uint x, uint y, uint seed) {
    uint h0 = pcg_u32((x * 0x9E3779B1u) ^ (y * 0x85EBCA77u) ^ (seed * 0xC2B2AE3Du));
    uint h1 = pcg_u32(h0 * 0x27D4EB2Du + 0x165667B1u);
    return float2(float(h0), float(h1)) * 2.3283064365386963e-10;
}

float4 hash4_u32(uint x, uint y, uint seed) {
    uint h0 = pcg_u32((x * 0x9E3779B1u) ^ (y * 0x85EBCA77u) ^ (seed * 0xC2B2AE3Du));
    uint h1 = pcg_u32(h0 * 0x27D4EB2Du + 0x165667B1u);
    uint h2 = pcg_u32(h1 * 0x9E3779B1u + 0x85EBCA6Bu);
    uint h3 = pcg_u32(h2 * 0xC2B2AE3Du + 0x27D4EB2Du);
    return float4(float(h0), float(h1), float(h2), float(h3)) * 2.3283064365386963e-10;
}

// Adjugate quotient toroidal lattice hash: exact T^2 periodicity for any invertible M in Z^{2x2}!
// When unbounded != 0, switches cleanly to infinite Z^2 world-space hashing!
float2 hash_adj_t2(int2 k, int4 M, uint seed, uint unbounded) {
    if (unbounded != 0u) {
        return hash2_u32(uint(k.x + 1048576), uint(k.y + 1048576), seed);
    }
    int D = M.x * M.w - M.y * M.z;
    int absD = max(abs(D), 1);
    uint qx = uint(pmod_i32(M.w * k.x - M.y * k.y, absD));
    uint qy = uint(pmod_i32(-M.z * k.x + M.x * k.y, absD));
    return hash2_u32(qx, qy, seed);
}

float4 hash4_adj_t2(int2 k, int4 M, uint seed, uint unbounded) {
    if (unbounded != 0u) {
        return hash4_u32(uint(k.x + 1048576), uint(k.y + 1048576), seed);
    }
    int D = M.x * M.w - M.y * M.z;
    int absD = max(abs(D), 1);
    uint qx = uint(pmod_i32(M.w * k.x - M.y * k.y, absD));
    uint qy = uint(pmod_i32(-M.z * k.x + M.x * k.y, absD));
    return hash4_u32(qx, qy, seed);
}

float quintic_smooth(float t_in) {
    float t = clamp(t_in, 0.0, 1.0);
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

float aa_step(float d, float delta_aa) {
    return quintic_smooth(0.5 + d / max(delta_aa, 1e-7));
}

struct LatCoord {
    int2 cell;
    float2 frac;
};

// Precision-preserving unwrapped lattice coord decomposition (exact across unit shifts!)
LatCoord eval_lat_coord(float2 uv, int4 M) {
    float4 Mf = float4(float(M.x), float(M.y), float(M.z), float(M.w));
    float ui = floor(uv.x);
    float vi = floor(uv.y);
    float uf = uv.x - ui;
    float vf = uv.y - vi;
    float rfx = uf * Mf.x + vf * Mf.y;
    float rfy = uf * Mf.z + vf * Mf.w;
    float fx0 = floor(rfx);
    float fy0 = floor(rfy);
    LatCoord outC;
    outC.cell = int2(int(ui) * M.x + int(vi) * M.y + int(fx0),
                     int(ui) * M.z + int(vi) * M.w + int(fy0));
    outC.frac = float2(rfx - fx0, rfy - fy0);
    return outC;
}

float3 t2_noise_grad(float2 uv, int4 M, uint seed, uint unbounded) {
    float4 Mf = float4(float(M.x), float(M.y), float(M.z), float(M.w));
    LatCoord lc = eval_lat_coord(uv, M);
    int ix = lc.cell.x;
    int iy = lc.cell.y;
    float fx = lc.frac.x;
    float fy = lc.frac.y;
    float ux = fx * fx * fx * (fx * (fx * 6.0 - 15.0) + 10.0);
    float uy = fy * fy * fy * (fy * (fy * 6.0 - 15.0) + 10.0);
    float dux = 30.0 * fx * fx * (fx - 1.0) * (fx - 1.0);
    float duy = 30.0 * fy * fy * (fy - 1.0) * (fy - 1.0);

    float a = hash_adj_t2(int2(ix,     iy    ), M, seed, unbounded).x;
    float b = hash_adj_t2(int2(ix + 1, iy    ), M, seed, unbounded).x;
    float c = hash_adj_t2(int2(ix,     iy + 1), M, seed, unbounded).x;
    float d = hash_adj_t2(int2(ix + 1, iy + 1), M, seed, unbounded).x;

    float k1 = a - b - c + d;
    float val = (a + (b - a) * ux + (c - a) * uy + k1 * ux * uy) * 2.0 - 1.0;
    float drx = ((b - a) + k1 * uy) * dux * 2.0;
    float dry = ((c - a) + k1 * ux) * duy * 2.0;
    return float3(val, drx * Mf.x + dry * Mf.z, drx * Mf.y + dry * Mf.w);
}

float grad_dot_t2(int2 cell, float2 d, int4 M, uint seed, uint unbounded) {
    float ang = hash_adj_t2(cell, M, seed, unbounded).x * TWO_PI;
    return cos(ang) * d.x + sin(ang) * d.y;
}

float t2_pnoise(float2 uv, int4 M, uint seed, uint unbounded) {
    LatCoord lc = eval_lat_coord(uv, M);
    float fx = lc.frac.x;
    float fy = lc.frac.y;
    float ux = fx * fx * fx * (fx * (fx * 6.0 - 15.0) + 10.0);
    float uy = fy * fy * fy * (fy * (fy * 6.0 - 15.0) + 10.0);
    float g0 = grad_dot_t2(lc.cell + int2(0, 0), lc.frac - float2(0.0, 0.0), M, seed, unbounded);
    float g1 = grad_dot_t2(lc.cell + int2(1, 0), lc.frac - float2(1.0, 0.0), M, seed, unbounded);
    float g2 = grad_dot_t2(lc.cell + int2(0, 1), lc.frac - float2(0.0, 1.0), M, seed, unbounded);
    float g3 = grad_dot_t2(lc.cell + int2(1, 1), lc.frac - float2(1.0, 1.0), M, seed, unbounded);
    return lerp(lerp(g0, g1, ux), lerp(g2, g3, ux), uy) * 1.41421356;
}

float2 safe_norm2(float2 v, float2 fallback_unit) {
    float l2 = dot(v, v);
    return l2 > 1e-10 ? v * rsqrt(max(l2, 1e-10)) : fallback_unit;
}

float harmonic_wall_dist(float u1, float u2) {
    return (u1 * u2) * rsqrt(u1 * u1 + u2 * u2 + 1e-8);
}

float2 double_phase(float2 z) {
    float m2 = dot(z, z);
    return m2 > 1e-14 ? float2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) / max(m2, 1e-14) : float2(0.0, 0.0);
}

float2 safe_cunit(float2 v, float2 z_fb) {
    float m2 = dot(v, v);
    return m2 > 1e-12 ? v * rsqrt(max(m2, 1e-12)) : z_fb;
}

float3 km_reflectance_inf(float3 K, float3 S) {
    float3 xi = max(K, float3(0.0, 0.0, 0.0)) / max(S, float3(1e-4, 1e-4, 1e-4));
    return float3(1.0, 1.0, 1.0) / (float3(1.0, 1.0, 1.0) + xi + sqrt(xi * xi + 2.0 * xi));
}

float3 km_coating(float3 R_sub, float3 Kc, float3 Sc, float dc) {
    float d = max(dc, 0.0);
    if (d <= 1e-5) return clamp(R_sub, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
    float3 S = max(Sc, float3(1e-4, 1e-4, 1e-4));
    float3 a = float3(1.0, 1.0, 1.0) + max(Kc, float3(0.0, 0.0, 0.0)) / S;
    float3 b = sqrt(max(a * a - float3(1.0, 1.0, 1.0), float3(1e-8, 1e-8, 1e-8)));
    float3 ex = exp(-2.0 * b * S * d);
    float3 one_m_ex = max(float3(1.0, 1.0, 1.0) - ex, float3(1e-7, 1e-7, 1e-7));
    float3 one_p_ex = float3(1.0, 1.0, 1.0) + ex;
    float3 num = (float3(1.0, 1.0, 1.0) - R_sub * a) * one_m_ex + R_sub * b * one_p_ex;
    float3 den = max((a - R_sub) * one_m_ex + b * one_p_ex, float3(1e-6, 1e-6, 1e-6));
    return clamp(num / den, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
}

float3 lekner_dorf_wet(float3 R_dry, float W_in, float R_ext, float r_i_max, float3 kappa_w, float h_film) {
    float W = clamp(W_in, 0.0, 1.0);
    float r_i = W * clamp(r_i_max, 0.0, 0.95);
    float t_ext = 1.0 - W * clamp(R_ext, 0.0, 0.25);
    float3 R0 = clamp(R_dry, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
    float3 num = (t_ext * (1.0 - r_i)) * R0;
    float3 den = max(float3(1.0, 1.0, 1.0) - r_i * R0, float3(1e-6, 1e-6, 1e-6));
    return clamp((num / den) * exp(-2.0 * max(kappa_w, float3(0.0, 0.0, 0.0)) * max(h_film, 0.0) * W),
                 float3(0.0, 0.0, 0.0), R0);
}

// Exact well-posed multi-bounce cavity endpoint V == 0 -> (rho, 0) (ASTRA #5)
float4 pack_multibounce_cavity(float3 rho_in, float v_in, float beta_in) {
    float3 rho = clamp(rho_in, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
    float V = clamp(v_in, 0.0, 1.0);
    float beta = clamp(beta_in, 0.0, 0.98);
    if (V == 0.0) return float4(rho, 0.0);
    float rho_max = max(rho.x, max(rho.y, rho.z));
    float occ = (1.0 - V) * beta;
    float d_max = max(1.0 - rho_max * occ, V);
    float stored_ao = clamp(V / d_max, V, 1.0);
    float3 d_vec = max(float3(1.0, 1.0, 1.0) - rho * occ, float3(V, V, V));
    float3 stored_alb_lin = clamp(rho * (d_max / d_vec), float3(0.0, 0.0, 0.0), rho);
    return float4(stored_alb_lin, stored_ao);
}

float gauss_cdf_f32(float z_in) {
    float z = clamp(z_in, -8.0, 8.0);
    return 0.5 + 0.5 * tanh(z * (0.79788456 + 0.0356774 * z * z));
}

float3 linear_to_srgb(float3 c_in) {
    float3 c = clamp(c_in, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
    float3 hi = 1.055 * pow(max(c, float3(1e-7, 1e-7, 1e-7)), float3(1.0 / 2.4, 1.0 / 2.4, 1.0 / 2.4)) - 0.055;
    float3 lo = c * 12.92;
    return float3(c.x <= 0.0031308 ? lo.x : hi.x,
                  c.y <= 0.0031308 ? lo.y : hi.y,
                  c.z <= 0.0031308 ? lo.z : hi.z);
}

float3 srgb_to_linear(float3 s_in) {
    float3 s = clamp(s_in, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
    float3 hi = pow(max((s + 0.055) / 1.055, float3(1e-7, 1e-7, 1e-7)), float3(2.4, 2.4, 2.4));
    float3 lo = s / 12.92;
    return float3(s.x <= 0.04045 ? lo.x : hi.x,
                  s.y <= 0.04045 ? lo.y : hi.y,
                  s.z <= 0.04045 ? lo.z : hi.z);
}

float cbrt_safe(float x) {
    return x > 0.0 ? pow(x, 1.0 / 3.0) : 0.0;
}

float3 linear_to_oklab(float3 rgb_in) {
    float3 rgb = clamp(rgb_in, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
    float l = cbrt_safe(0.4122214708 * rgb.x + 0.5363325363 * rgb.y + 0.0514459929 * rgb.z);
    float m = cbrt_safe(0.2119034982 * rgb.x + 0.6806995451 * rgb.y + 0.1073969566 * rgb.z);
    float s = cbrt_safe(0.0883024619 * rgb.x + 0.2817188376 * rgb.y + 0.6299787005 * rgb.z);
    return float3(
        0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
    );
}

float3 oklab_to_linear(float3 lab) {
    float l_ = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z;
    float m_ = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z;
    float s_ = lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z;
    float l = l_ * l_ * l_;
    float m = m_ * m_ * m_;
    float s = s_ * s_ * s_;
    return clamp(float3(
         4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
    ), float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
}

float2 clamp_normal_disk(float2 nxy_in, float lim) {
    float l = length(nxy_in);
    return l > lim ? nxy_in * (lim / max(l, 1e-7)) : nxy_in;
}

float2 box_muller(float2 h) {
    float u1 = max(h.x, 1e-6);
    float r = sqrt(-2.0 * log(u1));
    float th = TWO_PI * h.y;
    return float2(r * cos(th), r * sin(th));
}
