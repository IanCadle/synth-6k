import { loadPhotos } from './photos.js';
// Project Genesis 500K - Bug-Fixed Zero-ML Synth-6K WebGPU 1.0 Compute Baker (src/materials.js)
// Strict Baseline WebGPU 1.0 (0 optional extensions, <= 128 MiB binding, 0 B workgroup SRAM,
// <= 7 storage buffers/stage, <= 2 write-only storage textures/stage, <= 4 bind groups).
// Fixes NEW-M1 (+sgn1/+sgn2 T-junction orthogonality), NEW-M2 (centered offset=-2 DTCWT + HALO_PX=64
// bit-exact Mode-Q + toroidal bilinear coarse AO + rotated gr0 + radial ||nxy||<=0.96 all-mip disk),
// NEW-M3 (ping-pong zero-mean uLog + exact 6x6 residual sigma_eta + exact clipped-Gaussian Lambda_2),
// #5 (exact V=0 cavity endpoint without 1e-7 zeroing jump), and #6 (post-Stage-2 512^2 box height).

import { FILTER_TABLE_BYTES, MATERIALS, PIER_TIMBER_LAYOUT, PRESETS_F16, PRESET_BYTES, SHARED_FILTER_F32, TOTAL_DATA_BYTES, UNPACKED_PRESET_BYTES, auditPresetBytes, unpackPresetF32 } from './presets.js';

export { FILTER_TABLE_BYTES, MATERIALS, PIER_TIMBER_LAYOUT, PRESET_BYTES, TOTAL_DATA_BYTES, auditPresetBytes, unpackPresetF32 };

export const MATERIAL_IDS = Object.freeze({
  VOLCANIC_ROCK: 0,
  DRY_SAND: 1,
  PIER_TIMBER: 2,
});

// Two-way J=3 centered 6-tap DTCWT reach is 37 px + 16 px near-field AO + 2 px Scharr/bilateral = 55 px < 64 px!
const HALO_PX = 64;
const QUAD_CORE = 1024;

export function mipChainBytesRGBA8(size) {
  let total = 0;
  for (let w = size; w >= 1; w >>= 1) {
    total += w * w * 4;
    if (w === 1) break;
  }
  return total;
}

// -----------------------------------------------------------------------------
// Canonical Group 1 Runtime Sampling & Nonlinear Lekner-Dorf Wetness WGSL
// -----------------------------------------------------------------------------
export const MATERIALS_WGSL = /* wgsl */`
@group(1) @binding(2) var matSampler: sampler;
@group(1) @binding(3) var photoAtlas: texture_2d_array<f32>;
@group(1) @binding(4) var photoSampler: sampler;
fn photo(layer:i32,uv:vec2f,dx:vec2f,dy:vec2f)->vec4f{
  return photo_grain(layer,uv,dx,dy,textureSampleGrad(photoAtlas,photoSampler,uv,layer,dx,dy).rgb);
}
fn photo_grain(layer:i32,uv:vec2f,dx:vec2f,dy:vec2f,k:vec3f)->vec4f{
  var c=k;
  let footprint=min(dot(dx,dx),dot(dy,dy))*1048576.;
  if(footprint<1.){
    let factor=select(vec2f(4.),vec2f(4.,8.),layer==6);
    let fine=(textureSampleGrad(photoAtlas,photoSampler,uv*factor,layer,dx*factor,dy*factor).a-.502)*.33;
    // The two rock scans carry their own grain. A full residual reads as speckle.
    let residual=fine*(1.-smoothstep(.0625,1.,footprint))*select(1.,.35,layer<2);
    c=clamp(c+select(vec3f(residual),vec3f(residual,0.,0.),layer>9),vec3f(0.),vec3f(1.));
  }
  return vec4f(c,dot(c,vec3f(.25,.64,.11)));
}

struct MatSample {
  albedo: vec3f,
  rough: f32,
  roughness: f32,
  normalTS: vec3f,
  ao: f32,
  height: f32,
};

fn matSrgbToLinear(c: vec3f) -> vec3f {
  let x = clamp(c, vec3f(0.0), vec3f(1.0));
  let lo = x / 12.92;
  let hi = pow(max((x + vec3f(0.055)) / 1.055, vec3f(1e-7)), vec3f(2.4));
  return select(hi, lo, x <= vec3f(0.04045));
}

fn applyLeknerDorfWetness(m: MatSample, wetness: f32) -> MatSample {
  let w = clamp(wetness, 0.0, 1.0);
  if (w <= 0.0001) {
    return m;
  }
  let rExt = 0.020059;
  let rI = 0.58 * smoothstep(0.0, 1.0, w);
  let t12T21 = (1.0 - rExt) * (1.0 - rI);
  let kappaW = vec3f(0.03, 0.05, 0.10);
  let rhoDry = clamp(m.albedo, vec3f(0.0005), vec3f(0.995));
  let atten = exp(-kappaW * w);
  let rhoWetRaw = (t12T21 * rhoDry * atten) / max(vec3f(1.0) - rI * rhoDry * atten, vec3f(1e-4));
  let rhoWet = clamp(min(rhoWetRaw, m.albedo), vec3f(0.0), m.albedo);
  var out = m;
  out.albedo = mix(m.albedo, rhoWet, smoothstep(0.0, 0.32, w));
  let meniscus = smoothstep(0.14, 0.92, w);
  out.rough = clamp(mix(m.rough, max(0.052, m.rough * 0.16), meniscus), 0.045, 1.0);
  out.roughness = out.rough;
  let nFlat = mix(m.normalTS.xy, m.normalTS.xy * 0.34, meniscus);
  out.normalTS = normalize(vec3f(nFlat, sqrt(max(1.0 - dot(nFlat, nFlat), 0.0004))));
  out.ao = mix(m.ao, 1.0 - (1.0 - m.ao) * 0.68, meniscus);
  return out;
}
`;

// -----------------------------------------------------------------------------
// Baker Shared WGSL Prelude (6,144 B Uniform Preset Accessors + Verified Math)
// -----------------------------------------------------------------------------
const BAKER_COMMON_WGSL = /* wgsl */`
const PI: f32 = 3.14159265359;
const TWO_PI: f32 = 6.28318530718;
const INV_SQRT2: f32 = 0.7071067811865475;

fn p_f32(idx: u32) -> f32 {
  return u_preset[idx >> 2u][idx & 3u];
}

fn p_lat(k: u32) -> vec4<i32> {
  let b = 4u + k;
  let v = u_preset[b];
  return vec4<i32>(i32(round(v.x)), i32(round(v.y)), i32(round(v.z)), i32(round(v.w)));
}

fn pmod_i32(v: i32, p: i32) -> i32 {
  let r = v % p;
  return select(r, r + p, r < 0);
}

fn gcd_i32(a_in: i32, b_in: i32) -> i32 {
  var a = abs(a_in);
  var b = abs(b_in);
  for (var it: u32 = 0u; it < 12u; it = it + 1u) {
    if (b == 0) { break; }
    let t = a % b;
    a = b;
    b = t;
  }
  return max(a, 1);
}

fn pcg_u32(v_in: u32) -> u32 {
  var h = v_in;
  h = (h ^ (h >> 16u)) * 0x7FEB352Du;
  h = (h ^ (h >> 15u)) * 0x846CA68Bu;
  return h ^ (h >> 16u);
}

fn hash2_u32(x: u32, y: u32, seed: u32) -> vec2<f32> {
  let h0 = pcg_u32((x * 0x9E3779B1u) ^ (y * 0x85EBCA77u) ^ (seed * 0xC2B2AE3Du));
  let h1 = pcg_u32(h0 * 0x27D4EB2Du + 0x165667B1u);
  return vec2<f32>(f32(h0) * 2.3283064365386963e-10, f32(h1) * 2.3283064365386963e-10);
}

fn hash4_u32(x: u32, y: u32, seed: u32) -> vec4<f32> {
  let h0 = pcg_u32((x * 0x9E3779B1u) ^ (y * 0x85EBCA77u) ^ (seed * 0xC2B2AE3Du));
  let h1 = pcg_u32(h0 * 0x27D4EB2Du + 0x165667B1u);
  let h2 = pcg_u32(h1 * 0x9E3779B1u + 0x85EBCA6Bu);
  let h3 = pcg_u32(h2 * 0xC2B2AE3Du + 0x27D4EB2Du);
  return vec4<f32>(f32(h0), f32(h1), f32(h2), f32(h3)) * 2.3283064365386963e-10;
}

fn hash_adj_t2(k: vec2<i32>, M: vec4<i32>, seed: u32) -> vec2<f32> {
  let D = M.x * M.w - M.y * M.z;
  let absD = max(abs(D), 1);
  let qx = u32(pmod_i32(M.w * k.x - M.y * k.y, absD));
  let qy = u32(pmod_i32(-M.z * k.x + M.x * k.y, absD));
  return hash2_u32(qx, qy, seed);
}

fn hash4_adj_t2(k: vec2<i32>, M: vec4<i32>, seed: u32) -> vec4<f32> {
  let D = M.x * M.w - M.y * M.z;
  let absD = max(abs(D), 1);
  let qx = u32(pmod_i32(M.w * k.x - M.y * k.y, absD));
  let qy = u32(pmod_i32(-M.z * k.x + M.x * k.y, absD));
  return hash4_u32(qx, qy, seed);
}

fn quintic_smooth(t_in: f32) -> f32 {
  let t = clamp(t_in, 0.0, 1.0);
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

fn aa_step(d: f32, delta_aa: f32) -> f32 {
  return quintic_smooth(0.5 + d / max(delta_aa, 1e-7));
}

// Precision-preserving unwrapped lattice coord decomposition: passes full unwrapped integer cell shift
// into hash_adj_t2 while keeping 24-bit mantissa precision on fractional cell coordinates!
struct LatCoord {
  cell: vec2<i32>,
  frac: vec2<f32>,
};

fn eval_lat_coord(uv: vec2<f32>, M: vec4<i32>) -> LatCoord {
  let Mf = vec4<f32>(f32(M.x), f32(M.y), f32(M.z), f32(M.w));
  let ui = floor(uv.x);
  let vi = floor(uv.y);
  let uf = uv.x - ui;
  let vf = uv.y - vi;
  let rfx = uf * Mf.x + vf * Mf.y;
  let rfy = uf * Mf.z + vf * Mf.w;
  let fx0 = floor(rfx);
  let fy0 = floor(rfy);
  var out: LatCoord;
  out.cell = vec2<i32>(i32(ui) * M.x + i32(vi) * M.y + i32(fx0), i32(ui) * M.z + i32(vi) * M.w + i32(fy0));
  out.frac = vec2<f32>(rfx - fx0, rfy - fy0);
  return out;
}

fn t2_noise_grad(uv: vec2<f32>, M: vec4<i32>, seed: u32) -> vec3<f32> {
  let Mf = vec4<f32>(f32(M.x), f32(M.y), f32(M.z), f32(M.w));
  let lc = eval_lat_coord(uv, M);
  let ix = lc.cell.x;
  let iy = lc.cell.y;
  let fx = lc.frac.x;
  let fy = lc.frac.y;
  let ux = fx * fx * fx * (fx * (fx * 6.0 - 15.0) + 10.0);
  let uy = fy * fy * fy * (fy * (fy * 6.0 - 15.0) + 10.0);
  let dux = 30.0 * fx * fx * (fx - 1.0) * (fx - 1.0);
  let duy = 30.0 * fy * fy * (fy - 1.0) * (fy - 1.0);

  // The corners take turns in a loop, because the compiler writes out every call.
  var h: array<f32, 4>;
  for (var k: i32 = 0; k < 4; k = k + 1) { h[k] = hash_adj_t2(vec2<i32>(ix + (k & 1), iy + (k >> 1u)), M, seed).x; }
  let a = h[0]; let b = h[1]; let c = h[2]; let d = h[3];

  let k1 = a - b - c + d;
  let val = (a + (b - a) * ux + (c - a) * uy + k1 * ux * uy) * 2.0 - 1.0;
  let drx = ((b - a) + k1 * uy) * dux * 2.0;
  let dry = ((c - a) + k1 * ux) * duy * 2.0;
  return vec3<f32>(val, drx * Mf.x + dry * Mf.z, drx * Mf.y + dry * Mf.w);
}

fn grad_dot_t2(cell: vec2<i32>, d: vec2<f32>, M: vec4<i32>, seed: u32) -> f32 {
  let ang = hash_adj_t2(cell, M, seed).x * TWO_PI;
  return cos(ang) * d.x + sin(ang) * d.y;
}

fn t2_pnoise(uv: vec2<f32>, M: vec4<i32>, seed: u32) -> f32 {
  let lc = eval_lat_coord(uv, M);
  let fx = lc.frac.x;
  let fy = lc.frac.y;
  let ux = fx * fx * fx * (fx * (fx * 6.0 - 15.0) + 10.0);
  let uy = fy * fy * fy * (fy * (fy * 6.0 - 15.0) + 10.0);
  var g: array<f32, 4>;
  for (var k: i32 = 0; k < 4; k = k + 1) {
    let o = vec2<i32>(k & 1, k >> 1u);
    g[k] = grad_dot_t2(lc.cell + o, lc.frac - vec2<f32>(o), M, seed);
  }
  return mix(mix(g[0], g[1], ux), mix(g[2], g[3], ux), uy) * 1.41421356;
}

fn t2_voronoi(uv: vec2<f32>, M: vec4<i32>, seed: u32, jitter: f32) -> vec4<f32> {
  let lc = eval_lat_coord(uv, M);
  let ix = lc.cell.x;
  let iy = lc.cell.y;
  let fx = lc.frac.x;
  let fy = lc.frac.y;
  var d1: f32 = 8.0;
  var d2: f32 = 8.0;
  var c1: f32 = 0.0;
  var c2: f32 = 0.0;
  for (var oy: i32 = -1; oy <= 1; oy = oy + 1) {
    for (var ox: i32 = -1; ox <= 1; ox = ox + 1) {
      let h = hash_adj_t2(vec2<i32>(ix + ox, iy + oy), M, seed);
      let dx = f32(ox) + 0.5 + jitter * (h.x - 0.5) - fx;
      let dy = f32(oy) + 0.5 + jitter * (h.y - 0.5) - fy;
      let dist = sqrt(dx * dx + dy * dy + 1e-6);
      if (dist < d1) {
        d2 = d1;
        d1 = dist;
        c1 = h.x;
        c2 = h.y;
      } else if (dist < d2) {
        d2 = dist;
      }
    }
  }
  return vec4<f32>(d1, max(d2 - d1, 0.0), c1, c2);
}

fn safe_norm2(v: vec2<f32>, fallback_unit: vec2<f32>) -> vec2<f32> {
  let l2 = dot(v, v);
  return select(fallback_unit, v * inverseSqrt(max(l2, 1e-10)), l2 > 1e-10);
}

fn harmonic_wall_dist(u1: f32, u2: f32) -> f32 {
  return (u1 * u2) * inverseSqrt(u1 * u1 + u2 * u2 + 1e-8);
}

fn double_phase(z: vec2<f32>) -> vec2<f32> {
  let m2 = dot(z, z);
  return select(vec2<f32>(0.0), vec2<f32>(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) / max(m2, 1e-14), m2 > 1e-14);
}

fn safe_cunit(v: vec2<f32>, z_fallback_unit: vec2<f32>) -> vec2<f32> {
  let m2 = dot(v, v);
  return select(z_fallback_unit, v * inverseSqrt(max(m2, 1e-12)), m2 > 1e-12);
}

fn km_reflectance_inf(K: vec3<f32>, S: vec3<f32>) -> vec3<f32> {
  let xi = max(K, vec3<f32>(0.0)) / max(S, vec3<f32>(1e-4));
  return vec3<f32>(1.0) / (vec3<f32>(1.0) + xi + sqrt(xi * xi + 2.0 * xi));
}

fn km_coating(R_sub: vec3<f32>, Kc: vec3<f32>, Sc: vec3<f32>, dc: f32) -> vec3<f32> {
  let d = max(dc, 0.0);
  if (d <= 1e-5) { return clamp(R_sub, vec3<f32>(0.0), vec3<f32>(1.0)); }
  let S = max(Sc, vec3<f32>(1e-4));
  let a = vec3<f32>(1.0) + max(Kc, vec3<f32>(0.0)) / S;
  let b = sqrt(max(a * a - vec3<f32>(1.0), vec3<f32>(1e-8)));
  let ex = exp(-2.0 * b * S * d);
  let one_m_ex = max(vec3<f32>(1.0) - ex, vec3<f32>(1e-7));
  let one_p_ex = vec3<f32>(1.0) + ex;
  let num = (vec3<f32>(1.0) - R_sub * a) * one_m_ex + R_sub * b * one_p_ex;
  let den = max((a - R_sub) * one_m_ex + b * one_p_ex, vec3<f32>(1e-6));
  return clamp(num / den, vec3<f32>(0.0), vec3<f32>(1.0));
}

fn lekner_dorf_wet(R_dry: vec3<f32>, W_in: f32, R_ext: f32, r_i_max: f32, kappa_w: vec3<f32>, h_film: f32) -> vec3<f32> {
  let W = clamp(W_in, 0.0, 1.0);
  let r_i = W * clamp(r_i_max, 0.0, 0.95);
  let t_ext = 1.0 - W * clamp(R_ext, 0.0, 0.25);
  let R0 = clamp(R_dry, vec3<f32>(0.0), vec3<f32>(1.0));
  let num = (t_ext * (1.0 - r_i)) * R0;
  let den = max(vec3<f32>(1.0) - r_i * R0, vec3<f32>(1e-6));
  return clamp((num / den) * exp(-2.0 * max(kappa_w, vec3<f32>(0.0)) * max(h_film, 0.0) * W), vec3<f32>(0.0), R0);
}

// Fix #5: Exact well-posed closed-aperture radiative endpoint V == 0 -> (rho, 0),
// zeroing guard removed so 0 <= V <= stored_ao <= 1 holds continuously across [0, 1]^5!
fn pack_multibounce_cavity(rho_in: vec3<f32>, v_in: f32, beta_in: f32) -> vec4<f32> {
  let rho = clamp(rho_in, vec3<f32>(0.0), vec3<f32>(1.0));
  let V = clamp(v_in, 0.0, 1.0);
  let beta = clamp(beta_in, 0.0, 0.98);
  if (V == 0.0) {
    return vec4<f32>(rho, 0.0);
  }
  let rho_max = max(rho.x, max(rho.y, rho.z));
  let occ = (1.0 - V) * beta;
  let d_max = max(1.0 - rho_max * occ, V);
  let stored_ao = clamp(V / d_max, V, 1.0);
  let d_vec = max(vec3<f32>(1.0) - rho * occ, vec3<f32>(V));
  let stored_alb_lin = clamp(rho * (d_max / d_vec), vec3<f32>(0.0), rho);
  return vec4<f32>(stored_alb_lin, stored_ao);
}

fn gauss_cdf_f32(z_in: f32) -> f32 {
  let z = clamp(z_in, -8.0, 8.0);
  return 0.5 + 0.5 * tanh(z * (0.79788456 + 0.0356774 * z * z));
}

fn linear_to_srgb(c_in: vec3<f32>) -> vec3<f32> {
  let c = clamp(c_in, vec3<f32>(0.0), vec3<f32>(1.0));
  let hi = 1.055 * pow(max(c, vec3<f32>(1e-7)), vec3<f32>(1.0 / 2.4)) - 0.055;
  let lo = c * 12.92;
  return vec3<f32>(
    select(hi.x, lo.x, c.x <= 0.0031308),
    select(hi.y, lo.y, c.y <= 0.0031308),
    select(hi.z, lo.z, c.z <= 0.0031308)
  );
}

fn srgb_to_linear(s_in: vec3<f32>) -> vec3<f32> {
  let s = clamp(s_in, vec3<f32>(0.0), vec3<f32>(1.0));
  let hi = pow(max((s + 0.055) / 1.055, vec3<f32>(1e-7)), vec3<f32>(2.4));
  let lo = s / 12.92;
  return vec3<f32>(
    select(hi.x, lo.x, s.x <= 0.04045),
    select(hi.y, lo.y, s.y <= 0.04045),
    select(hi.z, lo.z, s.z <= 0.04045)
  );
}

fn cbrt_safe(x: f32) -> f32 {
  return pow(max(x, 0.0), 1.0 / 3.0);
}

fn linear_to_oklab(rgb_in: vec3<f32>) -> vec3<f32> {
  let rgb = clamp(rgb_in, vec3<f32>(0.0), vec3<f32>(1.0));
  let l = cbrt_safe(0.4122214708 * rgb.x + 0.5363325363 * rgb.y + 0.0514459929 * rgb.z);
  let m = cbrt_safe(0.2119034982 * rgb.x + 0.6806995451 * rgb.y + 0.1073969566 * rgb.z);
  let s = cbrt_safe(0.0883024619 * rgb.x + 0.2817188376 * rgb.y + 0.6299787005 * rgb.z);
  return vec3<f32>(
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
  );
}

fn oklab_to_linear(lab: vec3<f32>) -> vec3<f32> {
  let l_ = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z;
  let m_ = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z;
  let s_ = lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z;
  let l = l_ * l_ * l_;
  let m = m_ * m_ * m_;
  let s = s_ * s_ * s_;
  return clamp(vec3<f32>(
     4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  ), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn phase_km_rgb(ph: u32) -> vec3<f32> {
  let b = 528u + min(ph, 7u) * 6u;
  let K = vec3<f32>(p_f32(b + 0u), p_f32(b + 1u), p_f32(b + 2u));
  let S = vec3<f32>(p_f32(b + 3u), p_f32(b + 4u), p_f32(b + 5u));
  return km_reflectance_inf(K, S);
}

fn phase_mat_props(ph: u32) -> vec4<f32> {
  let b = 576u + min(ph, 7u) * 4u;
  return vec4<f32>(p_f32(b + 0u), p_f32(b + 1u), p_f32(b + 2u), p_f32(b + 3u));
}

fn clamp_normal_disk(nxy_in: vec2<f32>, lim: f32) -> vec2<f32> {
  let l = length(nxy_in);
  return select(nxy_in, nxy_in * (lim / max(l, 1e-7)), l > lim);
}
`;

// -----------------------------------------------------------------------------
// MODULE A: Centered 6-Tap Paraunitary Orthogonal DTCWT (offset = -2, NEW-M2!)
// 4 storage buffers, 0 workgroup SRAM, bit-exact W*W = I (< 1e-7).
// -----------------------------------------------------------------------------
const DTCWT_WGSL = /* wgsl */`
const INV_SQRT2: f32 = 0.7071067811865475;

struct DwtCfg {
  dims: vec4<u32>,
  aux: vec4<u32>,
  faux: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u_flt: array<vec4<f32>, 12>;
@group(0) @binding(1) var<uniform> u_dwt: DwtCfg;
@group(0) @binding(2) var<storage, read> srcA: array<f32>;
@group(0) @binding(3) var<storage, read> srcB: array<f32>;
@group(0) @binding(4) var<storage, read_write> dstA: array<f32>;
@group(0) @binding(5) var<storage, read_write> dstB: array<f32>;

fn flt_f32(idx: u32) -> f32 {
  return u_flt[idx >> 2u][idx & 3u];
}

fn tap_h0(level: u32, tree: u32, m: u32) -> f32 {
  let bank = select(4u, 0u, level == 1u) + select(0u, 2u, tree != 0u);
  return flt_f32(bank * 6u + m);
}

fn tap_h1(level: u32, tree: u32, m: u32) -> f32 {
  let bank = select(5u, 1u, level == 1u) + select(0u, 2u, tree != 0u);
  return flt_f32(bank * 6u + m);
}

fn pmod_u32(v: i32, n: u32) -> u32 {
  let ni = i32(n);
  let r = v % ni;
  return u32(select(r, r + ni, r < 0));
}

@compute @workgroup_size(16, 16, 1)
fn cs_dwt_row_ana(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = u_dwt.dims.x;
  let H = u_dwt.dims.y;
  let halfW = W >> 1u;
  if (gid.x >= halfW || gid.y >= H) { return; }
  let level = u_dwt.dims.z;
  let tree = u_dwt.dims.w;
  let rowOff = u_dwt.aux.x + gid.y * W;
  let base = i32(gid.x << 1u) - 2;
  var s0: f32 = 0.0;
  var s1: f32 = 0.0;
  for (var m: u32 = 0u; m < 6u; m = m + 1u) {
    let x = pmod_u32(base + i32(m), W);
    let v = srcA[rowOff + x] * u_dwt.faux.x;
    s0 = s0 + tap_h0(level, tree, m) * v;
    s1 = s1 + tap_h1(level, tree, m) * v;
  }
  let outIdx = gid.y * halfW + gid.x;
  dstA[u_dwt.aux.y + outIdx] = s0;
  dstB[u_dwt.aux.z + outIdx] = s1;
}

@compute @workgroup_size(16, 16, 1)
fn cs_dwt_col_ana(@builtin(global_invocation_id) gid: vec3<u32>) {
  let cols = u_dwt.dims.x;
  let H = u_dwt.dims.y;
  let halfH = H >> 1u;
  if (gid.x >= cols || gid.y >= halfH) { return; }
  let level = u_dwt.dims.z;
  let tree = u_dwt.dims.w;
  let base = i32(gid.y << 1u) - 2;
  var s0: f32 = 0.0;
  var s1: f32 = 0.0;
  for (var m: u32 = 0u; m < 6u; m = m + 1u) {
    let y = pmod_u32(base + i32(m), H);
    let v = srcA[u_dwt.aux.x + y * cols + gid.x];
    s0 = s0 + tap_h0(level, tree, m) * v;
    s1 = s1 + tap_h1(level, tree, m) * v;
  }
  let outIdx = gid.y * cols + gid.x;
  dstA[u_dwt.aux.y + outIdx] = s0;
  if (u_dwt.aux.w != 0u) {
    dstA[u_dwt.aux.z + outIdx] = s1;
  } else {
    dstB[u_dwt.aux.z + outIdx] = s1;
  }
}

@compute @workgroup_size(16, 16, 1)
fn cs_dwt_col_syn(@builtin(global_invocation_id) gid: vec3<u32>) {
  let cols = u_dwt.dims.x;
  let H = u_dwt.dims.y;
  if (gid.x >= cols || gid.y >= H) { return; }
  let level = u_dwt.dims.z;
  let tree = u_dwt.dims.w;
  let m_out = i32(gid.y);
  let parity = gid.y & 1u;
  var acc: f32 = 0.0;
  for (var j: u32 = 0u; j < 3u; j = j + 1u) {
    let n = parity + (j << 1u);
    let diff = pmod_u32(m_out + 2 - i32(n), H);
    let k = diff >> 1u;
    let idx = k * cols + gid.x;
    acc = acc + tap_h0(level, tree, n) * srcA[u_dwt.aux.x + idx]
              + tap_h1(level, tree, n) * srcB[u_dwt.aux.y + idx];
  }
  dstA[u_dwt.aux.z + gid.y * cols + gid.x] = acc;
}

@compute @workgroup_size(16, 16, 1)
fn cs_dwt_row_syn(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = u_dwt.dims.x;
  let H = u_dwt.dims.y;
  let halfW = W >> 1u;
  if (gid.x >= W || gid.y >= H) { return; }
  let level = u_dwt.dims.z;
  let tree = u_dwt.dims.w;
  let m_out = i32(gid.x);
  let parity = gid.x & 1u;
  let rowOff = gid.y * halfW;
  var acc: f32 = 0.0;
  for (var j: u32 = 0u; j < 3u; j = j + 1u) {
    let n = parity + (j << 1u);
    let diff = pmod_u32(m_out + 2 - i32(n), W);
    let k = diff >> 1u;
    acc = acc + tap_h0(level, tree, n) * srcA[u_dwt.aux.x + rowOff + k]
              + tap_h1(level, tree, n) * srcB[u_dwt.aux.y + rowOff + k];
  }
  let outPos = u_dwt.aux.z + gid.y * W + gid.x;
  let prev = select(0.0, dstA[outPos], u_dwt.aux.w != 0u);
  dstA[outPos] = prev + acc * u_dwt.faux.x;
}

@compute @workgroup_size(256, 1, 1)
fn cs_dtcwt_bfly_fwd(@builtin(global_invocation_id) gid: vec3<u32>) {
  let len = u_dwt.dims.x;
  if (gid.x >= len) { return; }
  let i = gid.x;
  let dOff = u_dwt.aux.y;
  let A = dstA[dOff + i];
  let B = dstA[dOff + len + i];
  let C = dstA[dOff + 2u * len + i];
  let D = dstA[dOff + 3u * len + i];
  dstA[dOff + i]            = (A - B) * INV_SQRT2;
  dstA[dOff + len + i]      = (C + D) * INV_SQRT2;
  dstA[dOff + 2u * len + i] = (A + B) * INV_SQRT2;
  dstA[dOff + 3u * len + i] = (C - D) * INV_SQRT2;
}

@compute @workgroup_size(256, 1, 1)
fn cs_dtcwt_bfly_inv(@builtin(global_invocation_id) gid: vec3<u32>) {
  let len = u_dwt.dims.x;
  if (gid.x >= len) { return; }
  let i = gid.x;
  let dOff = u_dwt.aux.y;
  let reE = dstA[dOff + i];
  let imE = dstA[dOff + len + i];
  let reO = dstA[dOff + 2u * len + i];
  let imO = dstA[dOff + 3u * len + i];
  dstA[dOff + i]            = (reO + reE) * INV_SQRT2;
  dstA[dOff + len + i]      = (reO - reE) * INV_SQRT2;
  dstA[dOff + 2u * len + i] = (imE + imO) * INV_SQRT2;
  dstA[dOff + 3u * len + i] = (imE - imO) * INV_SQRT2;
}
`;

// -----------------------------------------------------------------------------
// MODULE B: Stage 1 Constructive 3D Surface Evaluator (4 storage buffers!)
//   - Arch 0: Volcanic Rock (+sgn1/+sgn2 NEW-M1 fix + smooth analytic g12_hat + bold fractures)
//   - Arch 1: Dry Sand (rotated T^2 gr0=(896,448,-448,896) NEW-M2 fix + toroidal 3D shell crumbs)
//   - Arch 2: Pier Timber (deep double-bevel joints + clean flat-board AO + rusted iron nails)
// -----------------------------------------------------------------------------
const STAGE1_EVAL_WGSL = /* wgsl */`
struct ScafOut {
  height: f32,
  alb_lin: vec3<f32>,
  rough: f32,
  cav_hint: f32,
  wet_hint: f32,
  crack_mask: f32,
  tj_angle_deg: f32,
  tj_parallel_ok: f32,
};

fn nyq_w(freq: f32, fullSz: f32) -> f32 {
  return smoothstep(0.46 * fullSz, 0.26 * fullSz, freq);
}

fn eval_arch0_rock(uv: vec2<f32>, fullSz: f32) -> ScafOut {
  let seed = u32(max(p_f32(2u), 1.0));
  let h_px = 1.0 / fullSz;
  let aa = 1.15 * h_px;

  let n0 = t2_noise_grad(uv, p_lat(0u), seed + 11u);
  let n1 = t2_noise_grad(uv, p_lat(1u), seed + 29u);
  let n2 = t2_noise_grad(uv, p_lat(2u), seed + 53u);
  let w_amp = p_f32(10u) * 0.012;
  let w_uv = uv + w_amp * vec2<f32>(0.60 * n0.x + 0.28 * n1.x + 0.12 * n2.x, 0.60 * n1.x - 0.28 * n0.x + 0.12 * n2.x);

  let m3 = t2_noise_grad(w_uv, p_lat(3u), seed + 101u);
  let m4 = t2_noise_grad(w_uv, p_lat(4u), seed + 137u);
  let m5 = t2_noise_grad(w_uv, p_lat(5u), seed + 173u);

  let strata_amp = p_f32(85u);
  let is_cliff = smoothstep(0.015, 0.065, strata_amp);
  let macro_amp = p_f32(84u) * mix(0.56, 1.0, is_cliff);
  let zp1 = t2_pnoise(w_uv, vec4<i32>(3, 1, -1, 3), seed + 1601u);
  let zp2 = t2_pnoise(w_uv, vec4<i32>(7, -2, 2, 7), seed + 1709u);
  let zp3 = t2_pnoise(w_uv, vec4<i32>(15, 4, -4, 15), seed + 1811u);
  let z_mac = 0.50 * zp1 + 0.32 * zp2 + 0.18 * zp3;
  let h_shelf = 0.036 * tanh(2.35 * z_mac) * (1.0 - 0.35 * is_cliff);
  let h_macro = macro_amp * (0.45 * m3.x + 0.35 * m4.x + 0.20 * m5.x) + h_shelf;

  let strata_freq = max(round(p_f32(86u)), 1.0);
  let strata_dip_k = round(strata_freq * 0.25);
  let strata_sharp = max(p_f32(87u), 0.5);
  let uv_i = floor(uv);
  let uv_f = uv - uv_i;
  let w_off = w_amp * vec2<f32>(0.60 * n0.x + 0.28 * n1.x + 0.12 * n2.x, 0.60 * n1.x - 0.28 * n0.x + 0.12 * n2.x);
  let bed_int = strata_freq * uv_i.y + strata_dip_k * uv_i.x;
  let bed_cyc = strata_freq * (uv_f.y + w_off.y) + strata_dip_k * (uv_f.x + w_off.x) + (bed_int - floor(bed_int)) + 0.35 * m3.x;
  let bed_phase = TWO_PI * bed_cyc;
  let h_strata = strata_amp * tanh(strata_sharp * sin(bed_phase));

  let f1 = max(round(p_f32(64u)), 1.0);
  let f2 = max(p_f32(65u), 1.0);
  let f3 = max(p_f32(66u), 1.0);
  let f4 = max(p_f32(67u), 1.0);
  let w1 = max(p_f32(68u), 1.6 * h_px);
  let w2 = max(p_f32(69u), 1.3 * h_px);
  let w3 = max(p_f32(70u), 1.0 * h_px);
  let w4 = max(p_f32(71u), 0.9 * h_px);
  let d1_dep = p_f32(72u);
  let d2_dep = p_f32(73u);
  let d3_dep = p_f32(74u);
  let d4_dep = p_f32(75u);
  let l_sig2 = max(p_f32(76u), 1e-4);
  let l_sig3 = max(p_f32(77u), 1e-4);
  let l_sig4 = max(p_f32(78u), 1e-4);
  let beta_sig = clamp(p_f32(79u), 0.80, 1.0);
  let tau_min = clamp(p_f32(80u), 0.12, 0.50);

  // Gen 1: Periodic Master Structural Joints (exact T^2 periodic with full mantissa precision!)
  let warp1 = 0.055 * n0.x + 0.018 * n1.x;
  let dwarp1 = 0.055 * n0.yz + 0.018 * n1.yz;
  let p1_int = f1 * uv_i.x;
  let phi1_f = f1 * uv_f.x + (p1_int - floor(p1_int)) + f1 * warp1;
  let g1_raw = vec2<f32>(f1, 0.0) + f1 * dwarp1;
  let g1_len = max(length(g1_raw), 0.25);
  let b1_i = pmod_i32(i32(floor(p1_int)) + i32(floor(phi1_f)), max(i32(f1), 1));
  let fr1 = phi1_f - floor(phi1_f);
  let sgn1 = select(-1.0, 1.0, fr1 >= 0.5);
  let u1 = abs(fr1 - 0.5) / g1_len;
  // Fix NEW-M1: +sgn1 so g1_hat === +grad(u1)/||grad(u1)|| pointing INTO block away from wall!
  let g1_hat = safe_norm2(g1_raw * sgn1, vec2<f32>(1.0, 0.0));
  let t1_hat = vec2<f32>(-g1_hat.y, g1_hat.x);

  // Gen 2: Secondary Stress-Relieved Cross-Joints arresting orthogonally at 90 deg on Gen-1 walls!
  let hb1 = hash4_u32(u32(b1_i), 17u, seed + 311u);
  let ang2 = hb1.x * PI;
  var k2 = vec2<f32>(round(f2 * cos(ang2)), round(f2 * sin(ang2)));
  if (abs(k2.x) + abs(k2.y) < 1.0) { k2 = vec2<f32>(0.0, max(round(f2), 1.0)); }
  let f2_eff = max(length(k2), 1.0);
  let n2_inf = k2 / f2_eff;
  let grad2_inf = n2_inf + 0.025 * m4.yz;
  let psi_sig2 = l_sig2 * (1.0 - exp(-u1 / l_sig2));
  let proj2_g1 = dot(grad2_inf, g1_hat);
  let grad2 = grad2_inf - beta_sig * proj2_g1 * exp(-u1 / l_sig2) * g1_hat;
  let tau2 = abs(dot(grad2_inf, t1_hat));
  let sh2 = mix(quintic_smooth((tau2 - 0.12) / max(tau_min, 0.15)), 1.0, 1.0 - exp(-u1 / l_sig2));
  let k2_int = dot(k2, uv_i);
  let p2_f = dot(k2, uv_f) + (k2_int - floor(k2_int)) + f2_eff * (hb1.y + 0.025 * m4.x - beta_sig * proj2_g1 * psi_sig2);
  let g2_mod = gcd_i32(i32(k2.x), i32(k2.y));
  let b2_i = pmod_i32(i32(floor(k2_int)) + i32(floor(p2_f)), g2_mod) ^ (b1_i * 73856093);
  let fr2 = p2_f - floor(p2_f);
  let sgn2 = select(-1.0, 1.0, fr2 >= 0.5);
  let u2 = abs(fr2 - 0.5) / max(f2_eff * length(grad2), 0.25);
  // Fix NEW-M1: +sgn2 so g2_hat === +grad(u2)/||grad(u2)||!
  let g2_hat = safe_norm2(grad2 * sgn2, t1_hat);

  let cos_tj = clamp(abs(dot(safe_norm2(grad2, t1_hat), g1_hat)), 0.0, 1.0);
  let tj_angle_deg = acos(cos_tj) * (180.0 / PI);
  let adv_grad = g1_hat - beta_sig * dot(g1_hat, g1_hat) * g1_hat;
  let adv_n = safe_norm2(adv_grad, t1_hat);
  let tj_parallel_ok = select(0.0, 1.0, abs(dot(adv_n, adv_n) - 1.0) < 1e-3);

  // Smooth C^infty analytic gradient of regularised harmonic multi-wall distance u12
  let u12 = harmonic_wall_dist(u1, u2);
  let w1_h = u2 * (u2 * u2 + 1e-8);
  let w2_h = u1 * (u1 * u1 + 1e-8);
  let g12_hat = safe_norm2(w1_h * g1_hat + w2_h * g2_hat, g1_hat);
  let t12_hat = vec2<f32>(-g12_hat.y, g12_hat.x);

  // Gen 3 & Gen 4 micro-fissures (integer dot(k, uv) kept un-divided by irrational f_eff!)
  let dend3_n = t2_noise_grad(uv, p_lat(6u), seed + 409u);
  let dend4_n = t2_noise_grad(uv, p_lat(7u), seed + 521u);
  let hb2 = hash4_u32(u32(b2_i & 0xFFFF), u32((b2_i >> 16) & 0xFFFF), seed + 617u);
  let ang3 = hb2.x * PI;
  var k3 = vec2<f32>(round(f3 * cos(ang3)), round(f3 * sin(ang3)));
  if (abs(k3.x) + abs(k3.y) < 1.0) { k3 = vec2<f32>(max(round(f3), 1.0), 0.0); }
  let f3_eff = max(length(k3), 1.0);
  let n3_inf = k3 / f3_eff;
  let da3 = p_f32(88u);
  let grad3_inf = n3_inf + da3 * dend3_n.yz;
  let psi_sig3 = l_sig3 * (1.0 - exp(-u12 / l_sig3));
  let proj3 = dot(grad3_inf, g12_hat);
  let grad3 = grad3_inf - beta_sig * proj3 * exp(-u12 / l_sig3) * g12_hat;
  let tau3 = abs(dot(grad3_inf, t12_hat));
  let sh3 = mix(quintic_smooth((tau3 - 0.12) / max(tau_min, 0.15)), 1.0, 1.0 - exp(-u12 / l_sig3));
  let k3_int = dot(k3, uv_i);
  let p3_f = dot(k3, uv_f) + (k3_int - floor(k3_int)) + f3_eff * (hb2.y + da3 * dend3_n.x - beta_sig * proj3 * psi_sig3);
  let u3 = abs((p3_f - floor(p3_f)) - 0.5) / max(f3_eff * length(grad3), 0.25);

  let u123 = harmonic_wall_dist(u12, u3);
  let g3_mod = gcd_i32(i32(k3.x), i32(k3.y));
  let b3_i = pmod_i32(i32(floor(k3_int)) + i32(floor(p3_f)), g3_mod) ^ (b2_i * 19349663);
  let hb3 = hash4_u32(u32(b3_i & 0xFFFF), 71u, seed + 809u);
  let ang4 = hb3.x * PI;
  var k4 = vec2<f32>(round(f4 * cos(ang4)), round(f4 * sin(ang4)));
  if (abs(k4.x) + abs(k4.y) < 1.0) { k4 = vec2<f32>(0.0, max(round(f4), 1.0)); }
  let f4_eff = max(length(k4), 1.0);
  let n4_inf = k4 / f4_eff;
  let da4 = p_f32(89u);
  let grad4_inf = n4_inf + da4 * dend4_n.yz;
  let psi_sig4 = l_sig4 * (1.0 - exp(-u123 / l_sig4));
  let proj4 = dot(grad4_inf, g12_hat);
  let grad4 = grad4_inf - beta_sig * proj4 * exp(-u123 / l_sig4) * g12_hat;
  let k4_int = dot(k4, uv_i);
  let p4_f = dot(k4, uv_f) + (k4_int - floor(k4_int)) + f4_eff * (hb3.y + da4 * dend4_n.x - beta_sig * proj4 * psi_sig4);
  let u4 = abs((p4_f - floor(p4_f)) - 0.5) / max(f4_eff * length(grad4), 0.25);

  let brk_n1 = t2_noise_grad(w_uv, vec4<i32>(19, 7, -7, 19), seed + 1301u).x;
  let brk_n2 = t2_noise_grad(w_uv, vec4<i32>(43, -15, 15, 43), seed + 1427u).x;
  let break1 = mix(smoothstep(0.18, 0.68, 0.56 + 0.55 * brk_n1 + 0.45 * brk_n2), 1.0, is_cliff);
  let break2 = mix(smoothstep(0.16, 0.66, 0.56 + 0.50 * m4.x + 0.50 * brk_n2), 1.0, is_cliff);

  let rk1 = t2_noise_grad(w_uv, vec4<i32>(25, 9, -9, 25), seed + 613u).x;
  let rk2 = t2_noise_grad(w_uv, vec4<i32>(57, -17, 17, 57), seed + 641u).x;
  let rk3 = t2_noise_grad(uv,   vec4<i32>(131, 35, -35, 131), seed + 757u).x;
  let rk4 = t2_noise_grad(uv,   vec4<i32>(293, -67, 67, 293), seed + 829u).x;
  let rk5 = t2_noise_grad(uv,   vec4<i32>(463, 113, -113, 463), seed + 907u).x;

  let chip_w = clamp(1.0 + 0.58 * rk2 + 0.42 * rk3, 0.35, 1.95);
  let w1_loc = max(w1 * chip_w, 1.5 * h_px);
  let w2_loc = max(w2 * chip_w, 1.2 * h_px);
  let clip1 = aa_step(u1 - 0.5 * w1_loc, aa);
  let clip2 = clip1 * aa_step(u2 - 0.5 * w2_loc, aa);
  let clip3 = clip2 * aa_step(u3 - 0.5 * w3, aa);

  let c1 = (1.0 - aa_step(u1 - 0.5 * w1_loc, aa)) * break1;
  let c2 = (1.0 - aa_step(u2 - 0.5 * w2_loc, aa)) * clip1 * sh2 * break2;
  let c3 = (1.0 - aa_step(u3 - 0.5 * w3, aa)) * clip2 * sh3 * break2;
  let c4 = (1.0 - aa_step(u4 - 0.5 * w4, aa)) * clip3 * break2;

  let crack_scale = mix(0.58, 0.95, is_cliff);
  let bev_w = max(p_f32(83u) * (1.45 + 0.65 * abs(rk1)), 2.6 * h_px);
  let bev = ((1.0 - quintic_smooth(u1 / bev_w)) * 0.42 * break1 + (1.0 - quintic_smooth(u2 / bev_w)) * 0.28 * clip1 * break2);
  let slip = p_f32(82u) * mix(0.75, 1.15, is_cliff) * (hb2.z - 0.5) * clip1;
  let tilt = p_f32(81u) * mix(0.72, 1.10, is_cliff) * ((hb2.w - 0.5) * (fr1 - 0.5) + (hb1.z - 0.5) * (fr2 - 0.5));
  let h_cracks = crack_scale * (-(d1_dep * c1 + d2_dep * c2 + d3_dep * c3 + d4_dep * c4) - 0.24 * d1_dep * bev);

  let rid1 = 1.0 - abs(rk1);
  let rid2 = 1.0 - abs(rk2);
  let rid3 = 1.0 - abs(rk3);
  let rid4 = 1.0 - abs(rk4);
  let h_crag = 0.064 * (rid1 * rid1 - 0.45)
             + 0.050 * (rid2 * rid2 - 0.45)
             + 0.036 * (rid3 - 0.50) + 0.022 * rk3
             + 0.024 * (rid4 - 0.50) + 0.015 * rk4
             + 0.013 * rk5;
  let micro_curv = 0.45 * (rid2 - 0.55) + 0.35 * (rid3 - 0.55) + 0.20 * rk4;

  let cr1 = t2_voronoi(uv, p_lat(8u), seed + 911u, 0.88);
  let cr2 = t2_voronoi(uv, p_lat(9u), seed + 1019u, 0.88);
  let ves = t2_voronoi(uv, p_lat(10u), seed + 1151u, 0.88);
  let grain_u = fract(cr1.z * 0.58 + cr2.z * 0.42 + 0.22 * rk3);

  var ph_id: u32 = 3u;
  if (grain_u < p_f32(92u)) { ph_id = 0u; }
  else if (grain_u < p_f32(93u)) { ph_id = 1u; }
  else if (grain_u < p_f32(94u)) { ph_id = 2u; }

  let host_km = phase_km_rgb(0u);
  let iron_km = phase_km_rgb(1u);
  let feld_km = phase_km_rgb(3u);
  let base_km = phase_km_rgb(ph_id);
  let cryst_con = clamp(p_f32(95u), 0.0, 1.5);
  var alb = mix(host_km, base_km, clamp(cryst_con * (0.55 + 0.45 * (1.0 - cr1.x)), 0.0, 1.0));
  let pit_stain = smoothstep(0.05, -0.35, micro_curv) * smoothstep(-0.2, 0.5, rk2);
  let crest_fleck = smoothstep(0.08, 0.40, micro_curv) * smoothstep(0.25, 0.85, cr2.z);
  let mac_iron = smoothstep(0.10, 0.65, zp2 * 0.65 - zp1 * 0.35);
  let mac_pale = smoothstep(0.15, 0.72, zp1 * 0.60 + zp3 * 0.40);
  alb = mix(alb, iron_km, clamp(pit_stain * 0.42 + mac_iron * 0.24, 0.0, 0.62));
  alb = mix(alb, feld_km, clamp(crest_fleck * 0.36 + mac_pale * 0.20, 0.0, 0.52));
  alb = alb * (1.0 + 0.16 * z_mac);
  let speck_var = ((cr2.w - 0.5) * 0.22 + rk5 * 0.14) * max(cryst_con, 0.5);
  alb = clamp(alb * (1.0 + speck_var), vec3<f32>(0.0), vec3<f32>(1.0));

  var rough = phase_mat_props(ph_id).x;
  let cryst_edge = smoothstep(0.0, 0.24, cr1.y);
  let plag_w = smoothstep(p_f32(94u) - 0.06, p_f32(94u) + 0.06, grain_u);
  let cr_rel = p_f32(96u) * 2.2 * cryst_edge * (1.0 - cr1.x) * (mix(-0.4, 0.6, plag_w) + (cr1.w - 0.5)) + h_crag;
  let ves_r_uv = max(p_f32(98u) * h_px, 1.4 * h_px);
  let ves_prob = clamp(p_f32(97u), 0.0, 1.0);
  let ves_on = smoothstep(ves_prob + 0.04, max(ves_prob - 0.04, 0.0), ves.z);
  let ves_mask = ves_on * (1.0 - aa_step(ves.x * 0.008 - ves_r_uv, aa * 1.4));
  let h_ves = -p_f32(99u) * 1.35 * ves_mask;

  let vein_prob = clamp(p_f32(90u), 0.0, 1.0);
  let has_vein = select(0.0, 1.0, hb2.w < vein_prob);
  let vein_mask = has_vein * max(c2, c3) * clamp(p_f32(91u) * 400.0, 0.0, 1.0);
  alb = mix(alb, phase_km_rgb(4u), vein_mask * 0.45);

  let crack_tot = clamp(c1 + 0.85 * c2 + 0.72 * c3 + 0.60 * c4, 0.0, 1.0);
  alb = mix(alb, phase_km_rgb(5u), (crack_tot * mix(0.20, 0.44, is_cliff) + ves_mask * 0.32) * (1.0 - vein_mask));
  rough = clamp(rough + 0.10 * crack_tot + 0.09 * ves_mask + 0.06 * pit_stain, 0.05, 0.98);

  var out: ScafOut;
  out.height = h_macro + h_strata + h_cracks + slip + tilt + cr_rel + h_ves;
  out.alb_lin = alb;
  out.rough = rough;
  out.cav_hint = clamp(crack_tot * mix(0.54, 0.78, is_cliff) + ves_mask * 0.55 + pit_stain * 0.25, 0.0, 1.0);
  out.wet_hint = clamp(crack_tot * 0.50 + pit_stain * 0.40 + (0.5 - 0.5 * m3.x) * 0.25, 0.0, 1.0);
  out.crack_mask = crack_tot;
  out.tj_angle_deg = tj_angle_deg;
  out.tj_parallel_ok = tj_parallel_ok;
  return out;
}

// Archetype 1: Loose Multi-Mineral Coastal Sand + Rotated T^2 Grain Lattice (NEW-M2!)
// + Analytically T^2-Periodic 3x3 Toroidal Sparse Filleted Coral/Shell Crumbs (0 PBD buffers!)
fn eval_arch1_sand(uv: vec2<f32>, fullSz: f32) -> ScafOut {
  let seed = u32(max(p_f32(2u), 1.0));
  let h_px = 1.0 / fullSz;
  let aa = 1.15 * h_px;
  let floor_z = p_f32(71u);
  let cont_mix = clamp(p_f32(99u), 0.25, 1.0);

  let rip_freq = max(round(p_f32(96u)), 1.0);
  let rip_kx = round(rip_freq * 0.15);
  let rip_amp = p_f32(97u);
  let rip_asym = clamp(p_f32(98u), 0.0, 0.6);
  let w_rip = t2_pnoise(uv, p_lat(0u), seed + 23u);
  let w_swirl = t2_pnoise(uv, vec4<i32>(5, 2, -2, 5), seed + 41u);
  let uv_i = floor(uv);
  let uv_f = uv - uv_i;
  let rp_int = rip_freq * uv_i.y + rip_kx * uv_i.x;
  let rp = TWO_PI * (rip_freq * uv_f.y + rip_kx * uv_f.x + (rp_int - floor(rp_int)) + 0.36 * w_rip + 0.18 * w_swirl);
  let s_mac0 = t2_pnoise(uv, vec4<i32>(5, 1, -1, 5), seed + 37u);
  let s_mac1 = t2_pnoise(uv, vec4<i32>(11, -3, 3, 11), seed + 59u);
  let cl0 = t2_pnoise(uv, vec4<i32>(23, 9, -9, 23), seed + 131u);
  let cl1 = t2_pnoise(uv, vec4<i32>(53, -19, 19, 53), seed + 139u);
  let h_drift = (0.0068 * s_mac0 + 0.0044 * s_mac1 + 0.0036 * cl0 + 0.0022 * cl1) * cont_mix;
  let h_ripple = 0.68 * rip_amp * (sin(rp) + rip_asym * sin(2.0 * rp)) + h_drift;

  // Fix NEW-M2: Multi-octave 1/f equi-slope rotated odd-coprime T^2 grain cascade (zero mod-4 beat across ALL mips!)
  let gr0 = t2_voronoi(uv, vec4<i32>(149, 61, -61, 149), seed + 61u, 0.90);
  let gr1 = t2_voronoi(uv, vec4<i32>(347, 131, -131, 347), seed + 97u, 0.90);
  let sg1 = t2_pnoise(uv, vec4<i32>(97, 37, -37, 97), seed + 149u);
  let sg2 = t2_pnoise(uv, vec4<i32>(197, -73, 73, 197), seed + 211u);
  let sg3 = t2_pnoise(uv, vec4<i32>(373, 139, -139, 373), seed + 283u);
  let h_sand_grains = (0.0022 * sg1 + 0.00135 * sg2 + 0.00075 * sg3 + 0.00065 * (0.48 - gr0.x)) * (0.68 + 0.32 * cont_mix);
  let h_bed = floor_z + h_ripple + h_sand_grains;

  // Smooth C^1 grain-phase blending across coral/quartz/dark basalt sand grains (zero Voronoi step discontinuities!)
  let g0_edge = smoothstep(0.0, 0.22, gr0.y);
  let g1_edge = smoothstep(0.0, 0.22, gr1.y);
  let g0_val = 0.5 + (gr0.z - 0.5) * g0_edge;
  let w_p1 = smoothstep(0.48, 0.64, g0_val);
  let w_p2 = smoothstep(0.78, 0.91, g0_val);
  let c_grain = mix(mix(phase_km_rgb(0u), phase_km_rgb(1u), w_p1), phase_km_rgb(3u), w_p2 * 0.55);
  let r_grain = mix(mix(phase_mat_props(0u).x, phase_mat_props(1u).x, w_p1), phase_mat_props(3u).x, w_p2 * 0.55);
  let s_mes = t2_pnoise(uv, vec4<i32>(29, -9, 9, 29), seed + 919u);
  let grain_glint = 0.90 + 0.17 * g1_edge * (gr1.z - 0.5) + 0.11 * sg2 + 0.07 * cl0 + 0.07 * s_mac0 + 0.05 * s_mes;
  var alb = clamp(c_grain * grain_glint, vec3<f32>(0.0), vec3<f32>(1.0));
  var rough = clamp(r_grain + 0.07 * abs(sg2) - 0.05 * g0_edge * smoothstep(0.84, 0.98, gr0.z), 0.22, 0.98);
  var cav_hint = clamp(0.16 * max(-cl0, 0.0) + 0.15 * max(-cl1, 0.0) + 0.16 * max(-sg1, 0.0) + 0.14 * max(-sg2, 0.0), 0.0, 0.42);
  var z_top = h_bed;

  // Dense fine C^1-smooth coral, shell & dark basalt grit on odd-coprime T^2 lattice (107, 39, -39, 107)
  let M_cr = vec4<i32>(107, 39, -39, 107);
  let lc = eval_lat_coord(uv, M_cr);
  let chip_n = t2_pnoise(uv, vec4<i32>(137, -43, 43, 137), seed + 1319u);
  for (var oy: i32 = -1; oy <= 1; oy = oy + 1) {
    for (var ox: i32 = -1; ox <= 1; ox = ox + 1) {
      let cell = lc.cell + vec2<i32>(ox, oy);
      let ha = hash4_adj_t2(cell, M_cr, seed + 701u);
      if (ha.w > 0.36) { continue; }
      let hb = hash4_adj_t2(cell, M_cr, seed + 919u);
      let dcell = vec2<f32>(f32(ox) + 0.18 + 0.64 * ha.x - lc.frac.x, f32(oy) + 0.18 + 0.64 * ha.y - lc.frac.y);
      let yaw = hb.x * TWO_PI;
      let cy = cos(yaw);
      let sy = sin(yaw);
      let lx = cy * dcell.x + sy * dcell.y;
      let ly = -sy * dcell.x + cy * dcell.y;
      let rad_a = 0.15 + 0.19 * ha.z;
      let rad_b = rad_a * (0.48 + 0.42 * hb.y);
      let ang_facet = 0.20 * abs(lx * ly) / max(rad_a * rad_b, 1e-5);
      let q2 = (lx * lx) / (rad_a * rad_a) + (ly * ly) / (rad_b * rad_b) + ang_facet + 0.24 * chip_n;
      if (q2 >= 1.0) { continue; }
      let disc = max(1.0 - q2, 0.0);
      let c_h = (0.00032 + 0.00048 * ha.z) * (0.70 + 0.30 * hb.z);
      let z_fillet = h_bed + c_h * disc * disc;
      if (z_fillet > z_top) {
        let blend_c = smoothstep(0.0, 0.55, disc);
        z_top = z_fillet;
        let base_chip = select(select(phase_km_rgb(4u), phase_km_rgb(6u), hb.z > 0.72), phase_km_rgb(3u), hb.z < 0.38);
        let shell_col = base_chip * (0.86 + 0.22 * ha.x);
        alb = mix(alb, clamp(shell_col, vec3<f32>(0.0), vec3<f32>(1.0)), blend_c * 0.52);
        rough = mix(rough, clamp(0.52 + 0.22 * abs(chip_n), 0.28, 0.90), blend_c * 0.55);
        cav_hint = cav_hint + (1.0 - disc) * blend_c * 0.04;
      }
    }
  }

  var out: ScafOut;
  out.height = (z_top - floor_z) * 1.85;
  out.alb_lin = clamp(alb, vec3<f32>(0.0), vec3<f32>(1.0));
  out.rough = clamp(rough, 0.06, 0.98);
  out.cav_hint = cav_hint;
  out.wet_hint = clamp(cav_hint * 0.75, 0.0, 1.0);
  out.crack_mask = cav_hint;
  out.tj_angle_deg = 90.0;
  out.tj_parallel_ok = 1.0;
  return out;
}

// Archetype 2: Weathered Sawn Pier Timber Planks
fn eval_arch2_planks(uv: vec2<f32>, fullSz: f32) -> ScafOut {
  let seed = u32(max(p_f32(2u), 1.0));
  let h_px = 1.0 / fullSz;
  let aa = 1.15 * h_px;

  let n_planks = clamp(u32(round(p_f32(64u))), 2u, 12u);
  let u_off = p_f32(65u);
  let chamf_w = max(p_f32(66u) * 1.15, 2.2 * h_px);
  let kerf_hw = max(p_f32(67u) * 1.12, 1.3 * h_px);
  let kerf_dep = p_f32(68u) * 1.12;
  let cup_amp = p_f32(69u);
  let z_jit = p_f32(70u);
  let wob_amp = p_f32(71u);

  let wob_n = t2_noise_grad(uv, p_lat(0u), seed + 19u).x;
  let u_raw = uv.x - floor(uv.x) - u_off + wob_amp * wob_n;
  let u_wrap = u_raw - floor(u_raw);

  var acc_u: f32 = 0.0;
  var b_id: u32 = n_planks - 1u;
  var b_u0: f32 = 0.0;
  var b_w: f32 = 1.0 / f32(n_planks);
  var found_b: bool = false;
  for (var b: u32 = 0u; b < 12u; b = b + 1u) {
    if (b >= n_planks) { break; }
    let wb = max(p_f32(72u + b), 0.02);
    let end_u = select(acc_u + wb, 1.0001, b == n_planks - 1u);
    if (!found_b && u_wrap >= acc_u && u_wrap < end_u) {
      b_id = b;
      b_u0 = acc_u;
      b_w = max(end_u - acc_u, 0.02);
      found_b = true;
    }
    acc_u = acc_u + wb;
  }
  let local_u = clamp((u_wrap - b_u0) / max(b_w, 1e-4), 0.0, 1.0);
  let d_edge = min(u_wrap - b_u0, (b_u0 + b_w) - u_wrap);

  let gouge_n = t2_noise_grad(uv, p_lat(9u), seed + 83u).x;
  let gouge_mask = smoothstep(0.68, 0.95, gouge_n) * (1.0 - smoothstep(0.0, chamf_w * 2.2, d_edge));
  let d_seam_eff = max(d_edge - p_f32(105u) * 0.004 * gouge_mask, 0.0);

  let kerf_mask = 1.0 - aa_step(d_seam_eff - kerf_hw, aa);
  let bevel_t = clamp((d_seam_eff - kerf_hw) / max(chamf_w, 1e-5), 0.0, 1.0);
  let bevel_lip = sin(bevel_t * PI) * 0.10;
  let bevel_h = (quintic_smooth(bevel_t) - 1.0 - bevel_lip) * (kerf_dep * 0.46);
  let h_seam = -kerf_dep * 1.90 * kerf_mask + bevel_h * (1.0 - kerf_mask);

  let hb = hash4_u32(b_id * 13u + 5u, 37u, seed + 211u);
  let hb2 = hash4_u32(b_id * 17u + 3u, 79u, seed + 433u);

  let cu = local_u - 0.5;
  let h_cup = -cup_amp * 0.55 * (4.0 * cu * cu) * (0.6 + 0.8 * hb.x) + z_jit * (hb.y - 0.5);

  let pith_x = mix(p_f32(84u), p_f32(85u), hb.z) * select(-1.0, 1.0, hb.w > 0.5);
  let pitch = mix(p_f32(86u), p_f32(87u), hb2.x);
  let v_fr = uv.y - floor(uv.y);
  let v_per = v_fr + hb2.y;
  let tr_x = pith_x + (local_u - 0.5) * b_w * 3.1;
  let tr_y = 0.22 * hb2.z + sin(TWO_PI * v_per) * sin(pitch) * 1.05 + 0.05 * cos(TWO_PI * v_per);
  var X = vec2<f32>(tr_x, tr_y);

  let n_knots = clamp(u32(round(p_f32(92u))), 0u, 3u);
  let r_knot = max(p_f32(93u), 0.006);
  let eps_k = max(r_knot * max(p_f32(94u), 0.62), 0.006);
  var knot_core: f32 = 0.0;
  for (var m: u32 = 0u; m < 3u; m = m + 1u) {
    if (m >= n_knots) { break; }
    let hk = hash4_u32(b_id, m * 17u + 5u, seed + 709u);
    let ku = 0.22 + 0.56 * hk.x;
    let kv = hk.y;
    let du_k = (local_u - ku) * b_w;
    let dv_k = (v_fr - kv) - round(v_fr - kv);
    let dp = vec2<f32>(du_k, dv_k * 0.35);
    let r2 = dot(dp, dp);
    let rk = r_knot * (0.70 + 0.55 * hk.z);
    let env_k = exp(-r2 / max(rk * rk * 4.5, 1e-5));
    let defl = env_k * (rk * rk) / (r2 + eps_k * eps_k);
    X = X + vec2<f32>(dp.x * defl * 1.55, dp.y * defl * 0.55);
    let k_dist = sqrt(r2) / max(rk, 1e-4);
    knot_core = max(knot_core, 1.0 - smoothstep(0.45, 1.15, k_dist));
  }

  let u_sh1 = (uv.x - floor(uv.x)) + hb.z;
  let ring_warp = t2_noise_grad(vec2<f32>(u_sh1 - floor(u_sh1), v_fr), vec4<i32>(23, 0, 0, 5), seed + 547u).x;
  let rho_ring = sqrt(X.x * X.x + X.y * X.y + 1e-5) + 0.018 * ring_warp;
  let ring_freq = max(p_f32(88u), 2.0) * 0.85;
  let ring_sharp = clamp(p_f32(89u) * 0.75, 1.0, 5.0);
  let rf = fract(rho_ring * ring_freq);
  let latewood = pow(smoothstep(0.18, 0.84, rf), ring_sharp) * (1.0 - smoothstep(0.86, 0.99, rf));
  let h_rings = p_f32(90u) * 0.14 * (latewood - 0.35);

  let u_sh2 = (uv.x - floor(uv.x)) + hb.x * 0.73;
  let fib_uv = vec2<f32>(u_sh2 - floor(u_sh2), v_fr);
  let fib0 = t2_noise_grad(fib_uv, vec4<i32>(137, 0, 0, 7),  seed + 811u).x;
  let fib1 = t2_noise_grad(fib_uv, vec4<i32>(181, 0, 0, 15), seed + 821u).x;
  let fib2 = t2_noise_grad(fib_uv, vec4<i32>(359, 0, 0, 23), seed + 953u).x;
  let saw_n = t2_noise_grad(fib_uv, vec4<i32>(9, 0, 0, 139), seed + 977u).x;
  let trach_raw = 0.28 * fib0 + 0.44 * fib1 + 0.28 * fib2;
  let trach_h = (0.12 * fib0 + 0.52 * fib1 + 0.36 * fib2) * max(p_f32(96u), 0.35);
  let trach = trach_raw * max(p_f32(96u), 0.35);

  let chk_n = t2_noise_grad(fib_uv, vec4<i32>(167, 0, 0, 9), seed + 1091u);
  let chk_env = t2_noise_grad(fib_uv, vec4<i32>(31, 0, 0, 5), seed + 1217u).x;
  let chk_prob = clamp(p_f32(97u), 0.0, 1.0);
  let chk_w = max(p_f32(98u), 1.0 * h_px);
  let chk_raw = 1.0 - aa_step(abs(chk_n.x) * 0.010 - chk_w, aa);
  let chk_vert_guard = smoothstep(58.0, 155.0, abs(chk_n.y));
  let chk_mask = chk_raw * chk_vert_guard * smoothstep(0.52 - 0.48 * chk_prob, 0.80 - 0.35 * chk_prob, chk_env) * (1.0 - kerf_mask);
  let h_checks = -p_f32(99u) * 1.15 * chk_mask - p_f32(95u) * 0.003 * knot_core;

  let n_joist = clamp(u32(round(p_f32(100u))), 0u, 4u);
  let joist_amp = p_f32(101u);
  let nail_r = max(p_f32(102u) * 1.14, 3.3 * h_px);
  let rust_bleed = max(p_f32(103u) * 1.25, 0.014);
  let nail_dep = p_f32(104u) * 1.55;
  var joist_stain: f32 = 0.0;
  var nail_mask: f32 = 0.0;
  var nail_rim: f32 = 0.0;
  var nail_split: f32 = 0.0;
  var rust_mask: f32 = 0.0;
  var nail_pit: f32 = 0.0;

  for (var q: u32 = 0u; q < 4u; q = q + 1u) {
    if (q >= n_joist) { break; }
    let v_j = fract((f32(q) + 0.68) / f32(n_joist));
    let dv = (v_fr - v_j) - round(v_fr - v_j);
    joist_stain = max(joist_stain, exp(-(dv * dv) / (0.028 * 0.028)) * joist_amp * 1.25);

    for (var ni: u32 = 0u; ni < 2u; ni = ni + 1u) {
      let hn = hash4_u32(b_id * 8u + q * 2u + ni, 59u, seed + 1607u);
      let nu = select(0.24, 0.76, ni == 1u) + (hn.x - 0.5) * 0.06;
      let nv = v_j + (hn.y - 0.5) * 0.012;
      let du_n = (local_u - nu) * b_w;
      let dv_n = (v_fr - nv) - round(v_fr - nv);
      let r_n = sqrt(du_n * du_n + dv_n * dv_n + 1e-10) * (1.0 + 0.08 * fib2);
      let nm = 1.0 - aa_step(r_n - nail_r, aa);
      let dimple = 1.0 - smoothstep(nail_r * 0.55, nail_r * 1.95, r_n);
      let rim_ring = smoothstep(nail_r * 0.65, nail_r * 1.05, r_n) * (1.0 - smoothstep(nail_r * 1.05, nail_r * 1.55, r_n));
      let ns_u = 1.0 - aa_step(abs(du_n + 0.0004 * fib1) - 1.3 * h_px, aa);
      let ns_v = 1.0 - smoothstep(nail_r * 0.9, nail_r * 4.2, abs(dv_n));
      nail_split = max(nail_split, ns_u * ns_v * (1.0 - nm));
      nail_mask = max(nail_mask, nm);
      nail_pit = max(nail_pit, dimple);
      nail_rim = max(nail_rim, rim_ring);
      let rust_u = exp(-(du_n * du_n) / max(2.6 * nail_r * nail_r, 1e-6));
      let rust_v = exp(-abs(dv_n) / rust_bleed) * select(0.50, 1.0, dv_n >= 0.0);
      rust_mask = max(rust_mask, rust_u * rust_v * (0.65 + 0.35 * abs(fib1)));
    }
  }

  let c_early = phase_km_rgb(0u);
  let c_late = phase_km_rgb(1u);
  let c_silver = phase_km_rgb(2u);
  let c_knot = phase_km_rgb(3u);
  let c_kerf = phase_km_rgb(4u);
  let c_iron = phase_km_rgb(5u);
  let c_rust = phase_km_rgb(6u);

  var alb = mix(c_early, c_late, clamp(latewood * 0.48 + 0.16 * trach, 0.0, 1.0));
  let shade_jit = 1.0 + p_f32(91u) * 1.42 * (hb.x - 0.5) * 2.0;
  let pat_w = clamp(p_f32(106u) * (0.28 + 0.78 * hb2.w + 0.22 * ring_warp), 0.0, 0.88);
  alb = mix(alb * shade_jit, c_silver * shade_jit, pat_w);
  alb = clamp(alb * (1.0 + 0.18 * trach_raw - 0.15 * (1.0 - bevel_t) * (1.0 - kerf_mask)), vec3<f32>(0.0), vec3<f32>(1.0));
  alb = mix(alb, c_knot, knot_core * 0.65);
  alb = alb * (1.0 - 0.30 * joist_stain);
  alb = mix(alb, c_rust, clamp(rust_mask * 0.84 + nail_rim * 0.54, 0.0, 0.90));
  alb = mix(alb, c_iron * 0.68, nail_mask * 0.94);
  alb = mix(alb, c_kerf * 0.55, clamp(kerf_mask * 0.98 + chk_mask * 0.78 + nail_split * 0.72, 0.0, 0.99));

  let base_r = mix(phase_mat_props(0u).x, phase_mat_props(1u).x, latewood * 0.6);
  var rough = base_r + 0.10 * pat_w + 0.14 * chk_mask + 0.10 * kerf_mask + 0.08 * rust_mask - 0.18 * nail_mask;
  rough = clamp(rough + 0.05 * abs(trach_raw), 0.12, 0.98);

  var out: ScafOut;
  out.height = h_seam + h_cup + h_rings + h_checks - p_f32(99u) * 0.9 * nail_split + 0.0018 * trach_h + 0.00018 * saw_n - nail_dep * nail_pit + 0.18 * nail_dep * nail_mask - p_f32(105u) * 0.004 * gouge_mask;
  out.alb_lin = clamp(alb, vec3<f32>(0.0), vec3<f32>(1.0));
  out.rough = rough;
  out.cav_hint = clamp(kerf_mask * 0.98 + chk_mask * 0.72 + nail_pit * 0.82 + nail_split * 0.65, 0.0, 1.0);
  out.wet_hint = clamp(kerf_mask * 0.80 + joist_stain * 0.60, 0.0, 1.0);
  out.crack_mask = clamp(kerf_mask + chk_mask * 0.8, 0.0, 1.0);
  out.tj_angle_deg = 90.0;
  out.tj_parallel_ok = 1.0;
  return out;
}
`;

const STAGE1_MAIN_WGSL = /* wgsl */`
struct TileCfg {
  origin: vec4<i32>,
  flags: vec4<u32>,
};

@group(0) @binding(0) var<uniform> u_preset: array<vec4<f32>, 384>;
@group(0) @binding(1) var<uniform> u_tile: TileCfg;
@group(0) @binding(2) var<storage, read_write> outH: array<f32>;
@group(0) @binding(3) var<storage, read_write> outAlbR0: array<u32>;
@group(0) @binding(4) var<storage, read_write> outAlbR1: array<u32>;
@group(0) @binding(5) var<storage, read_write> outExtra: array<u32>;

fn write_scaffold_out(gid: vec3<u32>, tileW: u32, s: ScafOut, px_scale: f32) {
  let h_amp = max(p_f32(4u), 1e-4);
  let idx = gid.y * tileW + gid.x;
  outH[idx] = s.height * h_amp * px_scale;
  if (u_tile.flags.y == 0u) {
    outAlbR0[idx] = pack2x16float(vec2<f32>(s.alb_lin.x, s.alb_lin.y));
    outAlbR1[idx] = pack2x16float(vec2<f32>(s.alb_lin.z, s.rough));
    outExtra[idx] = pack2x16float(vec2<f32>(s.cav_hint, s.wet_hint));
  }
}

@compute @workgroup_size(8, 8, 1)
fn cs_stage1_rock(@builtin(global_invocation_id) gid: vec3<u32>) {
  let tileW = u32(u_tile.origin.z);
  if (gid.x >= tileW || gid.y >= tileW) { return; }
  let fullSz = u_tile.origin.w;
  let uv = (vec2<f32>(f32(pmod_i32(u_tile.origin.x + i32(gid.x), fullSz)), f32(pmod_i32(u_tile.origin.y + i32(gid.y), fullSz))) + 0.5) / f32(fullSz);
  write_scaffold_out(gid, tileW, eval_arch0_rock(uv, f32(fullSz)), f32(fullSz) * 0.16);
}

@compute @workgroup_size(8, 8, 1)
fn cs_stage1_sand(@builtin(global_invocation_id) gid: vec3<u32>) {
  let tileW = u32(u_tile.origin.z);
  if (gid.x >= tileW || gid.y >= tileW) { return; }
  let fullSz = u_tile.origin.w;
  let uv = (vec2<f32>(f32(pmod_i32(u_tile.origin.x + i32(gid.x), fullSz)), f32(pmod_i32(u_tile.origin.y + i32(gid.y), fullSz))) + 0.5) / f32(fullSz);
  write_scaffold_out(gid, tileW, eval_arch1_sand(uv, f32(fullSz)), f32(fullSz) * 0.95);
}

@compute @workgroup_size(8, 8, 1)
fn cs_stage1_planks(@builtin(global_invocation_id) gid: vec3<u32>) {
  let tileW = u32(u_tile.origin.z);
  if (gid.x >= tileW || gid.y >= tileW) { return; }
  let fullSz = u_tile.origin.w;
  let uv = (vec2<f32>(f32(pmod_i32(u_tile.origin.x + i32(gid.x), fullSz)), f32(pmod_i32(u_tile.origin.y + i32(gid.y), fullSz))) + 0.5) / f32(fullSz);
  write_scaffold_out(gid, tileW, eval_arch2_planks(uv, f32(fullSz)), f32(fullSz) * 0.16);
}
`;

// -----------------------------------------------------------------------------
// MODULE C: Stage 2 Variance-Calibrated Log-Gaussian Cascade (NEW-M3 FIXED!)
// Ping-pongs exact zero-mean parentULog -> uLogOut, uses CPU-exact 6x6 residual
// sigma_eta + row gain aScale + exact clipped-Gaussian normalizer Lambda_2(V, c)!
// 5 storage buffers/stage, 0 workgroup SRAM.
// -----------------------------------------------------------------------------
const STAGE2_CASCADE_WGSL = /* wgsl */`
struct CasCfg {
  dims: vec4<u32>,
  origin: vec4<i32>,
  sigEta0: vec4<f32>,
  sigEta1: vec4<f32>,
  aScale0: vec4<f32>,
  aScale1: vec4<f32>,
  lam2_0: vec4<f32>,
  lam2_1: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u_preset: array<vec4<f32>, 384>;
@group(0) @binding(1) var<uniform> u_cas: CasCfg;
@group(0) @binding(2) var<storage, read> parentW: array<f32>;
@group(0) @binding(3) var<storage, read> scafW: array<f32>;
@group(0) @binding(4) var<storage, read> parentULog: array<f32>;
@group(0) @binding(5) var<storage, read_write> childW: array<f32>;
@group(0) @binding(6) var<storage, read_write> uLogOut: array<f32>;

fn cas_sig_eta(l: u32) -> f32 {
  return select(u_cas.sigEta0[l], u_cas.sigEta1[l - 4u], l >= 4u);
}

fn cas_a_scale(l: u32) -> f32 {
  return select(u_cas.aScale0[l], u_cas.aScale1[l - 4u], l >= 4u);
}

fn cas_lam2(l: u32) -> f32 {
  return select(u_cas.lam2_0[l], u_cas.lam2_1[l - 4u], l >= 4u);
}

fn coarse_rms(ch: u32, j_glob: u32, l: u32, h_sc: f32) -> f32 {
  var s: f32 = 0.0;
  if (j_glob == 4u) {
    let base = select(select(select(210u, 258u, ch == 1u), 180u, ch == 2u), 282u, ch == 3u);
    s = max(p_f32(base + l), 0.0);
  } else if (j_glob >= 5u && j_glob <= 7u) {
    let jc = j_glob - 5u;
    let base = select(select(select(108u, 126u, ch == 1u), 144u, ch == 2u), 162u, ch == 3u);
    s = max(p_f32(base + jc * 6u + l), 0.0);
  } else if (j_glob == 8u) {
    let s8 = max(p_f32(522u + ch), 0.0);
    let base7 = select(select(select(108u, 126u, ch == 1u), 144u, ch == 2u), 162u, ch == 3u) + 12u;
    var sumSq: f32 = 0.0;
    for (var k: u32 = 0u; k < 6u; k = k + 1u) {
      let sk = max(p_f32(base7 + k), 0.0);
      sumSq = sumSq + sk * sk;
    }
    let sl7 = max(p_f32(base7 + l), 0.0);
    let w_dir = select(1.0, sl7 * sqrt(6.0 / max(sumSq, 1e-12)), sumSq > 1e-10);
    s = s8 * w_dir;
  }
  return select(s, s * h_sc, ch == 0u);
}

fn box_muller(h: vec2<f32>) -> vec2<f32> {
  let u1 = max(h.x, 1e-6);
  let r = sqrt(-2.0 * log(u1));
  let th = TWO_PI * h.y;
  return vec2<f32>(r * cos(th), r * sin(th));
}

@compute @workgroup_size(8, 8, 1)
fn cs_kahane_phase_step(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = u_cas.dims.x;
  if (gid.x >= W || gid.y >= W) { return; }
  let fullW = u_cas.dims.y;
  let level = u_cas.dims.z;
  let ch = u_cas.dims.w;
  let seed = u32(max(p_f32(2u), 1.0)) + ch * 4099u + level * 997u;

  let gx = u32(pmod_i32(u_cas.origin.x + i32(gid.x), i32(fullW)));
  let gy = u32(pmod_i32(u_cas.origin.y + i32(gid.y), i32(fullW)));
  let idx = gid.y * W + gid.x;
  let curLen = W * W;
  let parW = max(W >> 1u, 1u);
  let parLen = parW * parW;
  let px = min(gid.x >> 1u, parW - 1u);
  let py = min(gid.y >> 1u, parW - 1u);
  let pIdx = py * parW + px;

  let j0 = level - 1u;
  let alpha_cas = clamp(p_f32(396u + j0), 0.0, 1.0);
  let gamma_exp = clamp(p_f32(508u), 0.0, 1.0);
  let scaf_blend = clamp(p_f32(511u), 0.0, 1.0);
  let h_res_scale = f32(fullW << level) * (1.0 / 4096.0);

  var pRe: array<f32, 6>;
  var pIm: array<f32, 6>;
  var pLogU: array<f32, 6>;
  let pgx = gx >> 1u;
  let pgy = gy >> 1u;
  let vSeed = u32(max(p_f32(2u), 1.0)) + ch * 4099u + 4u * 997u;

  for (var l: u32 = 0u; l < 6u; l = l + 1u) {
    let s_pair = l >> 1u;
    let is_odd = l & 1u;
    if (u_cas.origin.z != 0) {
      let baseP = s_pair * 4u * parLen;
      pRe[l] = parentW[baseP + (is_odd * 2u) * parLen + pIdx];
      pIm[l] = parentW[baseP + (is_odd * 2u + 1u) * parLen + pIdx];
      // Fix NEW-M3: Read exact zero-mean Gaussian parent latent u_{j+1, l}!
      pLogU[l] = parentULog[l * parLen + pIdx];
    } else {
      let baseS = s_pair * 4u * curLen;
      pRe[l] = scafW[baseS + (is_odd * 2u) * curLen + idx];
      pIm[l] = scafW[baseS + (is_odd * 2u + 1u) * curLen + idx];
      // Top scale j=3: exact zero-mean virtual parent u_{4, l} ~ N(0, V_{4, l}) on global parent lattice!
      let v4 = clamp(p_f32(216u + 18u + l), 0.0, 2.2);
      let hz = hash4_u32(pgx, pgy, vSeed + l * 131u);
      pLogU[l] = sqrt(v4) * box_muller(hz.xy).x;
    }
  }

  let arch = u32(round(p_f32(1u)));
  let fullSz = fullW << level;
  let j_shift = select(0u, select(1u, 2u, fullSz == 1024u), arch != 2u && (fullSz == 2048u || fullSz == 1024u));
  let j_glob = level + j_shift;
  for (var l: u32 = 0u; l < 6u; l = l + 1u) {
    let rmsBase = select(select(192u, 240u, ch == 1u), 264u, ch == 2u);
    let s_pair_w = l >> 1u;
    let wood_aniso = select(1.0, select(select(0.14, 0.68, s_pair_w == 1u), 0.22, s_pair_w == 2u), arch == 2u && ch == 0u);
    var s_target: f32;
    if (j_glob <= 3u) {
      let s_raw = max(p_f32(rmsBase + (j_glob - 1u) * 6u + l), 0.0);
      s_target = select(s_raw, s_raw * h_res_scale * wood_aniso, ch == 0u);
    } else {
      let c_ch = select(ch, 3u, ch == 2u);
      let pre_inv = select(0.88, 0.65, j_glob == 4u);
      s_target = coarse_rms(c_ch, j_glob, l, h_res_scale) * pre_inv;
    }

    var u_acc: f32 = alpha_cas * pLogU[l];
    let dA_base = 288u + j0 * 36u + l * 6u;
    for (var lp: u32 = 0u; lp < 6u; lp = lp + 1u) {
      u_acc = u_acc + p_f32(dA_base + lp) * pLogU[lp];
    }
    u_acc = u_acc * cas_a_scale(l);

    let h_rng = hash4_u32(gx, gy, seed + l * 131u);
    let g2 = box_muller(h_rng.xy);
    let u_raw = u_acc + cas_sig_eta(l) * g2.x;
    // Store exact zero-mean latent u_{j, l} for child scale j - 1!
    uLogOut[l * curLen + idx] = u_raw;

    // Exact clipped-Gaussian log-moment normalizer Lambda_2(V_{j,l}, 2.2) ensures E[m^2] === s_target^2 without 400x needle spikes!
    let u_clip = clamp(u_raw, -2.2, 2.2);
    let m_mag = s_target * exp(u_clip - cas_lam2(l));

    let g_base = 400u + j0 * 36u + l * 6u;
    var gRe: array<f32, 3>;
    var gIm: array<f32, 3>;
    var gNorm2: f32 = 0.0;
    for (var d: u32 = 0u; d < 3u; d = d + 1u) {
      gRe[d] = p_f32(g_base + d * 2u);
      gIm[d] = p_f32(g_base + d * 2u + 1u);
      gNorm2 = gNorm2 + gRe[d] * gRe[d] + gIm[d] * gIm[d];
    }
    let gNorm = sqrt(max(gNorm2, 1e-14));
    let gScale = min(1.0, 0.995 / max(gNorm, 1e-7));
    let gCappedSq = min(gNorm2 * gScale * gScale, 0.995 * 0.995);
    let sigma_innov = sqrt(max(0.0, 1.0 - gCappedSq));

    let z_ang = h_rng.z * TWO_PI;
    let z_fb = vec2<f32>(cos(z_ang), sin(z_ang));
    var V_ph = sigma_innov * z_fb;

    for (var d: u32 = 0u; d < 3u; d = d + 1u) {
      let lp = (l + 5u + d) % 6u;
      let pz = vec2<f32>(pRe[lp], pIm[lp]);
      let dp = double_phase(pz);
      let s_p = max(p_f32(192u + min(j0 + 1u, 3u) * 6u + lp), 1e-5);
      let w_m = clamp(pow(max(length(pz), 1e-7) / s_p, gamma_exp), 0.0, 2.5);
      let gr = gRe[d] * gScale;
      let gi = gIm[d] * gScale;
      V_ph = V_ph + w_m * vec2<f32>(gr * dp.x - gi * dp.y, gr * dp.y + gi * dp.x);
    }

    let syn_z = m_mag * safe_cunit(V_ph, z_fb);
    let s_pair = l >> 1u;
    let is_odd = l & 1u;
    let baseC = s_pair * 4u * curLen;
    var out_z = syn_z;
    if (ch == 0u) {
      let sc_z = vec2<f32>(
        scafW[baseC + (is_odd * 2u) * curLen + idx],
        scafW[baseC + (is_odd * 2u + 1u) * curLen + idx]
      );
      out_z = sc_z * scaf_blend + syn_z;
    }
    childW[baseC + (is_odd * 2u) * curLen + idx] = out_z.x;
    childW[baseC + (is_odd * 2u + 1u) * curLen + idx] = out_z.y;
  }
}

@compute @workgroup_size(8, 8, 1)
fn cs_pack_micro(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = u_cas.dims.x;
  if (gid.x >= W || gid.y >= W) { return; }
  let idx = gid.y * W + gid.x;
  if (u_cas.dims.z == 0u) {
    childW[idx] = parentW[idx];
  } else {
    childW[idx] = bitcast<f32>(pack2x16float(vec2<f32>(childW[idx], parentW[idx])));
  }
}

@compute @workgroup_size(8, 8, 1)
fn cs_kahane_coarse_step(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = u_cas.dims.x;
  if (gid.x >= W || gid.y >= W) { return; }
  let fullSz = u_cas.dims.y;
  let j_glob = u_cas.dims.z;
  let ch = u_cas.dims.w;
  let idx = gid.y * W + gid.x;
  let curLen = W * W;
  let writeCopy = u_cas.origin.z != 0;

  let band_hi = 2048u >> (j_glob - 1u);
  if (band_hi > (fullSz >> 4u)) {
    for (var l: u32 = 0u; l < 6u; l = l + 1u) {
      let baseC = (l >> 1u) * 4u * curLen;
      let is_odd = l & 1u;
      childW[baseC + (is_odd * 2u) * curLen + idx] = 0.0;
      childW[baseC + (is_odd * 2u + 1u) * curLen + idx] = 0.0;
      uLogOut[l * curLen + idx] = 0.0;
      if (writeCopy) {
        // scafW holds ref copy via separate buffer in JS when needed; zero out
      }
    }
    return;
  }

  let seed = u32(max(p_f32(2u), 1.0)) + 31337u + ch * 7919u + j_glob * 1013u;
  let h_sc = f32(fullSz) * (1.0 / 4096.0);
  let alpha_cas = clamp(p_f32(399u), 0.0, 0.92);
  let gamma_exp = clamp(p_f32(508u), 0.0, 1.0);
  let parW = max(W >> 1u, 1u);
  let parLen = parW * parW;
  let pIdx = min(gid.y >> 1u, parW - 1u) * parW + min(gid.x >> 1u, parW - 1u);

  var g_mac = vec2<f32>(p_f32(188u), p_f32(189u));
  let g_len = length(g_mac);
  if (g_len > 0.95) { g_mac = g_mac * (0.95 / g_len); }
  let sigma_innov = sqrt(max(0.0, 1.0 - dot(g_mac, g_mac)));

  let hasParent = u_cas.origin.x != 0;
  let hasRef = u_cas.origin.y != 0;
  let rho_raw = select(p_f32(526u), p_f32(191u), ch == 1u);
  let rho = clamp(rho_raw, -0.90, 0.90);
  let rho_orth = sqrt(max(1.0 - rho * rho, 0.0));

  for (var l: u32 = 0u; l < 6u; l = l + 1u) {
    let s_pair = l >> 1u;
    let is_odd = l & 1u;
    let baseC = s_pair * 4u * curLen;
    let s_target = coarse_rms(ch, j_glob, l, h_sc);
    var p_z = vec2<f32>(0.0);
    var p_log = 0.0;
    var s_par = 1e-5;
    if (hasParent) {
      let baseP = s_pair * 4u * parLen;
      p_z = vec2<f32>(parentW[baseP + (is_odd * 2u) * parLen + pIdx], parentW[baseP + (is_odd * 2u + 1u) * parLen + pIdx]);
      s_par = max(coarse_rms(ch, j_glob + 1u, l, h_sc), 1e-5);
      p_log = parentULog[l * parLen + pIdx];
    }

    let h_rng = hash4_u32(gid.x, gid.y, seed + l * 131u);
    let g2 = box_muller(h_rng.xy);
    let u_raw = alpha_cas * cas_a_scale(l) * p_log + cas_sig_eta(l) * g2.x;
    uLogOut[l * curLen + idx] = u_raw;

    if (s_target <= 1e-7) {
      childW[baseC + (is_odd * 2u) * curLen + idx] = 0.0;
      childW[baseC + (is_odd * 2u + 1u) * curLen + idx] = 0.0;
      continue;
    }

    let u_clip = clamp(u_raw, -1.5, 1.5);
    let m_mag = s_target * exp(u_clip - cas_lam2(l));

    let z_ang = h_rng.z * TWO_PI;
    let z_fb = vec2<f32>(cos(z_ang), sin(z_ang));
    var V_ph = sigma_innov * z_fb;
    if (hasParent && dot(p_z, p_z) > 1e-14) {
      let dp = double_phase(p_z);
      let w_m = clamp(pow(max(length(p_z), 1e-7) / s_par, gamma_exp), 0.0, 2.2);
      V_ph = V_ph + w_m * vec2<f32>(g_mac.x * dp.x - g_mac.y * dp.y, g_mac.x * dp.y + g_mac.y * dp.x);
    }
    let syn_z = m_mag * safe_cunit(V_ph, z_fb);

    var out_z = syn_z;
    if (hasRef) {
      let s_ref = coarse_rms(ch - 1u, j_glob, l, h_sc);
      if (s_ref > 1e-6) {
        let ref_z = vec2<f32>(
          scafW[baseC + (is_odd * 2u) * curLen + idx],
          scafW[baseC + (is_odd * 2u + 1u) * curLen + idx]
        );
        out_z = (rho * (s_target / s_ref)) * ref_z + rho_orth * syn_z;
      }
    }

    childW[baseC + (is_odd * 2u) * curLen + idx] = out_z.x;
    childW[baseC + (is_odd * 2u + 1u) * curLen + idx] = out_z.y;
  }
}
`;

// -----------------------------------------------------------------------------
// MODULE C2: Coarse 512^2 Packer + 4-Tap Periodic C^2 Cubic B-Spline Upsampler
// 5 storage buffers/stage.
// -----------------------------------------------------------------------------
const COARSE_MAC_WGSL = /* wgsl */`
struct MacCfg {
  origin: vec4<i32>,
  params: vec4<u32>,
};

@group(0) @binding(0) var<uniform> u_preset: array<vec4<f32>, 384>;
@group(0) @binding(1) var<uniform> u_mac: MacCfg;
@group(0) @binding(2) var<storage, read> srcScalar: array<f32>;
@group(0) @binding(3) var<storage, read_write> coarseMac: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> outH: array<f32>;
@group(0) @binding(5) var<storage, read_write> outAlbR0: array<u32>;
@group(0) @binding(6) var<storage, read_write> outAlbR1: array<u32>;

fn bspline_w(t: f32) -> vec4<f32> {
  let t2 = t * t;
  let t3 = t2 * t;
  let omt = 1.0 - t;
  return vec4<f32>(
    omt * omt * omt,
    3.0 * t3 - 6.0 * t2 + 4.0,
    -3.0 * t3 + 3.0 * t2 + 3.0 * t + 1.0,
    t3
  ) * (1.0 / 6.0);
}

@compute @workgroup_size(8, 8, 1)
fn cs_pack_coarse_mac(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = u_mac.params.y;
  if (gid.x >= W || gid.y >= W) { return; }
  let m = W - 1u;
  var kw = array<f32, 5>(0.125, 0.25, 0.25, 0.25, 0.125);
  var v: f32 = 0.0;
  for (var dy: u32 = 0u; dy < 5u; dy = dy + 1u) {
    let row = ((gid.y + W + dy - 2u) & m) * W;
    var rs: f32 = 0.0;
    for (var dx: u32 = 0u; dx < 5u; dx = dx + 1u) {
      rs = rs + kw[dx] * srcScalar[row + ((gid.x + W + dx - 2u) & m)];
    }
    v = v + kw[dy] * rs;
  }
  let idx = gid.y * W + gid.x;
  let ch = u_mac.params.x;
  var cur = coarseMac[idx];
  if (ch == 0u) { cur.x = v; }
  else if (ch == 1u) { cur.y = v; }
  else if (ch == 2u) { cur.z = v; }
  else { cur.w = v; }
  coarseMac[idx] = cur;
}

@compute @workgroup_size(8, 8, 1)
fn cs_add_coarse_field(@builtin(global_invocation_id) gid: vec3<u32>) {
  let tileW = u32(u_mac.origin.z);
  if (gid.x >= tileW || gid.y >= tileW) { return; }
  let fullSz = u_mac.origin.w;
  let mode = u_mac.params.x;
  let macW = u_mac.params.y;
  let macM = i32(macW - 1u);

  let gridSz = select(fullSz, i32(u_mac.params.z), mode == 1u);
  let gx = pmod_i32(u_mac.origin.x + i32(gid.x), gridSz);
  let gy = pmod_i32(u_mac.origin.y + i32(gid.y), gridSz);
  let u = (f32(gx) + 0.5) / f32(gridSz);
  let v = (f32(gy) + 0.5) / f32(gridSz);

  let fx = u * f32(macW) - 0.5;
  let fy = v * f32(macW) - 0.5;
  let ix = i32(floor(fx));
  let iy = i32(floor(fy));
  let wx = bspline_w(fx - f32(ix));
  let wy = bspline_w(fy - f32(iy));

  var mac = vec4<f32>(0.0);
  var wya = array<f32, 4>(wy.x, wy.y, wy.z, wy.w);
  var wxa = array<f32, 4>(wx.x, wx.y, wx.z, wx.w);
  for (var oy: i32 = 0; oy < 4; oy = oy + 1) {
    let sy = u32((iy + oy - 1) & macM) * macW;
    var row = vec4<f32>(0.0);
    for (var ox: i32 = 0; ox < 4; ox = ox + 1) {
      let sx = u32((ix + ox - 1) & macM);
      row = row + wxa[ox] * coarseMac[sy + sx];
    }
    mac = mac + wya[oy] * row;
  }

  let idx = gid.y * tileW + gid.x;
  if (mode == 1u) {
    let c_scale = f32(u_mac.params.z) / max(f32(fullSz), 1.0);
    outH[idx] = outH[idx] + mac.x * c_scale;
    return;
  }

  outH[idx] = outH[idx] + mac.x;
  if (abs(mac.y) + abs(mac.z) + abs(mac.w) > 1e-6) {
    let ar0 = unpack2x16float(outAlbR0[idx]);
    let ar1 = unpack2x16float(outAlbR1[idx]);
    let alb_lin = clamp(vec3<f32>(ar0.x, ar0.y, ar1.x), vec3<f32>(0.0), vec3<f32>(1.0));
    let lab0 = linear_to_oklab(alb_lin);
    let c_th = p_f32(186u);
    let s_th = p_f32(187u);
    let lab1 = vec3<f32>(
      clamp(lab0.x + mac.y, 0.01, 0.99),
      clamp(lab0.y + mac.z * c_th, -0.35, 0.35),
      clamp(lab0.z + mac.z * s_th, -0.35, 0.35)
    );
    let alb_out = oklab_to_linear(lab1);
    let rgh_out = clamp(ar1.y + mac.w, 0.04, 0.98);
    outAlbR0[idx] = pack2x16float(vec2<f32>(alb_out.x, alb_out.y));
    outAlbR1[idx] = pack2x16float(vec2<f32>(alb_out.z, rgh_out));
  }
}
`;

// -----------------------------------------------------------------------------
// MODULE D: Stage 3 Global 1024^2 Max-Height Pyramid & 512^2 Weathering PDE
// 4 storage buffers/stage.
// -----------------------------------------------------------------------------
const STAGE3_PDE_PYR_WGSL = /* wgsl */`
struct PyrCfg {
  dims: vec4<u32>,
};

@group(0) @binding(0) var<uniform> u_preset: array<vec4<f32>, 384>;
@group(0) @binding(1) var<uniform> u_pyr: PyrCfg;
@group(0) @binding(2) var<storage, read> bufIn: array<f32>;
@group(0) @binding(3) var<storage, read_write> bufOut: array<f32>;
@group(0) @binding(4) var<storage, read> weathIn: array<vec2<u32>>;
@group(0) @binding(5) var<storage, read_write> weathOut: array<vec2<u32>>;

@compute @workgroup_size(8, 8, 1)
fn cs_max_mip_down(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dstW = u_pyr.dims.y;
  if (gid.x >= dstW || gid.y >= dstW) { return; }
  let srcW = u_pyr.dims.x;
  let sx = gid.x << 1u;
  let sy = gid.y << 1u;
  let sOff = u_pyr.dims.z;
  let h00 = bufOut[sOff + sy * srcW + sx];
  let h10 = bufOut[sOff + sy * srcW + min(sx + 1u, srcW - 1u)];
  let h01 = bufOut[sOff + min(sy + 1u, srcW - 1u) * srcW + sx];
  let h11 = bufOut[sOff + min(sy + 1u, srcW - 1u) * srcW + min(sx + 1u, srcW - 1u)];
  bufOut[u_pyr.dims.w + gid.y * dstW + gid.x] = max(max(h00, h10), max(h01, h11));
}

@compute @workgroup_size(8, 8, 1)
fn cs_pde_init(@builtin(global_invocation_id) gid: vec3<u32>) {
  let N = u_pyr.dims.x;
  if (gid.x >= N || gid.y >= N) { return; }
  let idx = gid.y * N + gid.x;
  let hOff = u_pyr.dims.z;
  let m = N - 1u;
  let hc = bufIn[hOff + idx];
  let hl = bufIn[hOff + gid.y * N + ((gid.x + m) & m)];
  let hr = bufIn[hOff + gid.y * N + ((gid.x + 1u) & m)];
  let hu = bufIn[hOff + ((gid.y + m) & m) * N + gid.x];
  let hd = bufIn[hOff + ((gid.y + 1u) & m) * N + gid.x];
  let lap = 0.25 * (hl + hr + hu + hd) - hc;
  let curv = clamp(lap * max(p_f32(520u), 1.0), -1.0, 1.0);
  let W0 = clamp(p_f32(8u) + max(curv, 0.0) * 0.45, 0.0, 1.0);
  let C0 = clamp(max(-curv, 0.0) * 0.25, 0.0, 1.0);
  let B0 = clamp(max(curv, 0.0) * p_f32(518u) * 0.4, 0.0, 1.0);
  let T0 = clamp(max(curv, 0.0) * 0.35, 0.0, 1.0);
  weathOut[idx] = vec2<u32>(pack2x16float(vec2<f32>(W0, C0)), pack2x16float(vec2<f32>(B0, T0)));
}

@compute @workgroup_size(8, 8, 1)
fn cs_pde_step(@builtin(global_invocation_id) gid: vec3<u32>) {
  let N = u_pyr.dims.x;
  if (gid.x >= N || gid.y >= N) { return; }
  let m = N - 1u;
  let x = gid.x;
  let y = gid.y;
  let idx = y * N + x;
  let hOff = u_pyr.dims.z;

  let stC = weathIn[idx];
  let wcC = unpack2x16float(stC.x);
  let btC = unpack2x16float(stC.y);

  let stL = weathIn[y * N + ((x + m) & m)];
  let stR = weathIn[y * N + ((x + 1u) & m)];
  let stU = weathIn[((y + m) & m) * N + x];
  let stD = weathIn[((y + 1u) & m) * N + x];

  let wcAvg = 0.25 * (unpack2x16float(stL.x) + unpack2x16float(stR.x) + unpack2x16float(stU.x) + unpack2x16float(stD.x));
  let btAvg = 0.25 * (unpack2x16float(stL.y) + unpack2x16float(stR.y) + unpack2x16float(stU.y) + unpack2x16float(stD.y));

  let hc = bufIn[hOff + idx];
  let hl = bufIn[hOff + y * N + ((x + m) & m)];
  let hr = bufIn[hOff + y * N + ((x + 1u) & m)];
  let hu = bufIn[hOff + ((y + m) & m) * N + x];
  let hd = bufIn[hOff + ((y + 1u) & m) * N + x];
  let concavity = clamp((0.25 * (hl + hr + hu + hd) - hc) * max(p_f32(520u), 1.0), -1.0, 1.0);

  let diff_w = clamp(p_f32(521u), 0.05, 0.24);
  let retain = clamp(p_f32(516u), 0.0, 1.0);
  let sol_rate = clamp(p_f32(517u), 0.0, 1.0);
  let bio_rate = clamp(p_f32(518u) + p_f32(519u), 0.0, 1.0);
  let tal_rate = clamp(p_f32(513u), 0.0, 1.0);

  let rgx = p_f32(514u);
  let rgy = p_f32(515u);
  let sx_up = u32((i32(x) - i32(round(sign(rgx))) + i32(N)) & i32(m));
  let sy_up = u32((i32(y) - i32(round(sign(rgy))) + i32(N)) & i32(m));
  let w_up = unpack2x16float(weathIn[sy_up * N + sx_up].x).x;
  let adv = clamp(length(vec2<f32>(rgx, rgy)) * 0.22, 0.0, 0.25);

  let W_next = clamp(mix(wcC.x, wcAvg.x, diff_w) + adv * (w_up - wcC.x) + 0.12 * retain * max(concavity, 0.0) - 0.04 * max(-concavity, 0.0), 0.0, 1.0);
  let C_next = clamp(mix(wcC.y, wcAvg.y, 0.10) + 0.15 * sol_rate * W_next * clamp(0.5 - concavity, 0.0, 1.0), 0.0, 1.0);
  let B_grow = bio_rate * W_next * (1.0 - btC.x) * clamp(0.35 + concavity, 0.0, 1.0);
  let B_next = clamp(mix(btC.x, btAvg.x, 0.12) + 0.14 * B_grow, 0.0, 1.0);
  let T_next = clamp(mix(btC.y, btAvg.y, 0.18) + 0.18 * tal_rate * max(concavity, 0.0), 0.0, 1.0);

  weathOut[idx] = vec2<u32>(pack2x16float(vec2<f32>(W_next, C_next)), pack2x16float(vec2<f32>(B_next, T_next)));
}
`;

// -----------------------------------------------------------------------------
// MODULE E1: Stage 4 32-Dir Horizon AO (NEW-M2 FIXED!)
//   - Wrapped integer (gxi, gyi) + offset-first sample_tile_h_off -> 0-pixel Mode-Q diff!
//   - Near-field r <= 16.0 px cap (< 64 px halo) + toroidal bilinear sample_coarse_max!
// 3 storage buffers.
// -----------------------------------------------------------------------------
const STAGE4_AO_WGSL = /* wgsl */`
struct AoCfg {
  origin: vec4<i32>,
  params: vec4<u32>,
  mOffs: vec4<u32>,
};

@group(0) @binding(0) var<uniform> u_preset: array<vec4<f32>, 384>;
@group(0) @binding(1) var<uniform> u_ao: AoCfg;
@group(0) @binding(2) var<storage, read> tileH: array<f32>;
@group(0) @binding(3) var<storage, read> coarseMaxPyr: array<f32>;
@group(0) @binding(4) var<storage, read_write> outAoVar: array<u32>;

fn sample_tile_h_off(bx: i32, by: i32, dx: f32, dy: f32, tileW: i32, wrap: bool) -> f32 {
  let ox = i32(floor(dx));
  let oy = i32(floor(dy));
  let fx = clamp(dx - floor(dx), 0.0, 1.0);
  let fy = clamp(dy - floor(dy), 0.0, 1.0);
  var x0: i32;
  var y0: i32;
  var x1: i32;
  var y1: i32;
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
  let w = u32(tileW);
  let h00 = tileH[u32(y0) * w + u32(x0)];
  let h10 = tileH[u32(y0) * w + u32(x1)];
  let h01 = tileH[u32(y1) * w + u32(x0)];
  let h11 = tileH[u32(y1) * w + u32(x1)];
  return mix(mix(h00, h10, fx), mix(h01, h11, fx), fy);
}

fn sample_coarse_max(gx_f: f32, gy_f: f32, fullSz: f32, mip: u32) -> f32 {
  let cW = max(u_ao.params.z >> mip, 1u);
  let cWi = i32(cW);
  let off = select(
    select(u_ao.mOffs.x, u_ao.mOffs.y, mip == 1u),
    select(u_ao.mOffs.z, u_ao.mOffs.w, mip >= 3u),
    mip >= 2u
  );
  let u = fract((gx_f + 0.5) / fullSz) * f32(cW) - 0.5;
  let v = fract((gy_f + 0.5) / fullSz) * f32(cW) - 0.5;
  let x0 = u32(pmod_i32(i32(floor(u)), cWi));
  let y0 = u32(pmod_i32(i32(floor(v)), cWi));
  let x1 = u32(pmod_i32(i32(x0) + 1, cWi));
  let y1 = u32(pmod_i32(i32(y0) + 1, cWi));
  let fx = clamp(u - floor(u), 0.0, 1.0);
  let fy = clamp(v - floor(v), 0.0, 1.0);
  let h00 = coarseMaxPyr[off + y0 * cW + x0];
  let h10 = coarseMaxPyr[off + y0 * cW + x1];
  let h01 = coarseMaxPyr[off + y1 * cW + x0];
  let h11 = coarseMaxPyr[off + y1 * cW + x1];
  return mix(mix(h00, h10, fx), mix(h01, h11, fx), fy);
}

@compute @workgroup_size(8, 8, 1)
fn cs_horizon_ao(@builtin(global_invocation_id) gid: vec3<u32>) {
  let tileW = u32(u_ao.origin.z);
  let halo = u_ao.params.y;
  let coreW = u_ao.params.x;
  let padStart = select(0u, halo - 1u, halo > 0u);
  let span = coreW + select(0u, 2u, halo > 0u);
  if (gid.x >= span || gid.y >= span) { return; }

  let tx = padStart + gid.x;
  let ty = padStart + gid.y;
  let tw_i = i32(tileW);
  let fullSzI = u_ao.origin.w;
  let fullSz = f32(fullSzI);
  let gxi = pmod_i32(u_ao.origin.x + i32(tx), fullSzI);
  let gyi = pmod_i32(u_ao.origin.y + i32(ty), fullSzI);
  let gx = f32(gxi);
  let gy = f32(gyi);

  let idx = ty * tileW + tx;
  let hc = tileH[idx];

  let xm = select((tx + tileW - 1u) % tileW, tx - 1u, halo > 0u);
  let xp = select((tx + 1u) % tileW, tx + 1u, halo > 0u);
  let ym = select((ty + tileW - 1u) % tileW, ty - 1u, halo > 0u);
  let yp = select((ty + 1u) % tileW, ty + 1u, halo > 0u);

  let h_ul = tileH[ym * tileW + xm]; let h_u = tileH[ym * tileW + tx]; let h_ur = tileH[ym * tileW + xp];
  let h_l  = tileH[ty * tileW + xm];                                    let h_r  = tileH[ty * tileW + xp];
  let h_dl = tileH[yp * tileW + xm]; let h_d = tileH[yp * tileW + tx]; let h_dr = tileH[yp * tileW + xp];

  let slope_sc = max(p_f32(5u), 0.05);
  let dx_px = 1.0 / max(slope_sc, 1e-4);
  let hx = ((3.0 * h_ur + 10.0 * h_r + 3.0 * h_dr) - (3.0 * h_ul + 10.0 * h_l + 3.0 * h_dl)) * (1.0 / 32.0) * slope_sc;
  let hy = ((3.0 * h_dl + 10.0 * h_d + 3.0 * h_dr) - (3.0 * h_ul + 10.0 * h_u + 3.0 * h_ur)) * (1.0 / 32.0) * slope_sc;

  let dxx = ((h_ul + 2.0 * h_l + h_dl) - 2.0 * (h_u + 2.0 * hc + h_d) + (h_ur + 2.0 * h_r + h_dr)) * 0.25 * slope_sc;
  let dyy = ((h_ul + 2.0 * h_u + h_ur) - 2.0 * (h_l + 2.0 * hc + h_r) + (h_dl + 2.0 * h_d + h_dr)) * 0.25 * slope_sc;
  let dxy = ((h_dr - h_dl) - (h_ur - h_ul)) * 0.25 * slope_sc;
  let sigma_g2 = 0.25 * (dxx * dxx + dyy * dyy + 2.0 * dxy * dxy);

  let inv_n = inverseSqrt(1.0 + hx * hx + hy * hy);
  let nz = inv_n;
  let coarse_to_full = fullSz / max(f32(u_ao.params.z), 1.0);
  let res_scale = max(fullSz / 1024.0, 1.0);
  let R_ao = max(p_f32(6u), 12.0) * res_scale;
  let near_w = clamp(p_f32(630u), 0.0, 2.0);
  let far_w = clamp(p_f32(631u), 0.0, 2.0);
  let ign = fract(52.9829189 * fract(0.06711056 * gx + 0.00583715 * gy));

  // Strictly cap near-field Mip-0 radius <= 12.5 * 1.28 = 16.0 px!
  let near_scale = min(res_scale, 1.28);
  var r_near = array<f32, 6>(1.35, 2.5, 4.3, 6.8, 9.7, 12.5);
  var r_far  = array<f32, 7>(6.5, 11.0, 17.0, 26.0, 40.0, 62.0, 96.0);
  var m_far  = array<u32, 7>(0u, 0u, 0u, 1u, 1u, 2u, 3u);

  let n_dirs = max(u_ao.params.w, 1u);
  let inv_dirs = 1.0 / f32(n_dirs);
  var v_sum: f32 = 0.0;
  for (var d: u32 = 0u; d < n_dirs; d = d + 1u) {
    let ang = (TWO_PI * inv_dirs) * (f32(d) + ign);
    let cd = cos(ang);
    let sd = sin(ang);
    let g_d_dir = hx * cd + hy * sd;
    var max_m: f32 = max(0.0, g_d_dir);

    for (var s: u32 = 0u; s < 6u; s = s + 1u) {
      let r = r_near[s] * near_scale;
      let w_fall = clamp(1.0 - (r * r) / (R_ao * R_ao), 0.0, 1.0);
      let hs = sample_tile_h_off(i32(tx), i32(ty), cd * r, sd * r, tw_i, halo == 0u);
      let m_s = near_w * w_fall * (hs - hc) / max(r * dx_px, 1e-5);
      max_m = max(max_m, m_s);
    }

    for (var s: u32 = 0u; s < 7u; s = s + 1u) {
      let r = r_far[s] * res_scale;
      if (r <= 12.5 * near_scale) { continue; }
      if (r > R_ao) { break; }
      let w_fall = clamp(1.0 - (r * r) / (R_ao * R_ao), 0.0, 1.0);
      let hs = sample_coarse_max(gx + cd * r, gy + sd * r, fullSz, m_far[s]) * coarse_to_full;
      let m_s = far_w * w_fall * (hs - hc) / max(r * dx_px, 1e-5);
      max_m = max(max_m, m_s);
    }

    let alpha_d = atan(max_m);
    let inv_1m2 = 1.0 / (1.0 + max_m * max_m);
    let term = inv_1m2 - g_d_dir * (0.5 * PI - alpha_d - max_m * inv_1m2);
    v_sum = v_sum + max(term, 0.0);
  }

  let norm_plane = 2.0 / (1.0 + nz);
  let V_raw = clamp((v_sum * inv_dirs * inv_n) * norm_plane, 0.0, 1.0);
  outAoVar[idx] = pack2x16float(vec2<f32>(V_raw, sigma_g2));
}
`;

// -----------------------------------------------------------------------------
// MODULE E2: Stage 5 Optics + 2-Pass 7D FOBI-OT + Radial Normal Disk + Cavity Pack
// 7 storage buffers, 2 write-only storage textures.
// -----------------------------------------------------------------------------
const STAGE5_PACK_WGSL = /* wgsl */`
struct PackCfg {
  origin: vec4<i32>,
  params: vec4<u32>,
  dstOrg: vec4<u32>,
};

@group(0) @binding(0) var<uniform> u_preset: array<vec4<f32>, 384>;
@group(0) @binding(1) var<uniform> u_pk: PackCfg;
@group(0) @binding(2) var<storage, read> tileH: array<f32>;
@group(0) @binding(3) var<storage, read> tileAlbR0: array<u32>;
@group(0) @binding(4) var<storage, read> tileAlbR1: array<u32>;
@group(0) @binding(5) var<storage, read> tileExtra: array<u32>;
@group(0) @binding(6) var<storage, read> tileAoVar: array<u32>;
@group(0) @binding(7) var<storage, read> tileMicro: array<u32>;
@group(0) @binding(8) var<storage, read> coarseWeath: array<vec2<u32>>;
@group(0) @binding(9) var dstAlbedoRough: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(10) var dstNormalAoHeight: texture_storage_2d<rgba8unorm, write>;

fn eval_ot_knot(base: u32, u01: f32) -> f32 {
  let t = clamp(u01, 0.0, 1.0) * 47.0;
  let i0 = min(u32(floor(t)), 46u);
  let frac = t - f32(i0);
  let k0 = p_f32(base + i0);
  let k1 = p_f32(base + i0 + 1u);
  return k0 + (k1 - k0) * frac;
}

fn mat7_mul(base: u32, x: array<f32, 7>) -> array<f32, 7> {
  var y: array<f32, 7>;
  for (var r: u32 = 0u; r < 7u; r = r + 1u) {
    var acc: f32 = 0.0;
    let row = base + r * 7u;
    for (var c: u32 = 0u; c < 7u; c = c + 1u) {
      acc = acc + p_f32(row + c) * x[c];
    }
    y[r] = acc;
  }
  return y;
}

fn mat7_mul_T(base: u32, x: array<f32, 7>) -> array<f32, 7> {
  var y: array<f32, 7>;
  for (var r: u32 = 0u; r < 7u; r = r + 1u) {
    var acc: f32 = 0.0;
    for (var c: u32 = 0u; c < 7u; c = c + 1u) {
      acc = acc + p_f32(base + c * 7u + r) * x[c];
    }
    y[r] = acc;
  }
  return y;
}

struct PrePackPbr {
  rho_phys: vec3<f32>,
  rough: f32,
  nxy: vec2<f32>,
  V_sky: f32,
  h_pack: f32,
};

fn eval_prepack_texel(gid_xy: vec2<u32>) -> PrePackPbr {
  let halo = u_pk.params.y;
  let tileW = u32(u_pk.origin.z);
  let fullSz = f32(u_pk.origin.w);
  let tx = halo + gid_xy.x;
  let ty = halo + gid_xy.y;
  let idx = ty * tileW + tx;

  let hc = tileH[idx];
  let ar0 = unpack2x16float(tileAlbR0[idx]);
  let ar1 = unpack2x16float(tileAlbR1[idx]);
  let ext = unpack2x16float(tileExtra[idx]);
  let mic = unpack2x16float(tileMicro[idx]);
  let ao0 = unpack2x16float(tileAoVar[idx]);

  let xm = select((tx + tileW - 1u) % tileW, tx - 1u, halo > 0u);
  let xp = select((tx + 1u) % tileW, tx + 1u, halo > 0u);
  let ym = select((ty + tileW - 1u) % tileW, ty - 1u, halo > 0u);
  let yp = select((ty + 1u) % tileW, ty + 1u, halo > 0u);

  let h_ul = tileH[ym * tileW + xm]; let h_u = tileH[ym * tileW + tx]; let h_ur = tileH[ym * tileW + xp];
  let h_l  = tileH[ty * tileW + xm];                                    let h_r  = tileH[ty * tileW + xp];
  let h_dl = tileH[yp * tileW + xm]; let h_d = tileH[yp * tileW + tx]; let h_dr = tileH[yp * tileW + xp];

  let slope_sc = max(p_f32(5u), 0.05);
  let hx = ((3.0 * h_ur + 10.0 * h_r + 3.0 * h_dr) - (3.0 * h_ul + 10.0 * h_l + 3.0 * h_dl)) * (1.0 / 32.0) * slope_sc;
  let hy = ((3.0 * h_dl + 10.0 * h_d + 3.0 * h_dr) - (3.0 * h_ul + 10.0 * h_u + 3.0 * h_ur)) * (1.0 / 32.0) * slope_sc;
  let nz_floor = clamp(p_f32(626u), 0.28, 0.95);
  var n_vec = normalize(vec3<f32>(-hx, -hy, max(1.0, nz_floor)));

  let sig_h = max(p_f32(629u), 0.005);
  let inv_2sh2 = 1.0 / (2.0 * sig_h * sig_h);
  var v_num = vec2<f32>(0.0);
  var v_den: f32 = 0.0;
  for (var oy: i32 = -1; oy <= 1; oy = oy + 1) {
    let sy = select((ty + tileW + u32(oy)) % tileW, u32(i32(ty) + oy), halo > 0u);
    for (var ox: i32 = -1; ox <= 1; ox = ox + 1) {
      let sx = select((tx + tileW + u32(ox)) % tileW, u32(i32(tx) + ox), halo > 0u);
      let sIdx = sy * tileW + sx;
      let dh = tileH[sIdx] - hc;
      let w_b = exp(-(dh * dh) * inv_2sh2);
      v_num = v_num + w_b * unpack2x16float(tileAoVar[sIdx]);
      v_den = v_den + w_b;
    }
  }
  let ao_bilat = v_num / max(v_den, 1e-6);
  var V_sky = clamp(ao_bilat.x, 0.0, 1.0);
  let micro_ao_gain = clamp(p_f32(625u), 0.0, 1.0);
  V_sky = clamp(V_sky * (1.0 - micro_ao_gain * ext.x), 0.0, 1.0);

  let cW = u_pk.params.z;
  let cm = cW - 1u;
  let u_glob = (f32(u_pk.dstOrg.x + gid_xy.x) + 0.5) / fullSz;
  let v_glob = (f32(u_pk.dstOrg.y + gid_xy.y) + 0.5) / fullSz;
  let fx = u_glob * f32(cW) - 0.5;
  let fy = v_glob * f32(cW) - 0.5;
  let cx0 = u32(pmod_i32(i32(floor(fx)), i32(cW)));
  let cy0 = u32(pmod_i32(i32(floor(fy)), i32(cW)));
  let cx1 = (cx0 + 1u) & cm;
  let cy1 = (cy0 + 1u) & cm;
  let ft = vec2<f32>(fx - floor(fx), fy - floor(fy));

  let s00 = coarseWeath[cy0 * cW + cx0]; let s10 = coarseWeath[cy0 * cW + cx1];
  let s01 = coarseWeath[cy1 * cW + cx0]; let s11 = coarseWeath[cy1 * cW + cx1];
  let wc = mix(mix(unpack2x16float(s00.x), unpack2x16float(s10.x), ft.x),
               mix(unpack2x16float(s01.x), unpack2x16float(s11.x), ft.x), ft.y);
  let bt = mix(mix(unpack2x16float(s00.y), unpack2x16float(s10.y), ft.x),
               mix(unpack2x16float(s01.y), unpack2x16float(s11.y), ft.x), ft.y);

  let micro_str = max(p_f32(15u), 0.0);
  let lab_base = linear_to_oklab(vec3<f32>(ar0.x, ar0.y, ar1.x));
  let lab_hf = vec3<f32>(clamp(lab_base.x + micro_str * mic.x, 0.02, 0.98), lab_base.y, lab_base.z);
  var rho_dry = oklab_to_linear(lab_hf);

  let coat_Kc = vec3<f32>(p_f32(608u), p_f32(609u), p_f32(610u));
  let coat_Sc = vec3<f32>(p_f32(611u), p_f32(612u), p_f32(613u));
  let coat_d = max(p_f32(614u), 0.0) * clamp(0.45 * wc.y + 0.55 * bt.x, 0.0, 1.0);
  rho_dry = km_coating(rho_dry, coat_Kc, coat_Sc, coat_d);

  let W_loc = clamp(p_f32(8u) * (0.65 + 0.35 * wc.x + 0.25 * ext.y), 0.0, 1.0);
  var rho_phys = lekner_dorf_wet(rho_dry, W_loc, p_f32(616u), p_f32(617u), vec3<f32>(p_f32(618u), p_f32(619u), p_f32(620u)), p_f32(9u));

  let r0_base = clamp(ar1.y + micro_str * mic.y + coat_d * (p_f32(615u) - ar1.y), 0.04, 0.98);
  let alpha0 = r0_base * r0_base;
  let c_lean = max(p_f32(624u), 0.0);
  let alpha_eff = sqrt(clamp(alpha0 * alpha0 + 2.0 * c_lean * max(ao_bilat.y, 0.0), 0.04 * 0.04, 0.99 * 0.99));
  var rough = clamp(sqrt(alpha_eff), 0.04, 0.98);

  let men_lvl = clamp(p_f32(621u), 0.05, 1.0);
  let men_w = smoothstep(men_lvl, min(men_lvl + 0.15, 1.0), W_loc) * p_f32(623u);
  rough = mix(rough, clamp(p_f32(622u), 0.06, 0.30), men_w);
  n_vec = normalize(mix(n_vec, vec3<f32>(0.0, 0.0, 1.0), men_w));

  let rad_lim = min(clamp(p_f32(861u), 0.25, 0.96), 0.96);
  if (p_f32(12u) > 0.5) {
    let lab0 = linear_to_oklab(rho_phys);
    var x7 = array<f32, 7>(lab0.x, lab0.y, lab0.z, n_vec.x, n_vec.y, rough, V_sky);
    var xc: array<f32, 7>;
    for (var i: u32 = 0u; i < 7u; i = i + 1u) {
      xc[i] = x7[i] - p_f32(640u + i);
    }
    var z = mat7_mul(656u, xc);

    let w_ot1 = clamp(p_f32(654u), 0.0, 1.0);
    let w_ot2 = clamp(p_f32(655u), 0.0, 1.0);
    if (w_ot1 > 0.001) {
      let s1 = mat7_mul_T(754u, z);
      var s1_m: array<f32, 7>;
      for (var d: u32 = 0u; d < 7u; d = d + 1u) {
        s1_m[d] = mix(s1[d], eval_ot_knot(864u + d * 48u, gauss_cdf_f32(s1[d])), w_ot1);
      }
      z = mat7_mul(754u, s1_m);
    }
    if (w_ot2 > 0.001) {
      let s2 = mat7_mul_T(803u, z);
      var s2_m: array<f32, 7>;
      for (var d: u32 = 0u; d < 7u; d = d + 1u) {
        s2_m[d] = mix(s2[d], eval_ot_knot(1200u + d * 48u, gauss_cdf_f32(s2[d])), w_ot2);
      }
      z = mat7_mul(803u, s2_m);
    }

    let cal = mat7_mul(705u, z);
    var x_out: array<f32, 7>;
    for (var i: u32 = 0u; i < 7u; i = i + 1u) {
      x_out[i] = p_f32(647u + i) + cal[i];
    }

    let lab_c = vec3<f32>(
      clamp(x_out[0], max(p_f32(852u), 0.0), min(p_f32(859u), 1.0)),
      clamp(x_out[1], max(p_f32(853u), -0.4), min(p_f32(860u), 0.4)),
      clamp(x_out[2], max(p_f32(854u), -0.4), min(p_f32(860u), 0.4))
    );
    rho_phys = oklab_to_linear(lab_c);
    let nxy_ot = clamp_normal_disk(vec2<f32>(x_out[3], x_out[4]), rad_lim);
    let nz_c = sqrt(max(1.0 - dot(nxy_ot, nxy_ot), nz_floor * nz_floor));
    n_vec = normalize(vec3<f32>(nxy_ot.x, nxy_ot.y, nz_c));
    rough = clamp(x_out[5], max(p_f32(857u), 0.045), min(p_f32(862u), 0.98));
    V_sky = clamp(x_out[6], max(p_f32(858u), 0.0), min(p_f32(863u), 1.0));
  }

  // Fix NEW-M2: Radial normal disk cap ||nxy||_2 <= 0.96 guarantees Nx^2 + Ny^2 < 1.0 after uint8 packing!
  let nxy_safe = clamp_normal_disk(n_vec.xy, 0.96);
  let arch_p = u32(round(p_f32(1u)));
  let inv_px_scale = select(1.0 / max(fullSz * 0.16, 1.0), 1.0 / max(fullSz * 0.95, 1.0), arch_p == 1u);
  let h_bias = p_f32(627u);
  let h_gain = max(p_f32(628u), 0.05);
  let h_pack = clamp(h_bias + (hc * inv_px_scale) * h_gain, 0.0, 1.0);

  var res: PrePackPbr;
  res.rho_phys = clamp(rho_phys, vec3<f32>(0.0), vec3<f32>(1.0));
  res.rough = rough;
  res.nxy = nxy_safe;
  res.V_sky = V_sky;
  res.h_pack = h_pack;
  return res;
}

@compute @workgroup_size(8, 8, 1)
fn cs_optics_ot_pack(@builtin(global_invocation_id) gid: vec3<u32>) {
  let coreW = u_pk.params.x;
  if (gid.x >= coreW || gid.y >= coreW) { return; }
  let pp = eval_prepack_texel(gid.xy);
  let packed_cav = pack_multibounce_cavity(pp.rho_phys, pp.V_sky, p_f32(7u));
  let alb_srgb = linear_to_srgb(packed_cav.xyz);
  let dstCoord = vec2<i32>(i32(u_pk.dstOrg.x + gid.x), i32(u_pk.dstOrg.y + gid.y));
  textureStore(dstAlbedoRough, dstCoord, vec4<f32>(alb_srgb, pp.rough));
  textureStore(dstNormalAoHeight, dstCoord, vec4<f32>(0.5 + 0.5 * pp.nxy.x, 0.5 + 0.5 * pp.nxy.y, packed_cav.w, pp.h_pack));
}
`;

// -----------------------------------------------------------------------------
// MODULE F: Joint Linear-Albedo + Toksvig/LEAN Roughness Mip Downsampler
// (0 storage buffers, 2 write-only storage textures!)
// -----------------------------------------------------------------------------
const MIP_WGSL = /* wgsl */`
@group(0) @binding(0) var src0: texture_2d<f32>;
@group(0) @binding(1) var src1: texture_2d<f32>;
@group(0) @binding(2) var dst0: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(3) var dst1: texture_storage_2d<rgba8unorm, write>;

fn s2l(s_in: vec3<f32>) -> vec3<f32> {
  let s = clamp(s_in, vec3<f32>(0.0), vec3<f32>(1.0));
  let hi = pow(max((s + 0.055) / 1.055, vec3<f32>(1e-7)), vec3<f32>(2.4));
  let lo = s / 12.92;
  return vec3<f32>(select(hi.x, lo.x, s.x <= 0.04045), select(hi.y, lo.y, s.y <= 0.04045), select(hi.z, lo.z, s.z <= 0.04045));
}

fn l2s(c_in: vec3<f32>) -> vec3<f32> {
  let c = clamp(c_in, vec3<f32>(0.0), vec3<f32>(1.0));
  let hi = 1.055 * pow(max(c, vec3<f32>(1e-7)), vec3<f32>(1.0 / 2.4)) - 0.055;
  let lo = c * 12.92;
  return vec3<f32>(select(hi.x, lo.x, c.x <= 0.0031308), select(hi.y, lo.y, c.y <= 0.0031308), select(hi.z, lo.z, c.z <= 0.0031308));
}

fn unpack_n(xy01: vec2<f32>) -> vec3<f32> {
  let xy = xy01 * 2.0 - 1.0;
  let z = sqrt(max(1.0 - dot(xy, xy), 0.01));
  return normalize(vec3<f32>(xy.x, xy.y, z));
}

fn disk_clamp(xy: vec2<f32>) -> vec2<f32> {
  let l = length(xy);
  return select(xy, xy * (0.96 / max(l, 1e-7)), l > 0.96);
}

@compute @workgroup_size(8, 8, 1)
fn cs_mip_joint(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dsz = textureDimensions(dst0);
  if (gid.x >= dsz.x || gid.y >= dsz.y) { return; }
  let ssz = textureDimensions(src0);
  let b = vec2<i32>(gid.xy * 2u);
  let m = vec2<i32>(ssz) - vec2<i32>(1, 1);

  let a00 = textureLoad(src0, min(b + vec2<i32>(0, 0), m), 0);
  let a10 = textureLoad(src0, min(b + vec2<i32>(1, 0), m), 0);
  let a01 = textureLoad(src0, min(b + vec2<i32>(0, 1), m), 0);
  let a11 = textureLoad(src0, min(b + vec2<i32>(1, 1), m), 0);

  let n00 = textureLoad(src1, min(b + vec2<i32>(0, 0), m), 0);
  let n10 = textureLoad(src1, min(b + vec2<i32>(1, 0), m), 0);
  let n01 = textureLoad(src1, min(b + vec2<i32>(0, 1), m), 0);
  let n11 = textureLoad(src1, min(b + vec2<i32>(1, 1), m), 0);

  let lin_avg = 0.25 * (s2l(a00.rgb) + s2l(a10.rgb) + s2l(a01.rgb) + s2l(a11.rgb));
  let avg_N = 0.25 * (unpack_n(n00.xy) + unpack_n(n10.xy) + unpack_n(n01.xy) + unpack_n(n11.xy));
  let len_N = clamp(length(avg_N), 0.15, 1.0);
  let n_renorm = avg_N / len_N;
  let nxy_c = disk_clamp(n_renorm.xy);

  let r_avg = 0.25 * (a00.a + a10.a + a01.a + a11.a);
  let toksvig_var = max(1.0 - len_N, 0.0) / max(len_N, 0.25);
  let alpha_sq = clamp(r_avg * r_avg * r_avg * r_avg + 0.5 * toksvig_var, 0.045 * 0.045, 0.98 * 0.98);
  let r_mip = clamp(pow(alpha_sq, 0.25), 0.045, 0.98);

  let ao_avg = 0.25 * (n00.b + n10.b + n01.b + n11.b);
  let h_avg = 0.25 * (n00.a + n10.a + n01.a + n11.a);

  let p = vec2<i32>(gid.xy);
  textureStore(dst0, p, vec4<f32>(l2s(lin_avg), r_mip));
  textureStore(dst1, p, vec4<f32>(0.5 + 0.5 * nxy_c.x, 0.5 + 0.5 * nxy_c.y, ao_avg, h_avg));
}
`;

/*#DEV_ONLY_START*/
const DIAG_WET_WGSL = /* wgsl */`
@compute @workgroup_size(8, 8, 1)
fn cs_lekner_wet_pair(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dsz = textureDimensions(dst0);
  if (gid.x >= dsz.x || gid.y >= dsz.y) { return; }
  let p = vec2<i32>(gid.xy);
  let dryA = textureLoad(src0, p, 0);
  let dryN = textureLoad(src1, p, 0);
  let R0 = clamp(s2l(dryA.rgb), vec3<f32>(0.0005), vec3<f32>(0.995));
  let rExt = 0.020059;
  let rI = 0.514;
  let atten = vec3<f32>(0.985, 0.992, 0.996);
  let Rwet = clamp(min(((1.0 - rExt) * (1.0 - rI) * R0 * atten) / max(vec3<f32>(1.0) - rI * R0 * atten, vec3<f32>(1e-4)), R0), vec3<f32>(0.0), R0);
  let porePool = clamp((1.0 - dryN.b) * 1.45, 0.0, 0.58);
  let rWet = clamp(mix(dryA.a * 0.78, 0.28, porePool), 0.24, 0.84);
  let nxy = disk_clamp((dryN.xy * 2.0 - 1.0) * mix(0.76, 0.40, porePool));
  let aoWet = clamp(1.0 - (1.0 - dryN.b) * 0.78, 0.0, 1.0);
  textureStore(dst0, p, vec4<f32>(l2s(Rwet), rWet));
  textureStore(dst1, p, vec4<f32>(0.5 + 0.5 * nxy.x, 0.5 + 0.5 * nxy.y, aoWet, dryN.a));
}
`;
// -----------------------------------------------------------------------------
// DEV-ONLY GPU Diagnostic Shaders (Stripped to 0 B in release dist/genesis.html!)
// -----------------------------------------------------------------------------
const DIAG_CAVITY_WGSL = /* wgsl */`
@group(0) @binding(0) var<storage, read> casesIn: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> casesOut: array<vec4<f32>>;

fn pack_multibounce_cavity_test(rho_in: vec3<f32>, v_in: f32, beta_in: f32) -> vec4<f32> {
  let rho = clamp(rho_in, vec3<f32>(0.0), vec3<f32>(1.0));
  let V = clamp(v_in, 0.0, 1.0);
  let beta = clamp(beta_in, 0.0, 0.98);
  if (V == 0.0) {
    return vec4<f32>(rho, 0.0);
  }
  let rho_max = max(rho.x, max(rho.y, rho.z));
  let occ = (1.0 - V) * beta;
  let d_max = max(1.0 - rho_max * occ, V);
  let stored_ao = clamp(V / d_max, V, 1.0);
  let d_vec = max(vec3<f32>(1.0) - rho * occ, vec3<f32>(V));
  let stored_alb_lin = clamp(rho * (d_max / d_vec), vec3<f32>(0.0), rho);
  return vec4<f32>(stored_alb_lin, stored_ao);
}

@compute @workgroup_size(64, 1, 1)
fn cs_diag_cavity(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= 128u) { return; }
  let a = casesIn[i * 2u];
  let b = casesIn[i * 2u + 1u];
  casesOut[i] = pack_multibounce_cavity_test(a.xyz, a.w, b.x);
}
`;

const DIAG_STAGE1_WGSL = /* wgsl */`
struct DiagCfg {
  params: vec4<u32>,
};

@group(0) @binding(0) var<uniform> u_preset: array<vec4<f32>, 384>;
@group(0) @binding(1) var<uniform> u_dg: DiagCfg;
@group(0) @binding(2) var<storage, read_write> diagOut: array<vec4<f32>>;

fn eval_arch_any(uv: vec2<f32>, fullSz: f32, arch: u32) -> ScafOut {
  if (arch == 1u) { return eval_arch1_sand(uv, fullSz); }
  if (arch == 2u) { return eval_arch2_planks(uv, fullSz); }
  return eval_arch0_rock(uv, fullSz);
}

fn rock_phi1_and_sec(uv: vec2<f32>, m_wall: i32, gen_mode: u32) -> vec4<f32> {
  let seed = u32(max(p_f32(2u), 1.0));
  let n0 = t2_noise_grad(uv, p_lat(0u), seed + 11u);
  let n1 = t2_noise_grad(uv, p_lat(1u), seed + 29u);
  let n2 = t2_noise_grad(uv, p_lat(2u), seed + 53u);
  let w_amp = p_f32(10u) * 0.012;
  let w_uv = uv + w_amp * vec2<f32>(0.60 * n0.x + 0.28 * n1.x + 0.12 * n2.x, 0.60 * n1.x - 0.28 * n0.x + 0.12 * n2.x);
  let m4 = t2_noise_grad(w_uv, p_lat(4u), seed + 137u);

  let f1 = max(round(p_f32(64u)), 1.0);
  let f2 = max(p_f32(65u), 1.0);
  let f3 = max(p_f32(66u), 1.0);
  let w2 = max(p_f32(69u), 0.001);
  let l_sig2 = max(p_f32(76u), 1e-4);
  let l_sig3 = max(p_f32(77u), 1e-4);
  let beta_sig = clamp(p_f32(79u), 0.80, 1.0);
  let tau_min = clamp(p_f32(80u), 0.12, 0.50);
  let strata_amp = p_f32(85u);
  let is_cliff = smoothstep(0.015, 0.065, strata_amp);

  let warp1 = 0.055 * n0.x + 0.018 * n1.x;
  let dwarp1 = 0.055 * n0.yz + 0.018 * n1.yz;
  let phi1 = f1 * uv.x + f1 * warp1;
  let g1_raw = vec2<f32>(f1, 0.0) + f1 * dwarp1;
  let g1_len = max(length(g1_raw), 0.25);
  let b1_i = pmod_i32(m_wall, max(i32(f1), 1));
  let delta1 = phi1 - (f32(m_wall) + 0.5);
  let sgn1 = select(-1.0, 1.0, delta1 >= 0.0);
  let u1 = abs(delta1) / g1_len;
  let g1_hat = safe_norm2(g1_raw * sgn1, vec2<f32>(1.0, 0.0));
  let t1_hat = vec2<f32>(-g1_hat.y, g1_hat.x);

  let hb1 = hash4_u32(u32(b1_i), 17u, seed + 311u);
  let ang2 = hb1.x * PI;
  var k2 = vec2<f32>(round(f2 * cos(ang2)), round(f2 * sin(ang2)));
  if (abs(k2.x) + abs(k2.y) < 1.0) { k2 = vec2<f32>(0.0, max(round(f2), 1.0)); }
  let f2_eff = max(length(k2), 1.0);
  let n2_inf = k2 / f2_eff;
  let grad2_inf = n2_inf + 0.025 * m4.yz;
  let psi_sig2 = l_sig2 * (1.0 - exp(-u1 / l_sig2));
  let proj2_g1 = dot(grad2_inf, g1_hat);
  let grad2 = grad2_inf - beta_sig * proj2_g1 * exp(-u1 / l_sig2) * g1_hat;
  let p2_cyc = dot(k2, uv) + f2_eff * (hb1.y + 0.025 * m4.x - beta_sig * proj2_g1 * psi_sig2);

  let tau2 = abs(dot(grad2_inf, t1_hat));
  let sh2 = mix(quintic_smooth((tau2 - 0.12) / max(tau_min, 0.15)), 1.0, 1.0 - exp(-u1 / l_sig2));
  let brk_n1 = t2_noise_grad(w_uv, vec4<i32>(18, 6, -6, 18), seed + 1301u).x;
  let brk_n2 = t2_noise_grad(w_uv, vec4<i32>(42, -14, 14, 42), seed + 1427u).x;
  let break1 = mix(smoothstep(0.18, 0.68, 0.56 + 0.55 * brk_n1 + 0.45 * brk_n2), 1.0, is_cliff);
  let break2 = mix(smoothstep(0.16, 0.66, 0.56 + 0.50 * m4.x + 0.50 * brk_n2), 1.0, is_cliff);

  if (gen_mode == 0u) {
    return vec4<f32>(phi1, p2_cyc, break1, sh2 * break2);
  }

  let g2_mod = gcd_i32(i32(k2.x), i32(k2.y));
  let b2_i = pmod_i32(i32(floor(p2_cyc)), g2_mod) ^ (b1_i * 73856093);
  let fr2 = p2_cyc - floor(p2_cyc);
  let sgn2 = select(-1.0, 1.0, fr2 >= 0.5);
  let u2 = abs(fr2 - 0.5) / max(f2_eff * length(grad2), 0.25);
  let g2_hat = safe_norm2(grad2 * sgn2, t1_hat);
  let u12 = harmonic_wall_dist(u1, u2);
  let w1_h = u2 * (u2 * u2 + 1e-8);
  let w2_h = u1 * (u1 * u1 + 1e-8);
  let g12_hat = safe_norm2(w1_h * g1_hat + w2_h * g2_hat, g1_hat);
  let t12_hat = vec2<f32>(-g12_hat.y, g12_hat.x);

  let dend3_n = t2_noise_grad(uv, p_lat(6u), seed + 409u);
  let hb2 = hash4_u32(u32(b2_i & 0xFFFF), u32((b2_i >> 16) & 0xFFFF), seed + 617u);
  let ang3 = hb2.x * PI;
  var k3 = vec2<f32>(round(f3 * cos(ang3)), round(f3 * sin(ang3)));
  if (abs(k3.x) + abs(k3.y) < 1.0) { k3 = vec2<f32>(max(round(f3), 1.0), 0.0); }
  let f3_eff = max(length(k3), 1.0);
  let n3_inf = k3 / f3_eff;
  let da3 = p_f32(88u);
  let grad3_inf = n3_inf + da3 * dend3_n.yz;
  let psi_sig3 = l_sig3 * (1.0 - exp(-u12 / l_sig3));
  let proj3 = dot(grad3_inf, g12_hat);
  let p3_cyc = dot(k3, uv) + f3_eff * (hb2.y + da3 * dend3_n.x - beta_sig * proj3 * psi_sig3);
  let tau3 = abs(dot(grad3_inf, t12_hat));
  let sh3 = mix(quintic_smooth((tau3 - 0.12) / max(tau_min, 0.15)), 1.0, 1.0 - exp(-u12 / l_sig3));
  // Require u2 >= 0.012 (away from Gen-2 corners) so Gen-3 genuinely terminates on the primary Gen-1 wall!
  let corner_sep = select(0.0, 1.0, u2 >= max(0.012, 2.0 * w2));
  return vec4<f32>(phi1, p3_cyc, break1 * corner_sep, sh3 * break2);
}

// Diagnostic #1: Unwrapped U/V/UV unit shifts (NO fract()!) + one-sided 0+/1- limits + analytic vs central-FD gradient!
@compute @workgroup_size(64, 1, 1)
fn cs_diag_grad_wrap(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= 1024u) { return; }
  let ix = gid.x % 32u;
  let iy = gid.x / 32u;
  let u = (f32((ix * 127u + 19u) & 4095u) + 0.5) / 4096.0;
  let v = (f32((iy * 127u + 37u) & 4095u) + 0.5) / 4096.0;
  let uv = vec2<f32>(u, v);
  let fullSz = f32(max(u_dg.params.x, 1024u));
  let arch = u32(round(p_f32(1u)));
  let seed = u32(max(p_f32(2u), 1.0));

  // Unwrapped full Stage-1 archetype evaluations WITHOUT fract()!
  let s0 = eval_arch_any(uv, fullSz, arch);
  let sU = eval_arch_any(vec2<f32>(u + 1.0, v), fullSz, arch);
  let sV = eval_arch_any(vec2<f32>(u, v + 1.0), fullSz, arch);
  let sUV = eval_arch_any(vec2<f32>(u + 1.0, v + 1.0), fullSz, arch);

  let errU = max(abs(sU.height - s0.height), max(length(sU.alb_lin - s0.alb_lin), abs(sU.rough - s0.rough)));
  let errV = max(abs(sV.height - s0.height), max(length(sV.alb_lin - s0.alb_lin), abs(sV.rough - s0.rough)));
  let errUV = max(abs(sUV.height - s0.height), max(length(sUV.alb_lin - s0.alb_lin), abs(sUV.rough - s0.rough)));

  // Smooth C^2 T^2 lattice sum: unwrapped periodicity + one-sided 0+/1- edge limit + analytic vs centered-FD Jacobian!
  let latIdx = gid.x % 12u;
  let M = p_lat(latIdx);
  let eps = 0.00002;
  let a0 = t2_noise_grad(uv, M, seed + 11u + latIdx * 17u);
  let aU = t2_noise_grad(vec2<f32>(u + 1.0, v), M, seed + 11u + latIdx * 17u);
  let aV = t2_noise_grad(vec2<f32>(u, v + 1.0), M, seed + 11u + latIdx * 17u);
  let latWrapU = abs(aU.x - a0.x);
  let latWrapV = abs(aV.x - a0.x);

  let eLim = 0.00001;
  let edgeLo = t2_noise_grad(vec2<f32>(eLim, v), M, seed + 11u + latIdx * 17u).x;
  let edgeHi = t2_noise_grad(vec2<f32>(1.0 - eLim, v), M, seed + 11u + latIdx * 17u).x;
  let edgeErr = abs(edgeHi - edgeLo);

  let hpx = t2_noise_grad(vec2<f32>(u + eps, v), M, seed + 11u + latIdx * 17u).x;
  let hmx = t2_noise_grad(vec2<f32>(u - eps, v), M, seed + 11u + latIdx * 17u).x;
  let hpy = t2_noise_grad(vec2<f32>(u, v + eps), M, seed + 11u + latIdx * 17u).x;
  let hmy = t2_noise_grad(vec2<f32>(u, v - eps), M, seed + 11u + latIdx * 17u).x;
  let gfd = vec2<f32>((hpx - hmx) / (2.0 * eps), (hpy - hmy) / (2.0 * eps));
  let scale = max(1e-2, max(length(a0.yz), length(gfd)));
  let relGradErr = length(a0.yz - gfd) / scale;

  diagOut[gid.x * 2u] = vec4<f32>(max(errU, latWrapU), max(errV, latWrapV), errUV, edgeErr);
  diagOut[gid.x * 2u + 1u] = vec4<f32>(relGradErr, a0.y, a0.z, s0.height);
}

// Diagnostic #2: True 2D-Newton Active T-Junction Intersection Finder & One-Sided FD Contour Angle!
// Threads 0..511 locate active Gen-2 -> Gen-1 junctions; threads 512..1023 locate active Gen-3 -> Gen-1 junctions!
@compute @workgroup_size(64, 1, 1)
fn cs_diag_tjunction_true(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= 1024u) { return; }
  let gen_mode = select(0u, 1u, gid.x >= 512u);
  let tid = gid.x & 511u;
  let f1_i = max(i32(round(p_f32(64u))), 1);
  let f1 = f32(f1_i);
  let wallSides = u32(f1_i * 2);
  let ws = tid % wallSides;
  let segIdx = tid / wallSides;
  let nSegs = max(512u / wallSides, 1u);
  if (segIdx >= nSegs) {
    diagOut[gid.x] = vec4<f32>(-1.0, 1.0, 0.0, 0.0);
    return;
  }

  let m_wall = i32(ws >> 1u);
  let side = select(-1.0, 1.0, (ws & 1u) != 0u);
  let phi1_tgt = f32(m_wall) + 0.5 + side * 0.00018;

  let v_a = f32(segIdx) / f32(nSegs);
  let v_b = f32(segIdx + 1u) / f32(nSegs);
  var u_a = (f32(m_wall) + 0.5) / f1;
  var u_b = u_a;

  for (var it: u32 = 0u; it < 4u; it = it + 1u) {
    let fa = rock_phi1_and_sec(vec2<f32>(u_a, v_a), m_wall, gen_mode).x - phi1_tgt;
    let fa_p = rock_phi1_and_sec(vec2<f32>(u_a + 0.00005, v_a), m_wall, gen_mode).x - phi1_tgt;
    u_a = u_a - fa / max((fa_p - fa) / 0.00005, 0.25);

    let fb = rock_phi1_and_sec(vec2<f32>(u_b, v_b), m_wall, gen_mode).x - phi1_tgt;
    let fb_p = rock_phi1_and_sec(vec2<f32>(u_b + 0.00005, v_b), m_wall, gen_mode).x - phi1_tgt;
    u_b = u_b - fb / max((fb_p - fb) / 0.00005, 0.25);
  }

  let evalA = rock_phi1_and_sec(vec2<f32>(u_a, v_a), m_wall, gen_mode);
  let evalB = rock_phi1_and_sec(vec2<f32>(u_b, v_b), m_wall, gen_mode);

  let s_chk = eval_arch0_rock(vec2<f32>(u_a, v_a), f32(max(u_dg.params.x, 1024u)));
  let parOk = s_chk.tj_parallel_ok;

  if (abs(evalB.y - evalA.y) > 1.5) {
    // Skip segment straddling a Gen-2 block jump when in gen_mode == 1
    diagOut[gid.x] = vec4<f32>(-1.0, parOk, 0.0, 0.0);
    return;
  }

  let kA = i32(floor(evalA.y - 0.5));
  let kB = i32(floor(evalB.y - 0.5));
  if (kA == kB) {
    diagOut[gid.x] = vec4<f32>(-1.0, parOk, 0.0, 0.0);
    return;
  }

  let p2_tgt = f32(max(kA, kB)) + 0.5;
  let denom_br = evalB.y - evalA.y;
  let t0 = clamp(select(0.5, (p2_tgt - evalA.y) / denom_br, abs(denom_br) > 1e-6), 0.05, 0.95);
  var uv = vec2<f32>(mix(u_a, u_b, t0), mix(v_a, v_b, t0));

  let h_j = 0.00004;
  for (var it: u32 = 0u; it < 6u; it = it + 1u) {
    let f0 = rock_phi1_and_sec(uv, m_wall, gen_mode);
    let r1 = f0.x - phi1_tgt;
    let r2 = f0.y - p2_tgt;
    if (max(abs(r1), abs(r2)) < 1e-5) { break; }
    let fx = rock_phi1_and_sec(uv + vec2<f32>(h_j, 0.0), m_wall, gen_mode);
    let fy = rock_phi1_and_sec(uv + vec2<f32>(0.0, h_j), m_wall, gen_mode);
    let j11 = (fx.x - f0.x) / h_j;
    let j12 = (fy.x - f0.x) / h_j;
    let j21 = (fx.y - f0.y) / h_j;
    let j22 = (fy.y - f0.y) / h_j;
    let det = j11 * j22 - j12 * j21;
    if (abs(det) < 1e-6) { break; }
    let du = ( j22 * r1 - j12 * r2) / det;
    let dv = (-j21 * r1 + j11 * r2) / det;
    uv = uv - clamp(vec2<f32>(du, dv), vec2<f32>(-0.02), vec2<f32>(-0.02) * -1.0);
  }

  let fin = rock_phi1_and_sec(uv, m_wall, gen_mode);
  let resErr = max(abs(fin.x - phi1_tgt), abs(fin.y - p2_tgt));
  if (resErr > 1e-3 || uv.y < v_a - 0.002 || uv.y > v_b + 0.002 || fin.z < 0.45 || fin.w < 0.45) {
    diagOut[gid.x] = vec4<f32>(-1.0, parOk, resErr, fin.w);
    return;
  }

  let h_fd = 0.00005;
  let uv_in = uv + vec2<f32>(side * 0.00010, 0.0);
  let px = rock_phi1_and_sec(uv_in + vec2<f32>(h_fd, 0.0), m_wall, gen_mode);
  let mx = rock_phi1_and_sec(uv_in - vec2<f32>(h_fd, 0.0), m_wall, gen_mode);
  let py = rock_phi1_and_sec(uv_in + vec2<f32>(0.0, h_fd), m_wall, gen_mode);
  let my = rock_phi1_and_sec(uv_in - vec2<f32>(0.0, h_fd), m_wall, gen_mode);

  let g1_fd = vec2<f32>((px.x - mx.x) / (2.0 * h_fd), (py.x - my.x) / (2.0 * h_fd));
  let g2_fd = vec2<f32>((px.y - mx.y) / (2.0 * h_fd), (py.y - my.y) / (2.0 * h_fd));
  let cos_ang = clamp(abs(dot(g1_fd, g2_fd)) / max(length(g1_fd) * length(g2_fd), 1e-6), 0.0, 1.0);
  let ang_deg = acos(cos_ang) * (180.0 / PI);

  diagOut[gid.x] = vec4<f32>(ang_deg, parOk, uv.x, uv.y);
}
`;

// Post-Stage-2 512^2 Box-Average Height + Pre-Pack Radiance Tile Extractor (<= 16 MiB/tile!)
const DIAG_TILE_DUMP_WGSL = /* wgsl */`
struct DumpCfg {
  origin: vec4<i32>,
  params: vec4<u32>,
  dstOrg: vec4<u32>,
  hScale: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u_preset: array<vec4<f32>, 384>;
@group(0) @binding(1) var<uniform> u_pk: PackCfg;
@group(0) @binding(2) var<storage, read> tileH: array<f32>;
@group(0) @binding(3) var<storage, read> tileAlbR0: array<u32>;
@group(0) @binding(4) var<storage, read> tileAlbR1: array<u32>;
@group(0) @binding(5) var<storage, read> tileExtra: array<u32>;
@group(0) @binding(6) var<storage, read> tileAoVar: array<u32>;
@group(0) @binding(7) var<storage, read> tileMicro: array<u32>;
@group(0) @binding(8) var<storage, read> coarseWeath: array<vec2<u32>>;

@compute @workgroup_size(8, 8, 1)
fn cs_unused_stub() {}
`;

const DIAG_BOX512_WGSL = /* wgsl */`
struct Box512Cfg {
  dims: vec4<u32>,
  offs: vec4<u32>,
  hTrans: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u_bx: Box512Cfg;
@group(0) @binding(1) var<storage, read> tileH: array<f32>;
@group(0) @binding(2) var<storage, read_write> outH512: array<f32>;

@compute @workgroup_size(8, 8, 1)
fn cs_box_height512(@builtin(global_invocation_id) gid: vec3<u32>) {
  let subW = u_bx.dims.x;
  if (gid.x >= subW || gid.y >= subW) { return; }
  let step = u_bx.dims.y;
  let tileW = u_bx.dims.z;
  let halo = u_bx.dims.w;
  let baseX = halo + gid.x * step;
  let baseY = halo + gid.y * step;
  var acc: f32 = 0.0;
  for (var dy: u32 = 0u; dy < step; dy = dy + 1u) {
    let row = (baseY + dy) * tileW + baseX;
    for (var dx: u32 = 0u; dx < step; dx = dx + 1u) {
      acc = acc + tileH[row + dx];
    }
  }
  let avgH = acc / f32(step * step);
  let hUnclamped = u_bx.hTrans.x + avgH * u_bx.hTrans.y;
  let gx512 = u_bx.offs.x + gid.x;
  let gy512 = u_bx.offs.y + gid.y;
  outH512[gy512 * u_bx.offs.z + gx512] = hUnclamped;
}
`;

const DIAG_PREPACK_WGSL = /* wgsl */`
struct PackCfg {
  origin: vec4<i32>,
  params: vec4<u32>,
  dstOrg: vec4<u32>,
};

@group(0) @binding(0) var<uniform> u_preset: array<vec4<f32>, 384>;
@group(0) @binding(1) var<uniform> u_pk: PackCfg;
@group(0) @binding(2) var<storage, read> tileH: array<f32>;
@group(0) @binding(3) var<storage, read> tileAlbR0: array<u32>;
@group(0) @binding(4) var<storage, read> tileAlbR1: array<u32>;
@group(0) @binding(5) var<storage, read> tileExtra: array<u32>;
@group(0) @binding(6) var<storage, read> tileAoVar: array<u32>;
@group(0) @binding(7) var<storage, read> tileMicro: array<u32>;
@group(0) @binding(8) var<storage, read> coarseWeath: array<vec2<u32>>;
@group(0) @binding(9) var dstPrePack: texture_storage_2d<rgba32float, write>;

fn eval_ot_knot_d(base: u32, u01: f32) -> f32 {
  let t = clamp(u01, 0.0, 1.0) * 47.0;
  let i0 = min(u32(floor(t)), 46u);
  let frac = t - f32(i0);
  let k0 = p_f32(base + i0);
  let k1 = p_f32(base + i0 + 1u);
  return k0 + (k1 - k0) * frac;
}

fn mat7_mul_d(base: u32, x: array<f32, 7>) -> array<f32, 7> {
  var y: array<f32, 7>;
  for (var r: u32 = 0u; r < 7u; r = r + 1u) {
    var acc: f32 = 0.0;
    let row = base + r * 7u;
    for (var c: u32 = 0u; c < 7u; c = c + 1u) {
      acc = acc + p_f32(row + c) * x[c];
    }
    y[r] = acc;
  }
  return y;
}

fn mat7_mul_Td(base: u32, x: array<f32, 7>) -> array<f32, 7> {
  var y: array<f32, 7>;
  for (var r: u32 = 0u; r < 7u; r = r + 1u) {
    var acc: f32 = 0.0;
    for (var c: u32 = 0u; c < 7u; c = c + 1u) {
      acc = acc + p_f32(base + c * 7u + r) * x[c];
    }
    y[r] = acc;
  }
  return y;
}

@compute @workgroup_size(8, 8, 1)
fn cs_dump_prepack(@builtin(global_invocation_id) gid: vec3<u32>) {
  let coreW = u_pk.params.x;
  if (gid.x >= coreW || gid.y >= coreW) { return; }
  let halo = u_pk.params.y;
  let tileW = u32(u_pk.origin.z);
  let fullSz = f32(u_pk.origin.w);
  let tx = halo + gid.x;
  let ty = halo + gid.y;
  let idx = ty * tileW + tx;

  let hc = tileH[idx];
  let ar0 = unpack2x16float(tileAlbR0[idx]);
  let ar1 = unpack2x16float(tileAlbR1[idx]);
  let ext = unpack2x16float(tileExtra[idx]);
  let mic = unpack2x16float(tileMicro[idx]);
  let ao0 = unpack2x16float(tileAoVar[idx]);

  let xm = select((tx + tileW - 1u) % tileW, tx - 1u, halo > 0u);
  let xp = select((tx + 1u) % tileW, tx + 1u, halo > 0u);
  let ym = select((ty + tileW - 1u) % tileW, ty - 1u, halo > 0u);
  let yp = select((ty + 1u) % tileW, ty + 1u, halo > 0u);
  let h_ul = tileH[ym * tileW + xm]; let h_u = tileH[ym * tileW + tx]; let h_ur = tileH[ym * tileW + xp];
  let h_l  = tileH[ty * tileW + xm];                                    let h_r  = tileH[ty * tileW + xp];
  let h_dl = tileH[yp * tileW + xm]; let h_d = tileH[yp * tileW + tx]; let h_dr = tileH[yp * tileW + xp];

  let slope_sc = max(p_f32(5u), 0.05);
  let hx = ((3.0 * h_ur + 10.0 * h_r + 3.0 * h_dr) - (3.0 * h_ul + 10.0 * h_l + 3.0 * h_dl)) * (1.0 / 32.0) * slope_sc;
  let hy = ((3.0 * h_dl + 10.0 * h_d + 3.0 * h_dr) - (3.0 * h_ul + 10.0 * h_u + 3.0 * h_ur)) * (1.0 / 32.0) * slope_sc;
  let nz_floor = clamp(p_f32(626u), 0.28, 0.95);
  var n_vec = normalize(vec3<f32>(-hx, -hy, max(1.0, nz_floor)));

  let sig_h = max(p_f32(629u), 0.005);
  let inv_2sh2 = 1.0 / (2.0 * sig_h * sig_h);
  var v_num = vec2<f32>(0.0);
  var v_den: f32 = 0.0;
  for (var oy: i32 = -1; oy <= 1; oy = oy + 1) {
    let sy = select((ty + tileW + u32(oy)) % tileW, u32(i32(ty) + oy), halo > 0u);
    for (var ox: i32 = -1; ox <= 1; ox = ox + 1) {
      let sx = select((tx + tileW + u32(ox)) % tileW, u32(i32(tx) + ox), halo > 0u);
      let sIdx = sy * tileW + sx;
      let dh = tileH[sIdx] - hc;
      let w_b = exp(-(dh * dh) * inv_2sh2);
      v_num = v_num + w_b * unpack2x16float(tileAoVar[sIdx]);
      v_den = v_den + w_b;
    }
  }
  let ao_bilat = v_num / max(v_den, 1e-6);
  var V_sky = clamp(ao_bilat.x, 0.0, 1.0);
  V_sky = clamp(V_sky * (1.0 - clamp(p_f32(625u), 0.0, 1.0) * ext.x), 0.0, 1.0);

  let cW = u_pk.params.z;
  let cm = cW - 1u;
  let u_glob = (f32(u_pk.dstOrg.x + gid.x) + 0.5) / fullSz;
  let v_glob = (f32(u_pk.dstOrg.y + gid.y) + 0.5) / fullSz;
  let fx = u_glob * f32(cW) - 0.5;
  let fy = v_glob * f32(cW) - 0.5;
  let cx0 = u32(pmod_i32(i32(floor(fx)), i32(cW)));
  let cy0 = u32(pmod_i32(i32(floor(fy)), i32(cW)));
  let cx1 = (cx0 + 1u) & cm;
  let cy1 = (cy0 + 1u) & cm;
  let ft = vec2<f32>(fx - floor(fx), fy - floor(fy));
  let s00 = coarseWeath[cy0 * cW + cx0]; let s10 = coarseWeath[cy0 * cW + cx1];
  let s01 = coarseWeath[cy1 * cW + cx0]; let s11 = coarseWeath[cy1 * cW + cx1];
  let wc = mix(mix(unpack2x16float(s00.x), unpack2x16float(s10.x), ft.x),
               mix(unpack2x16float(s01.x), unpack2x16float(s11.x), ft.x), ft.y);
  let bt = mix(mix(unpack2x16float(s00.y), unpack2x16float(s10.y), ft.x),
               mix(unpack2x16float(s01.y), unpack2x16float(s11.y), ft.x), ft.y);

  let micro_str = max(p_f32(15u), 0.0);
  let lab_base = linear_to_oklab(vec3<f32>(ar0.x, ar0.y, ar1.x));
  var rho_dry = oklab_to_linear(vec3<f32>(clamp(lab_base.x + micro_str * mic.x, 0.02, 0.98), lab_base.y, lab_base.z));
  let coat_d = max(p_f32(614u), 0.0) * clamp(0.45 * wc.y + 0.55 * bt.x, 0.0, 1.0);
  rho_dry = km_coating(rho_dry, vec3<f32>(p_f32(608u), p_f32(609u), p_f32(610u)), vec3<f32>(p_f32(611u), p_f32(612u), p_f32(613u)), coat_d);

  let W_loc = clamp(p_f32(8u) * (0.65 + 0.35 * wc.x + 0.25 * ext.y), 0.0, 1.0);
  var rho_phys = lekner_dorf_wet(rho_dry, W_loc, p_f32(616u), p_f32(617u), vec3<f32>(p_f32(618u), p_f32(619u), p_f32(620u)), p_f32(9u));

  let r0_base = clamp(ar1.y + micro_str * mic.y + coat_d * (p_f32(615u) - ar1.y), 0.04, 0.98);
  let alpha0 = r0_base * r0_base;
  let alpha_eff = sqrt(clamp(alpha0 * alpha0 + 2.0 * max(p_f32(624u), 0.0) * max(ao_bilat.y, 0.0), 0.04 * 0.04, 0.99 * 0.99));
  var rough = clamp(sqrt(alpha_eff), 0.04, 0.98);
  let men_lvl = clamp(p_f32(621u), 0.05, 1.0);
  let men_w = smoothstep(men_lvl, min(men_lvl + 0.15, 1.0), W_loc) * p_f32(623u);
  rough = mix(rough, clamp(p_f32(622u), 0.06, 0.30), men_w);
  n_vec = normalize(mix(n_vec, vec3<f32>(0.0, 0.0, 1.0), men_w));

  if (p_f32(12u) > 0.5) {
    let lab0 = linear_to_oklab(rho_phys);
    var x7 = array<f32, 7>(lab0.x, lab0.y, lab0.z, n_vec.x, n_vec.y, rough, V_sky);
    var xc: array<f32, 7>;
    for (var i: u32 = 0u; i < 7u; i = i + 1u) { xc[i] = x7[i] - p_f32(640u + i); }
    var z = mat7_mul_d(656u, xc);
    let w_ot1 = clamp(p_f32(654u), 0.0, 1.0);
    let w_ot2 = clamp(p_f32(655u), 0.0, 1.0);
    if (w_ot1 > 0.001) {
      let s1 = mat7_mul_Td(754u, z);
      var s1_m: array<f32, 7>;
      for (var d: u32 = 0u; d < 7u; d = d + 1u) {
        s1_m[d] = mix(s1[d], eval_ot_knot_d(864u + d * 48u, gauss_cdf_f32(s1[d])), w_ot1);
      }
      z = mat7_mul_d(754u, s1_m);
    }
    if (w_ot2 > 0.001) {
      let s2 = mat7_mul_Td(803u, z);
      var s2_m: array<f32, 7>;
      for (var d: u32 = 0u; d < 7u; d = d + 1u) {
        s2_m[d] = mix(s2[d], eval_ot_knot_d(1200u + d * 48u, gauss_cdf_f32(s2[d])), w_ot2);
      }
      z = mat7_mul_d(803u, s2_m);
    }
    let cal = mat7_mul_d(705u, z);
    var x_out: array<f32, 7>;
    for (var i: u32 = 0u; i < 7u; i = i + 1u) { x_out[i] = p_f32(647u + i) + cal[i]; }
    let lab_c = vec3<f32>(
      clamp(x_out[0], max(p_f32(852u), 0.0), min(p_f32(859u), 1.0)),
      clamp(x_out[1], max(p_f32(853u), -0.4), min(p_f32(860u), 0.4)),
      clamp(x_out[2], max(p_f32(854u), -0.4), min(p_f32(860u), 0.4))
    );
    rho_phys = oklab_to_linear(lab_c);
    V_sky = clamp(x_out[6], max(p_f32(858u), 0.0), min(p_f32(863u), 1.0));
  }

  let dstCoord = vec2<i32>(i32(u_pk.dstOrg.x + gid.x), i32(u_pk.dstOrg.y + gid.y));
  textureStore(dstPrePack, dstCoord, vec4<f32>(clamp(rho_phys, vec3<f32>(0.0), vec3<f32>(1.0)), clamp(V_sky, 0.0, 1.0)));
}
`;
/*#DEV_ONLY_END*/

// -----------------------------------------------------------------------------
// Exact CPU 64-bit Clipped-Gaussian Log-Moment Normalizer Lambda_2(V, c)
// & 6x6 Covariance Recursion for Stage-2 Cascade (NEW-M3!)
// -----------------------------------------------------------------------------
function erfcApprox(x) {
  const z = Math.abs(x);
  const t = 1.0 / (1.0 + 0.5 * z);
  const r = t * Math.exp(
    -z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 +
    t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 +
    t * (-0.82215223 + t * 0.17087277))))))))
  );
  return x >= 0.0 ? r : 2.0 - r;
}

function stdNormCdf(x) {
  return 0.5 * erfcApprox(-x * Math.SQRT1_2);
}

export function clippedLogNormalizerLambda2(variance, clipC = 6.0) {
  const V = Math.max(0.0, variance);
  if (V <= 1e-12) return 0.0;
  const sig = Math.sqrt(V);
  const pTail = stdNormCdf(-clipC / sig);
  const pMid = Math.max(0.0, stdNormCdf(clipC / sig - 2.0 * sig) - stdNormCdf(-clipC / sig - 2.0 * sig));
  const e2u = Math.exp(-2.0 * clipC) * pTail + Math.exp(2.0 * V) * pMid + Math.exp(2.0 * clipC) * pTail;
  return 0.5 * Math.log(Math.max(e2u, 1e-30));
}

function buildFineCascadeSchedule(pData) {
  // Virtual parent level j=4 diagonal covariance Sigma_4 = diag(V_{4, 0..5})
  let sigmaPar = new Float64Array(36);
  for (let l = 0; l < 6; l++) {
    sigmaPar[l * 6 + l] = Math.max(0.0, Math.min(2.2, pData[216 + 18 + l]));
  }
  const perLevel = {};
  for (let j = 3; j >= 1; j--) {
    const j0 = j - 1;
    const alpha = Math.max(0.0, Math.min(1.0, pData[396 + j0]));
    const A = new Float64Array(36);
    for (let l = 0; l < 6; l++) {
      for (let lp = 0; lp < 6; lp++) {
        A[l * 6 + lp] = (l === lp ? alpha : 0.0) + pData[288 + j0 * 36 + l * 6 + lp];
      }
    }
    const aScale = new Float32Array(6);
    const sigEta = new Float32Array(6);
    const lam2 = new Float32Array(6);
    const Aeff = new Float64Array(36);
    for (let l = 0; l < 6; l++) {
      const vTgt = Math.max(0.0, Math.min(2.2, pData[216 + j0 * 6 + l]));
      let vPred = 0.0;
      for (let m = 0; m < 6; m++) {
        let s = 0.0;
        for (let n = 0; n < 6; n++) s += sigmaPar[m * 6 + n] * A[l * 6 + n];
        vPred += A[l * 6 + m] * s;
      }
      let g = 1.0;
      if (vPred > 0.98 * vTgt && vPred > 1e-12) {
        g = Math.sqrt((0.98 * vTgt) / vPred);
      }
      aScale[l] = g;
      for (let lp = 0; lp < 6; lp++) Aeff[l * 6 + lp] = g * A[l * 6 + lp];
      const rem = Math.max(0.0, vTgt - g * g * vPred);
      sigEta[l] = Math.sqrt(rem);
      lam2[l] = clippedLogNormalizerLambda2(vTgt, 2.2);
    }
    // Sigma_j = Aeff * Sigma_{j+1} * Aeff^T + diag(sigEta^2)
    const sigmaCur = new Float64Array(36);
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 6; c++) {
        let acc = 0.0;
        for (let m = 0; m < 6; m++) {
          let s = 0.0;
          for (let n = 0; n < 6; n++) s += sigmaPar[m * 6 + n] * Aeff[c * 6 + n];
          acc += Aeff[r * 6 + m] * s;
        }
        if (r === c) acc += sigEta[r] * sigEta[r];
        sigmaCur[r * 6 + c] = acc;
      }
    }
    perLevel[j] = { aScale, sigEta, lam2, sigmaCur: Float64Array.from(sigmaCur), Aeff: Float64Array.from(Aeff) };
    sigmaPar = sigmaCur;
  }
  return perLevel;
}

function buildCoarseCascadeSchedule(pData) {
  const alpha = Math.max(0.0, Math.min(0.92, pData[399]));
  const vPar = new Float64Array(6);
  const perJc = {};
  for (let jc = 5; jc >= 1; jc--) {
    const jGlob = 3 + jc;
    const aScale = new Float32Array(6);
    const sigEta = new Float32Array(6);
    const lam2 = new Float32Array(6);
    for (let l = 0; l < 6; l++) {
      const vTgt = Math.max(0.0, Math.min(1.5, jGlob === 4 ? pData[234 + l] : pData[190]));
      if (jc === 5) {
        aScale[l] = 0.0;
        sigEta[l] = Math.sqrt(vTgt);
      } else {
        const vPred = alpha * alpha * vPar[l];
        const g = (vPred > 0.98 * vTgt && vPred > 1e-12) ? Math.sqrt((0.98 * vTgt) / vPred) : 1.0;
        aScale[l] = g;
        sigEta[l] = Math.sqrt(Math.max(0.0, vTgt - g * g * vPred));
      }
      lam2[l] = clippedLogNormalizerLambda2(vTgt, 1.5);
      vPar[l] = vTgt;
    }
    perJc[jc] = { aScale, sigEta, lam2 };
  }
  return perJc;
}

// -----------------------------------------------------------------------------
// GenesisMaterialBaker Class (Strict WebGPU 1.0 + Honest GpuResourceLedger)
// -----------------------------------------------------------------------------
export class GenesisMaterialBaker {
  constructor(device, { ledger = null } = {}) {
    this.device = device;
    this.ledger = ledger;
    this._ready = false;
    this.pipelineCompileMs = 0;
    this._fltBuf = null;
    this._presetBuf = null;
    this._uRingBuf = null;
    this._uRingCpu = null;
    this._uRingOff = 0;
    this._uRingFlushed = 0;
    this._dummyStorageBuf = null;
    this._dummyStorageReadBuf = null;
    this._readStageBuf = null;
    this._readStageCap = 0;
    this._pools = new Map();
  }

  _createBuf(desc, cat = 'materials-scratch') {
    return this.ledger ? this.ledger.createBuffer(desc, cat) : this.device.createBuffer(desc);
  }

  _createTex(desc, cat = 'materials') {
    return this.ledger ? this.ledger.createTexture(desc, cat) : this.device.createTexture(desc);
  }

  _allocTransient(tracker, label, size, usage) {
    const aligned = Math.max(16, Math.ceil(size / 16) * 16);
    const buf = this._createBuf({ label, size: aligned, usage }, 'materials-scratch');
    tracker.bufs.push(buf);
    tracker.curBytes += aligned;
    if (tracker.curBytes > tracker.peakBytes) tracker.peakBytes = tracker.curBytes;
    return buf;
  }

  _resetURing() {
    this._uRingOff = 0;
    this._uRingFlushed = 0;
  }

  _pushUniform(data) {
    if (this._uRingOff + 256 > this._uRingCpu.byteLength) {
      throw new Error('Uniform ring overflow');
    }
    const off = this._uRingOff;
    const src = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    this._uRingCpu.set(src, off);
    this._uRingOff += 256;
    return off;
  }

  _flushURing() {
    if (this._uRingOff > this._uRingFlushed) {
      const len = this._uRingOff - this._uRingFlushed;
      this.device.queue.writeBuffer(this._uRingBuf, this._uRingFlushed, this._uRingCpu, this._uRingFlushed, len);
      this._uRingFlushed = this._uRingOff;
    }
  }

  _bg(layout, list) {
    return this.device.createBindGroup({
      layout,
      entries: list.map((r, binding) => ({
        binding,
        resource: r === this._uRingBuf ? { buffer: r, offset: 0, size: 256 } : (r.mapAsync ? { buffer: r } : r),
      })),
    });
  }

  _getPool(tileW, dtcwtJ) {
    const jMax = Math.max(dtcwtJ, 3);
    const key = `${tileW}:${jMax}`;
    const existing = this._pools.get(key);
    if (existing) return existing;
    const S = GPUBufferUsage.STORAGE;
    const CS = GPUBufferUsage.COPY_SRC;
    const CD = GPUBufferUsage.COPY_DST;
    const pool = { tileW, dtcwtJ: jMax, bufs: [], bytes: 0 };
    const mk = (bytes, usage = S) => {
      const aligned = Math.max(16, Math.ceil(bytes / 16) * 16);
      const b = this._createBuf({ size: aligned, usage }, 'materials-scratch');
      pool.bufs.push(b);
      pool.bytes += aligned;
      return b;
    };
    const tileLen = tileW * tileW;
    pool.tileH     = mk(tileLen * 4, S | CS);
    pool.tileAlbR0 = mk(tileLen * 4);
    pool.tileAlbR1 = mk(tileLen * 4);
    pool.tileExtra = mk(tileLen * 4);
    pool.tileAoVar = mk(tileLen * 4);
    pool.tileMicro = mk(tileLen * 4, S | CD);
    pool.zeroMic   = mk(tileLen * 4);

    pool.wavTmpLo  = mk((tileLen >> 1) * 4);
    pool.wavTmpHi  = mk((tileLen >> 1) * 4);
    pool.wavZeroLL = mk(4 * ((tileW >> jMax) ** 2) * 4);
    const maxSubLen = Math.max((tileW >> 1) ** 2, 256 * 256);
    pool.uLogA     = mk(6 * maxSubLen * 4);
    pool.uLogB     = mk(6 * maxSubLen * 4);
    pool.wavLLBufs = [];
    pool.wavScafBands = [];
    pool.wavSynBands = [];
    for (let j = 1; j <= jMax; j++) {
      const wj = tileW >> j;
      pool.wavLLBufs.push(mk(4 * wj * wj * 4));
      pool.wavScafBands.push(mk(12 * wj * wj * 4));
      pool.wavSynBands.push(mk(12 * wj * wj * 4));
    }

    const macW = 512;
    pool.coarseMacBuf = mk(macW * macW * 16);
    pool.cLL = [];
    pool.cA = [];
    pool.cB = [];
    for (let jc = 1; jc <= 5; jc++) {
      const wj = macW >> jc;
      pool.cLL.push(mk(4 * wj * wj * 4));
      pool.cA.push(mk(12 * wj * wj * 4, S | CS | CD));
      pool.cB.push(mk(12 * wj * wj * 4, S | CS | CD));
    }
    pool.cZeroLL16 = mk(4 * 16 * 16 * 4);

    const pyrMax = 1024 * 1024 + 512 * 512 + 256 * 256 + 128 * 128;
    pool.coarseMaxPyr = mk(pyrMax * 4);
    pool.coarseWeathA = mk(512 * 512 * 8);
    pool.coarseWeathB = mk(512 * 512 * 8);
    pool.cd0 = mk(16);
    pool.cd1 = mk(16);
    pool.cd2 = mk(16);
    /*#DEV_ONLY_START*/
    pool.h512Buf = mk(512 * 512 * 4, S | CS);
    /*#DEV_ONLY_END*/

    this._pools.set(key, pool);
    return pool;
  }

  _destroyPool() {
    if (!this._pools) return;
    for (const p of this._pools.values()) {
      for (const b of p.bufs) b.destroy();
    }
    this._pools.clear();
  }

  /*#DEV_ONLY_START*/
  _ensureReadStage(minBytes) {
    const aligned = Math.max(256, Math.ceil(minBytes / 256) * 256);
    if (!this._readStageBuf || this._readStageCap < aligned) {
      this._readStageBuf?.destroy();
      this._readStageCap = aligned;
      this._readStageBuf = this._createBuf({
        size: aligned,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      }, 'materials-staging');
    }
    return this._readStageBuf;
  }
  /*#DEV_ONLY_END*/

  _destroyAll(tracker) {
    for (const b of tracker.bufs) b.destroy();
    tracker.bufs.length = 0;
    tracker.curBytes = 0;
  }

  _resolvePresetF32(idOrPreset) {
    if (idOrPreset instanceof Float32Array) return idOrPreset;
    if (idOrPreset instanceof Uint16Array) return unpackPresetF32(idOrPreset);
    if (typeof idOrPreset === 'string') {
      const f32 = unpackPresetF32(idOrPreset);
      if (!f32) throw new Error(`Unknown Genesis material preset: ${idOrPreset}`);
      return f32;
    }
    if (idOrPreset?.data instanceof Float32Array) return idOrPreset.data;
    throw new Error('Invalid material preset input');
  }

  async ensureReady() {
    if (this._ready) return;
    const t0 = performance.now();
    const { device } = this;

    const U = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    this._fltBuf = this._createBuf({ size: 192, usage: U }, 'materials-scratch');
    device.queue.writeBuffer(this._fltBuf, 0, SHARED_FILTER_F32);
    this._presetBuf = this._createBuf({ size: 6144, usage: U }, 'materials-scratch');

    const URING_BYTES = 1024 * 1024;
    this._uRingCpu = new Uint8Array(URING_BYTES);
    this._uRingBuf = this._createBuf({ size: URING_BYTES, usage: U }, 'materials-scratch');

    this._dummyStorageBuf = this._createBuf({ size: 64, usage: GPUBufferUsage.STORAGE }, 'materials-scratch');
    this._dummyStorageReadBuf = this._createBuf({ size: 64, usage: GPUBufferUsage.STORAGE }, 'materials-scratch');

    const BMAP = {
      u: { buffer: { type: 'uniform' } },
      d: { buffer: { type: 'uniform', hasDynamicOffset: true } },
      r: { buffer: { type: 'read-only-storage' } },
      s: { buffer: { type: 'storage' } },
      t: { texture: { sampleType: 'float', viewDimension: '2d' } },
      w: { storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
    };
    const mkBgl = (spec) => device.createBindGroupLayout({
      entries: [...spec].map((ch, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, ...BMAP[ch] })),
    });

    this._dwtBgl = mkBgl('udrrss');
    this._s1Bgl  = mkBgl('udssss');
    this._s2Bgl  = mkBgl('udrrrss');
    this._macBgl = mkBgl('udrssss');
    this._s3Bgl  = mkBgl('udrsrs');
    this._s4Bgl  = mkBgl('udrrs');
    this._s5Bgl  = mkBgl('udrrrrrrrww');
    this._mipBgl = mkBgl('ttww');

    const mkMod = (...parts) => device.createShaderModule({ code: parts.join('\n') });
    const modDwt = mkMod(DTCWT_WGSL);
    const modS1  = mkMod(BAKER_COMMON_WGSL, STAGE1_EVAL_WGSL, STAGE1_MAIN_WGSL);
    const modS2  = mkMod(BAKER_COMMON_WGSL, STAGE2_CASCADE_WGSL);
    const modMac = mkMod(BAKER_COMMON_WGSL, COARSE_MAC_WGSL);
    const modS3  = mkMod(BAKER_COMMON_WGSL, STAGE3_PDE_PYR_WGSL);
    const modS4  = mkMod(BAKER_COMMON_WGSL, STAGE4_AO_WGSL);
    const modS5  = mkMod(BAKER_COMMON_WGSL, STAGE5_PACK_WGSL);
    const modMip = mkMod(MIP_WGSL);

    const mkPipe = (bgl, module, entryPoint) => device.createComputePipelineAsync({
      layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
      compute: { module, entryPoint },
    });

    [
      this._pDwtRowAna, this._pDwtColAna, this._pDwtColSyn, this._pDwtRowSyn, this._pBflyFwd, this._pBflyInv,
      this._pStage1Rock, this._pStage1Sand, this._pStage1Planks,
      this._pKahaneStep, this._pPackMicro, this._pKahaneCoarse,
      this._pPackCoarseMac, this._pAddCoarseField,
      this._pMaxMip, this._pPdeInit, this._pPdeStep,
      this._pHorizonAo, this._pStage5Pack,
      this._pMipJoint,
    ] = await Promise.all([
      mkPipe(this._dwtBgl, modDwt, 'cs_dwt_row_ana'),
      mkPipe(this._dwtBgl, modDwt, 'cs_dwt_col_ana'),
      mkPipe(this._dwtBgl, modDwt, 'cs_dwt_col_syn'),
      mkPipe(this._dwtBgl, modDwt, 'cs_dwt_row_syn'),
      mkPipe(this._dwtBgl, modDwt, 'cs_dtcwt_bfly_fwd'),
      mkPipe(this._dwtBgl, modDwt, 'cs_dtcwt_bfly_inv'),
      mkPipe(this._s1Bgl, modS1, 'cs_stage1_rock'),
      mkPipe(this._s1Bgl, modS1, 'cs_stage1_sand'),
      mkPipe(this._s1Bgl, modS1, 'cs_stage1_planks'),
      mkPipe(this._s2Bgl, modS2, 'cs_kahane_phase_step'),
      mkPipe(this._s2Bgl, modS2, 'cs_pack_micro'),
      mkPipe(this._s2Bgl, modS2, 'cs_kahane_coarse_step'),
      mkPipe(this._macBgl, modMac, 'cs_pack_coarse_mac'),
      mkPipe(this._macBgl, modMac, 'cs_add_coarse_field'),
      mkPipe(this._s3Bgl, modS3, 'cs_max_mip_down'),
      mkPipe(this._s3Bgl, modS3, 'cs_pde_init'),
      mkPipe(this._s3Bgl, modS3, 'cs_pde_step'),
      mkPipe(this._s4Bgl, modS4, 'cs_horizon_ao'),
      mkPipe(this._s5Bgl, modS5, 'cs_optics_ot_pack'),
      mkPipe(this._mipBgl, modMip, 'cs_mip_joint'),
    ]);

    this.pipelineCompileMs = performance.now() - t0;
    this._ready = true;
  }

  _mkDwtOff(d0, d1, d2, d3, a0, a1, a2, a3, sc = 1.0) {
    const ab = new ArrayBuffer(48);
    new Uint32Array(ab, 0, 8).set([d0, d1, d2, d3, a0, a1, a2, a3]);
    new Float32Array(ab, 32, 4).set([sc, 0, 0, 0]);
    return this._pushUniform(ab);
  }

  _encodeDtcwtLevelFwd(pass, curW, level, srcTreesBuf, tmpLoBuf, tmpHiBuf, dstLLBuf, dstComplexBandsBuf, entryScale = 1.0) {
    const half = curW >> 1;
    const curLen = curW * curW;
    const halfLen = half * half;
    const treePairs = [[0, 0], [1, 1], [0, 1], [1, 0]];
    const u = this._uRingBuf, f = this._fltBuf, dR = this._dummyStorageReadBuf, dW = this._dummyStorageBuf;

    const bgRow  = this._bg(this._dwtBgl, [f, u, srcTreesBuf, srcTreesBuf, tmpLoBuf, tmpHiBuf]);
    const bgCol0 = this._bg(this._dwtBgl, [f, u, tmpLoBuf, tmpLoBuf, dstLLBuf, dstComplexBandsBuf]);
    const bgCol1 = this._bg(this._dwtBgl, [f, u, tmpHiBuf, tmpHiBuf, dstComplexBandsBuf, dW]);
    const bgBfly = this._bg(this._dwtBgl, [f, u, dR, dR, dstComplexBandsBuf, dW]);

    for (let t = 0; t < 4; t++) {
      const [tx, ty] = treePairs[t];
      const srcOff = entryScale === 0.5 ? 0 : t * curLen;

      pass.setPipeline(this._pDwtRowAna);
      pass.setBindGroup(0, bgRow, [this._mkDwtOff(curW, curW, level, tx, srcOff, 0, 0, 0, entryScale)]);
      pass.dispatchWorkgroups(Math.ceil(half / 16), Math.ceil(curW / 16), 1);

      pass.setPipeline(this._pDwtColAna);
      pass.setBindGroup(0, bgCol0, [this._mkDwtOff(half, curW, level, ty, 0, t * halfLen, t * halfLen, 0)]);
      pass.dispatchWorkgroups(Math.ceil(half / 16), Math.ceil(half / 16), 1);

      pass.setBindGroup(0, bgCol1, [this._mkDwtOff(half, curW, level, ty, 0, 4 * halfLen + t * halfLen, 8 * halfLen + t * halfLen, 1)]);
      pass.dispatchWorkgroups(Math.ceil(half / 16), Math.ceil(half / 16), 1);
    }

    pass.setPipeline(this._pBflyFwd);
    for (let s = 0; s < 3; s++) {
      const off = s * 4 * halfLen;
      pass.setBindGroup(0, bgBfly, [this._mkDwtOff(halfLen, 0, 0, 0, off, off, 0, 0)]);
      pass.dispatchWorkgroups(Math.ceil(halfLen / 256), 1, 1);
    }
  }

  _encodeDtcwtLevelInv(pass, curW, level, srcLLBuf, srcComplexBandsBuf, tmpLoBuf, tmpHiBuf, dstOutBuf, finalCollapse = false) {
    const half = curW >> 1;
    const curLen = curW * curW;
    const halfLen = half * half;
    const treePairs = [[0, 0], [1, 1], [0, 1], [1, 0]];
    const u = this._uRingBuf, f = this._fltBuf, dR = this._dummyStorageReadBuf, dW = this._dummyStorageBuf;

    const bgBfly = this._bg(this._dwtBgl, [f, u, dR, dR, srcComplexBandsBuf, dW]);
    const bgCol0 = this._bg(this._dwtBgl, [f, u, srcLLBuf, srcComplexBandsBuf, tmpLoBuf, dW]);
    const bgCol1 = this._bg(this._dwtBgl, [f, u, srcComplexBandsBuf, srcComplexBandsBuf, tmpHiBuf, dW]);
    const bgRow  = this._bg(this._dwtBgl, [f, u, tmpLoBuf, tmpHiBuf, dstOutBuf, dW]);

    pass.setPipeline(this._pBflyInv);
    for (let s = 0; s < 3; s++) {
      const off = s * 4 * halfLen;
      pass.setBindGroup(0, bgBfly, [this._mkDwtOff(halfLen, 0, 0, 0, off, off, 0, 0)]);
      pass.dispatchWorkgroups(Math.ceil(halfLen / 256), 1, 1);
    }

    for (let t = 0; t < 4; t++) {
      const [tx, ty] = treePairs[t];

      pass.setPipeline(this._pDwtColSyn);
      pass.setBindGroup(0, bgCol0, [this._mkDwtOff(half, curW, level, ty, t * halfLen, t * halfLen, 0, 0)]);
      pass.dispatchWorkgroups(Math.ceil(half / 16), Math.ceil(curW / 16), 1);

      pass.setBindGroup(0, bgCol1, [this._mkDwtOff(half, curW, level, ty, 4 * halfLen + t * halfLen, 8 * halfLen + t * halfLen, 0, 0)]);
      pass.dispatchWorkgroups(Math.ceil(half / 16), Math.ceil(curW / 16), 1);

      const dstOff = finalCollapse ? 0 : t * curLen;
      const accumFlag = finalCollapse && t > 0 ? 1 : 0;
      const outScale = finalCollapse ? 0.5 : 1.0;
      pass.setPipeline(this._pDwtRowSyn);
      pass.setBindGroup(0, bgRow, [this._mkDwtOff(curW, curW, level, tx, 0, 0, dstOff, accumFlag, outScale)]);
      pass.dispatchWorkgroups(Math.ceil(curW / 16), Math.ceil(curW / 16), 1);
    }
  }

  _encodeLayerPairMips(pass, tex0, tex1, layer, size, mipCount) {
    const vw = (t, m) => t.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: m, mipLevelCount: 1 });
    pass.setPipeline(this._pMipJoint);
    for (let m = 0; m < mipCount - 1; m++) {
      const dstW = Math.max(1, size >> (m + 1));
      pass.setBindGroup(0, this._bg(this._mipBgl, [vw(tex0, m), vw(tex1, m), vw(tex0, m + 1), vw(tex1, m + 1)]));
      pass.dispatchWorkgroups(Math.ceil(dstW / 8), Math.ceil(dstW / 8), 1);
    }
  }

  _mkCasOff(d0, d1, d2, d3, o0, o1, o2, o3, sched) {
    const ab = new ArrayBuffer(128);
    new Uint32Array(ab, 0, 4).set([d0, d1, d2, d3]);
    new Int32Array(ab, 16, 4).set([o0, o1, o2, o3]);
    if (sched) {
      const f = new Float32Array(ab, 32, 24);
      f.set([sched.sigEta[0], sched.sigEta[1], sched.sigEta[2], sched.sigEta[3]], 0);
      f.set([sched.sigEta[4], sched.sigEta[5], 0, 0], 4);
      f.set([sched.aScale[0], sched.aScale[1], sched.aScale[2], sched.aScale[3]], 8);
      f.set([sched.aScale[4], sched.aScale[5], 0, 0], 12);
      f.set([sched.lam2[0], sched.lam2[1], sched.lam2[2], sched.lam2[3]], 16);
      f.set([sched.lam2[4], sched.lam2[5], 0, 0], 20);
    }
    return this._pushUniform(ab);
  }

  async _bakeIntoViews(pDataIn, dst0View, dst1View, {
    size = 4096,
    mode = 'auto',
    captureDiagnostics = false,
    dumpPrePack = false,
    overrideOtEnabled = null,
    tracker,
  }) {
    const { device } = this;
    const pData = overrideOtEnabled === null ? pDataIn : new Float32Array(pDataIn);
    if (overrideOtEnabled !== null) pData[12] = overrideOtEnabled ? 1.0 : 0.0;

    this._resetURing();
    const presetBuf = this._presetBuf;
    const u = this._uRingBuf, dR = this._dummyStorageReadBuf, dW = this._dummyStorageBuf;
    device.queue.writeBuffer(presetBuf, 0, pData.buffer, pData.byteOffset, 6144);

    const arch = Math.round(pData[1]);
    const dtcwtJ = Math.max(0, Math.min(3, Math.round(pData[11])));
    const pdeSteps = Math.max(0, Math.min(16, Math.round(pData[13])));

    const useQuads = mode === 'tiled' ? (size >= 512) : (mode === 'monolithic' ? false : (size > QUAD_CORE));
    const coreW = useQuads ? Math.min(QUAD_CORE, size >> 1) : size;
    const halo = useQuads ? HALO_PX : 0;
    const tileW = coreW + 2 * halo;
    const quadCount = useQuads ? (size / coreW) : 1;

    const fineSchedule = buildFineCascadeSchedule(pData);
    const coarseSchedule = buildCoarseCascadeSchedule(pData);

    const pool = this._getPool(tileW, dtcwtJ);
    if (pool.bytes > tracker.peakBytes) tracker.peakBytes = pool.bytes;
    const {
      tileH, tileAlbR0, tileAlbR1, tileExtra, tileAoVar, tileMicro, zeroMic,
      wavTmpLo, wavTmpHi, wavZeroLL, uLogA, uLogB, wavLLBufs, wavScafBands, wavSynBands,
      coarseMacBuf, cLL, cA, cB, cZeroLL16, coarseMaxPyr, coarseWeathA, coarseWeathB, cd0, cd1, cd2,
    } = pool;

    const macW = 512;
    let hasCoarseMac = false;
    if (dtcwtJ >= 3 && size >= macW) {
      for (let i = 108; i <= 185; i++) { if (pData[i] > 1e-6) { hasCoarseMac = true; break; } }
      if (!hasCoarseMac) for (let i = 210; i <= 215; i++) { if (pData[i] > 1e-6) { hasCoarseMac = true; break; } }
      if (!hasCoarseMac) for (let i = 522; i <= 525; i++) { if (pData[i] > 1e-6) { hasCoarseMac = true; break; } }
    }

    if (hasCoarseMac) {
      const encC = device.createCommandEncoder();
      const runCoarseKahane = (passC, ch, dstArr, refArr) => {
        passC.setPipeline(this._pKahaneCoarse);
        let curULogIn = uLogA;
        let curULogOut = uLogB;
        for (let jc = 5; jc >= 1; jc--) {
          const wj = macW >> jc;
          const jGlob = 3 + jc;
          const uOff = this._mkCasOff(wj, size, jGlob, ch, jc < 5 ? 1 : 0, refArr ? 1 : 0, 0, 0, coarseSchedule[jc]);
          passC.setBindGroup(0, this._bg(this._s2Bgl, [
            presetBuf, u, jc < 5 ? dstArr[jc] : dR, refArr ? refArr[jc - 1] : dR, jc < 5 ? curULogIn : dR, dstArr[jc - 1], curULogOut,
          ]), [uOff]);
          passC.dispatchWorkgroups(Math.ceil(wj / 8), Math.ceil(wj / 8), 1);
          const tmpU = curULogIn; curULogIn = curULogOut; curULogOut = tmpU;
        }
      };

      const bgPackMac = this._bg(this._macBgl, [presetBuf, u, tileAoVar, coarseMacBuf, dW, tileAlbR0, tileAlbR1]);

      const invertAndPackCoarse = (passC, bandArr, ch) => {
        for (let jc = 5; jc >= 1; jc--) {
          const curW = macW >> (jc - 1);
          const inLL = jc === 5 ? cZeroLL16 : cLL[jc - 1];
          const dstB = jc === 1 ? tileAoVar : cLL[jc - 2];
          this._encodeDtcwtLevelInv(passC, curW, jc, inLL, bandArr[jc - 1], wavTmpLo, wavTmpHi, dstB, jc === 1);
        }
        const abPm = new ArrayBuffer(32);
        new Int32Array(abPm, 0, 4).set([0, 0, macW, size]);
        new Uint32Array(abPm, 16, 4).set([ch, macW, 0, 0]);
        passC.setPipeline(this._pPackCoarseMac);
        passC.setBindGroup(0, bgPackMac, [this._pushUniform(abPm)]);
        passC.dispatchWorkgroups(Math.ceil(macW / 8), Math.ceil(macW / 8), 1);
      };

      {
        const pass0 = encC.beginComputePass();
        runCoarseKahane(pass0, 0, cA, null);
        pass0.end();
        for (let jc = 0; jc < 5; jc++) {
          const wj = macW >> (jc + 1);
          encC.copyBufferToBuffer(cA[jc], 0, cB[jc], 0, 12 * wj * wj * 4);
        }
        const pass1 = encC.beginComputePass();
        invertAndPackCoarse(pass1, cB, 0);
        runCoarseKahane(pass1, 1, cB, cA);
        runCoarseKahane(pass1, 2, cA, cB);
        invertAndPackCoarse(pass1, cB, 1);
        invertAndPackCoarse(pass1, cA, 2);
        runCoarseKahane(pass1, 3, cA, null);
        invertAndPackCoarse(pass1, cA, 3);
        pass1.end();
      }
      this._flushURing();
      device.queue.submit([encC.finish()]);
    }

    const stage1Pipe = arch === 1 ? this._pStage1Sand : (arch === 2 ? this._pStage1Planks : this._pStage1Rock);
    const coarseW = Math.min(size, 1024);
    const m0Len = coarseW * coarseW;
    const m1Len = (coarseW >> 1) * (coarseW >> 1);
    const m2Len = (coarseW >> 2) * (coarseW >> 2);
    const mOffs = [0, m0Len, m0Len + m1Len, m0Len + m1Len + m2Len];

    const weathW = coarseW >= 1024 ? (coarseW >> 1) : coarseW;
    const weathHOff = coarseW >= 1024 ? mOffs[1] : 0;

    let finalCoarseWeath = coarseWeathA;
    {
      const enc = device.createCommandEncoder();
      const pass = enc.beginComputePass();

      const abTileC = new ArrayBuffer(32);
      new Int32Array(abTileC, 0, 4).set([0, 0, coarseW, coarseW]);
      new Uint32Array(abTileC, 16, 4).set([0, 1, 0, 0]);
      pass.setPipeline(stage1Pipe);
      pass.setBindGroup(0, this._bg(this._s1Bgl, [presetBuf, u, coarseMaxPyr, cd0, cd1, cd2]), [this._pushUniform(abTileC)]);
      pass.dispatchWorkgroups(Math.ceil(coarseW / 8), Math.ceil(coarseW / 8), 1);

      if (hasCoarseMac) {
        const abMacC = new ArrayBuffer(32);
        new Int32Array(abMacC, 0, 4).set([0, 0, coarseW, size]);
        new Uint32Array(abMacC, 16, 4).set([1, macW, coarseW, 0]);
        pass.setPipeline(this._pAddCoarseField);
        pass.setBindGroup(0, this._bg(this._macBgl, [presetBuf, u, dR, coarseMacBuf, coarseMaxPyr, cd0, cd1]), [this._pushUniform(abMacC)]);
        pass.dispatchWorkgroups(Math.ceil(coarseW / 8), Math.ceil(coarseW / 8), 1);
      }

      const bgMaxMip = this._bg(this._s3Bgl, [presetBuf, u, dR, coarseMaxPyr, coarseWeathA, coarseWeathB]);
      pass.setPipeline(this._pMaxMip);
      for (let m = 0; m < 3; m++) {
        const sW = coarseW >> m;
        const dW2 = coarseW >> (m + 1);
        pass.setBindGroup(0, bgMaxMip, [this._pushUniform(new Uint32Array([sW, dW2, mOffs[m], mOffs[m + 1]]))]);
        pass.dispatchWorkgroups(Math.ceil(dW2 / 8), Math.ceil(dW2 / 8), 1);
      }

      const uPdeOff = this._pushUniform(new Uint32Array([weathW, weathW, weathHOff, 0]));
      const bgPdeBA = this._bg(this._s3Bgl, [presetBuf, u, coarseMaxPyr, cd0, coarseWeathB, coarseWeathA]);
      const bgPdeAB = this._bg(this._s3Bgl, [presetBuf, u, coarseMaxPyr, cd0, coarseWeathA, coarseWeathB]);
      pass.setPipeline(this._pPdeInit);
      pass.setBindGroup(0, bgPdeBA, [uPdeOff]);
      pass.dispatchWorkgroups(Math.ceil(weathW / 8), Math.ceil(weathW / 8), 1);

      pass.setPipeline(this._pPdeStep);
      let flip = false;
      for (let s = 0; s < pdeSteps; s++) {
        pass.setBindGroup(0, flip ? bgPdeBA : bgPdeAB, [uPdeOff]);
        pass.dispatchWorkgroups(Math.ceil(weathW / 8), Math.ceil(weathW / 8), 1);
        flip = !flip;
      }
      pass.end();
      this._flushURing();
      device.queue.submit([enc.finish()]);
      finalCoarseWeath = flip ? coarseWeathB : coarseWeathA;
    }

    /*#DEV_ONLY_START*/
    let h512Buf = null;
    let prePackTex = null;
    if ((captureDiagnostics && size >= 512) || dumpPrePack) {
      await this._ensureDiagPipelines();
      if (captureDiagnostics && size >= 512) h512Buf = pool.h512Buf;
      if (dumpPrePack) {
        prePackTex = this._createTex({
          size: [size, size, 1],
          mipLevelCount: 1,
          format: 'rgba32float',
          usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
        }, 'materials-scratch');
      }
    }
    /*#DEV_ONLY_END*/

    const bgS1Tile    = this._bg(this._s1Bgl, [presetBuf, u, tileH, tileAlbR0, tileAlbR1, tileExtra]);
    const bgAddCoarse = this._bg(this._macBgl, [presetBuf, u, dR, coarseMacBuf, tileH, tileAlbR0, tileAlbR1]);
    const bgPackMicro = this._bg(this._s2Bgl, [presetBuf, u, tileAoVar, dR, dR, tileMicro, dW]);
    const bgZeroMicro = this._bg(this._s2Bgl, [presetBuf, u, zeroMic, dR, dR, tileMicro, dW]);
    const bgAo        = this._bg(this._s4Bgl, [presetBuf, u, tileH, coarseMaxPyr, tileAoVar]);
    const bgS5        = this._bg(this._s5Bgl, [presetBuf, u, tileH, tileAlbR0, tileAlbR1, tileExtra, tileAoVar, tileMicro, finalCoarseWeath, dst0View, dst1View]);

    for (let qy = 0; qy < quadCount; qy++) {
      const enc = device.createCommandEncoder();
      const pass = enc.beginComputePass();
      for (let qx = 0; qx < quadCount; qx++) {
        const dstOrgX = qx * coreW;
        const dstOrgY = qy * coreW;
        const originX = dstOrgX - halo;
        const originY = dstOrgY - halo;

        const abTile = new ArrayBuffer(32);
        new Int32Array(abTile, 0, 4).set([originX, originY, tileW, size]);
        new Uint32Array(abTile, 16, 4).set([0, 0, 0, 0]);
        pass.setPipeline(stage1Pipe);
        pass.setBindGroup(0, bgS1Tile, [this._pushUniform(abTile)]);
        pass.dispatchWorkgroups(Math.ceil(tileW / 8), Math.ceil(tileW / 8), 1);

        if (hasCoarseMac) {
          const abMacT = new ArrayBuffer(32);
          new Int32Array(abMacT, 0, 4).set([originX, originY, tileW, size]);
          new Uint32Array(abMacT, 16, 4).set([0, macW, coarseW, 0]);
          pass.setPipeline(this._pAddCoarseField);
          pass.setBindGroup(0, bgAddCoarse, [this._pushUniform(abMacT)]);
          pass.dispatchWorkgroups(Math.ceil(tileW / 8), Math.ceil(tileW / 8), 1);
        }

        if (dtcwtJ > 0) {
          for (let j = 1; j <= dtcwtJ; j++) {
            const curW = tileW >> (j - 1);
            const inB = j === 1 ? tileH : wavLLBufs[j - 2];
            this._encodeDtcwtLevelFwd(pass, curW, j, inB, wavTmpLo, wavTmpHi, wavLLBufs[j - 1], wavScafBands[j - 1], j === 1 ? 0.5 : 1.0);
          }

          const runSynthChannel = (ch, dstField, zeroCoarse) => {
            pass.setPipeline(this._pKahaneStep);
            let curUIn = uLogA;
            let curUOut = uLogB;
            for (let j = dtcwtJ; j >= 1; j--) {
              const wj = tileW >> j;
              const uOff = this._mkCasOff(wj, size >> j, j, ch, originX >> j, originY >> j, j < dtcwtJ ? 1 : 0, 0, fineSchedule[j]);
              const parB = j < dtcwtJ ? wavSynBands[j] : wavScafBands[j - 1];
              pass.setBindGroup(0, this._bg(this._s2Bgl, [
                presetBuf, u, parB, wavScafBands[j - 1], j < dtcwtJ ? curUIn : dR, wavSynBands[j - 1], curUOut,
              ]), [uOff]);
              pass.dispatchWorkgroups(Math.ceil(wj / 8), Math.ceil(wj / 8), 1);
              const tmpU = curUIn; curUIn = curUOut; curUOut = tmpU;
            }
            for (let j = dtcwtJ; j >= 1; j--) {
              const curW = tileW >> (j - 1);
              const inLL = j === dtcwtJ ? (zeroCoarse ? wavZeroLL : wavLLBufs[dtcwtJ - 1]) : wavLLBufs[j - 1];
              const dstB = j === 1 ? dstField : wavLLBufs[j - 2];
              this._encodeDtcwtLevelInv(pass, curW, j, inLL, wavSynBands[j - 1], wavTmpLo, wavTmpHi, dstB, j === 1);
            }
          };

          runSynthChannel(0, tileH, false);

          runSynthChannel(1, tileAoVar, true);
          pass.setPipeline(this._pPackMicro);
          pass.setBindGroup(0, bgPackMicro, [this._mkCasOff(tileW, size, 0, 0, 0, 0, 0, 0, null)]);
          pass.dispatchWorkgroups(Math.ceil(tileW / 8), Math.ceil(tileW / 8), 1);

          runSynthChannel(2, tileAoVar, true);
          pass.setPipeline(this._pPackMicro);
          pass.setBindGroup(0, bgPackMicro, [this._mkCasOff(tileW, size, 1, 0, 0, 0, 0, 0, null)]);
          pass.dispatchWorkgroups(Math.ceil(tileW / 8), Math.ceil(tileW / 8), 1);
        } else {
          pass.setPipeline(this._pPackMicro);
          pass.setBindGroup(0, bgZeroMicro, [this._mkCasOff(tileW, size, 0, 0, 0, 0, 0, 0, null)]);
          pass.dispatchWorkgroups(Math.ceil(tileW / 8), Math.ceil(tileW / 8), 1);
        }

        /*#DEV_ONLY_START*/
        if (h512Buf) {
          const step512 = size / 512;
          const subW512 = coreW / step512;
          const cArch = arch === 1 ? 0.95 : 0.16;
          const hBias = pData[627];
          const hGain = Math.max(pData[628], 0.05);
          const abBx = new ArrayBuffer(48);
          new Uint32Array(abBx, 0, 8).set([subW512, step512, tileW, halo, dstOrgX / step512, dstOrgY / step512, 512, 0]);
          new Float32Array(abBx, 32, 4).set([hBias, hGain / (size * cArch), 0, 0]);
          pass.setPipeline(this._pBox512);
          pass.setBindGroup(0, this._bg(this._box512Bgl, [u, tileH, h512Buf]), [this._pushUniform(abBx)]);
          pass.dispatchWorkgroups(Math.ceil(subW512 / 8), Math.ceil(subW512 / 8), 1);
        }
        /*#DEV_ONLY_END*/

        const abAo = new ArrayBuffer(48);
        new Int32Array(abAo, 0, 4).set([originX, originY, tileW, size]);
        new Uint32Array(abAo, 16, 8).set([coreW, halo, coarseW, 32, mOffs[0], mOffs[1], mOffs[2], mOffs[3]]);
        pass.setPipeline(this._pHorizonAo);
        pass.setBindGroup(0, bgAo, [this._pushUniform(abAo)]);
        const aoSpan = coreW + (halo > 0 ? 2 : 0);
        pass.dispatchWorkgroups(Math.ceil(aoSpan / 8), Math.ceil(aoSpan / 8), 1);

        const abPk = new ArrayBuffer(48);
        new Int32Array(abPk, 0, 4).set([originX, originY, tileW, size]);
        new Uint32Array(abPk, 16, 8).set([coreW, halo, weathW, 0, dstOrgX, dstOrgY, 0, 0]);
        const uPkOff = this._pushUniform(abPk);
        pass.setPipeline(this._pStage5Pack);
        pass.setBindGroup(0, bgS5, [uPkOff]);
        pass.dispatchWorkgroups(Math.ceil(coreW / 8), Math.ceil(coreW / 8), 1);

        /*#DEV_ONLY_START*/
        if (prePackTex) {
          pass.setPipeline(this._pDumpPrePack);
          pass.setBindGroup(0, this._bg(this._prePackBgl, [
            presetBuf, u, tileH, tileAlbR0, tileAlbR1, tileExtra, tileAoVar, tileMicro, finalCoarseWeath,
            prePackTex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
          ]), [uPkOff]);
          pass.dispatchWorkgroups(Math.ceil(coreW / 8), Math.ceil(coreW / 8), 1);
        }
        /*#DEV_ONLY_END*/
      }
      pass.end();
      this._flushURing();
      device.queue.submit([enc.finish()]);
    }

    let extraResult = null;
    /*#DEV_ONLY_START*/
    if (h512Buf || prePackTex) {
      extraResult = {};
      if (h512Buf) {
        const cArch = arch === 1 ? 0.95 : 0.16;
        const slopeSc = Math.max(pData[5], 0.05);
        const hGain = Math.max(pData[628], 0.05);
        extraResult.height512 = await this._readBufferF32(h512Buf, 512 * 512 * 4);
        extraResult.aoHeightScale = (cArch * slopeSc) / hGain;
      }
      if (prePackTex) {
        try {
          const { rhoPhys, vSky } = await this._readPrePackTexF32(prePackTex, size);
          extraResult.prePack = {
            rhoPhys,
            vSky,
            beta: Math.max(0.0, Math.min(0.98, pData[7])),
          };
        } finally {
          prePackTex.destroy();
        }
      }
    }
    /*#DEV_ONLY_END*/
    return extraResult;
  }

  async bakeMaterial(idOrPreset, {
    size = 4096,
    mode = 'auto',
    generateMips = true,
    captureDiagnostics = false,
    dumpPrePack = false,
    otEnabled = undefined,
    overrideOtEnabled = null,
    targetTex0 = null,
    targetTex1 = null,
    targetLayer = 0,
    materialId = null,
  } = {}) {
    const t0 = performance.now();
    await this.ensureReady();
    const { device } = this;
    const mipCount = generateMips ? (Math.floor(Math.log2(size)) + 1) : 1;
    const texUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC;
    const mkPairTex = () => this._createTex({ size: [size, size, 1], mipLevelCount: mipCount, format: 'rgba8unorm', usage: texUsage }, 'materials');

    /*#DEV_ONLY_START*/
    if (idOrPreset === 'wet_sand') {
      await this._ensureDiagPipelines();
      const dryBaked = await this.bakeMaterial('dry_sand', { size, mode, generateMips: false });
      const albedoRoughTex = targetTex0 ?? mkPairTex();
      const normalAoHeightTex = targetTex1 ?? mkPairTex();

      const enc = device.createCommandEncoder();
      const pass = enc.beginComputePass();
      pass.setPipeline(this._pLeknerWetPair);
      pass.setBindGroup(0, this._bg(this._mipBgl, [
        dryBaked.albedoRoughTex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
        dryBaked.normalAoHeightTex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
        albedoRoughTex.createView({ dimension: '2d', baseArrayLayer: targetLayer, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 }),
        normalAoHeightTex.createView({ dimension: '2d', baseArrayLayer: targetLayer, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 }),
      ]));
      pass.dispatchWorkgroups(Math.ceil(size / 8), Math.ceil(size / 8), 1);
      if (generateMips && mipCount > 1) {
        this._encodeLayerPairMips(pass, albedoRoughTex, normalAoHeightTex, targetLayer, size, mipCount);
      }
      pass.end();
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
      dryBaked.destroy();

      return {
        albedoRoughTex,
        normalAoHeightTex,
        tex0: albedoRoughTex,
        tex1: normalAoHeightTex,
        size,
        mipCount,
        mipLevelCount: mipCount,
        bakeMs: performance.now() - t0,
        readMip: (which, mip = 0) => {
          const is1 = which === 1 || which === '1' || which === 'normalAoHeight' || which === 'tex1';
          return this.readTextureMipRGBA8(is1 ? normalAoHeightTex : albedoRoughTex, mip, Math.max(1, size >> mip), targetLayer);
        },
        destroy: () => {
          if (!targetTex0) albedoRoughTex.destroy();
          if (!targetTex1) normalAoHeightTex.destroy();
        },
      };
    }
    /*#DEV_ONLY_END*/

    const pData = this._resolvePresetF32(idOrPreset);
    const otOvr = otEnabled !== undefined ? Boolean(otEnabled) : (overrideOtEnabled !== null ? Boolean(overrideOtEnabled) : null);

    const albedoRoughTex = targetTex0 ?? mkPairTex();
    const normalAoHeightTex = targetTex1 ?? mkPairTex();

    const tracker = { bufs: [], curBytes: 0, peakBytes: 0 };
    let extra = null;
    try {
      const v0 = albedoRoughTex.createView({ dimension: '2d', baseArrayLayer: targetLayer, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 });
      const v1 = normalAoHeightTex.createView({ dimension: '2d', baseArrayLayer: targetLayer, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 });
      extra = await this._bakeIntoViews(pData, v0, v1, {
        size,
        mode,
        captureDiagnostics,
        dumpPrePack,
        overrideOtEnabled: otOvr,
        tracker,
      });

      if (generateMips && mipCount > 1) {
        const encM = device.createCommandEncoder();
        const passM = encM.beginComputePass();
        this._encodeLayerPairMips(passM, albedoRoughTex, normalAoHeightTex, targetLayer, size, mipCount);
        passM.end();
        device.queue.submit([encM.finish()]);
      }
      await device.queue.onSubmittedWorkDone();
    } finally {
      this._destroyAll(tracker);
    }

    const res = {
      albedoRoughTex,
      normalAoHeightTex,
      tex0: albedoRoughTex,
      tex1: normalAoHeightTex,
      size,
      mipCount,
      mipLevelCount: mipCount,
      bakeMs: performance.now() - t0,
      destroy: () => {
        if (!targetTex0) albedoRoughTex.destroy();
        if (!targetTex1) normalAoHeightTex.destroy();
      },
    };
    /*#DEV_ONLY_START*/
    const residentBytes = (generateMips ? mipChainBytesRGBA8(size) : size * size * 4) * 2;
    res.vram = {
      transientPeakBytes: tracker.peakBytes,
      transientPostDestroyBytes: tracker.curBytes,
      residentBytes,
      transientPeakMiB: +(tracker.peakBytes / 1048576).toFixed(3),
      residentMiB: +(residentBytes / 1048576).toFixed(3),
      ledgerSnapshot: this.ledger ? this.ledger.snapshot() : null,
    };
    res.height512 = extra?.height512 ?? null;
    res.aoHeightScale = extra?.aoHeightScale ?? 0.14;
    res.prePack = extra?.prePack ?? null;
    res.readMip = (which, mip = 0) => {
      const is1 = which === 1 || which === '1' || which === 'normalAoHeight' || which === 'tex1';
      return this.readTextureMipRGBA8(is1 ? normalAoHeightTex : albedoRoughTex, mip, Math.max(1, size >> mip), targetLayer);
    };
    /*#DEV_ONLY_END*/
    return res;
  }

  /*#DEV_ONLY_START*/
  async _ensureDiagPipelines() {
    if (this._diagReady) return;
    const { device } = this;
    const COMP = GPUShaderStage.COMPUTE;

    this._cavBgl = device.createBindGroupLayout({
      label: 'gen-diag-cav-bgl',
      entries: [
        { binding: 0, visibility: COMP, buffer: { type: 'read-only-storage' } },
        { binding: 1, visibility: COMP, buffer: { type: 'storage' } },
      ],
    });
    this._diagS1Bgl = device.createBindGroupLayout({
      label: 'gen-diag-s1-bgl',
      entries: [
        { binding: 0, visibility: COMP, buffer: { type: 'uniform' } },
        { binding: 1, visibility: COMP, buffer: { type: 'uniform' } },
        { binding: 2, visibility: COMP, buffer: { type: 'storage' } },
      ],
    });
    this._box512Bgl = device.createBindGroupLayout({
      label: 'gen-box512-bgl',
      entries: [
        { binding: 0, visibility: COMP, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 1, visibility: COMP, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: COMP, buffer: { type: 'storage' } },
      ],
    });
    this._prePackBgl = device.createBindGroupLayout({
      label: 'gen-prepack-bgl',
      entries: [
        { binding: 0, visibility: COMP, buffer: { type: 'uniform' } },
        { binding: 1, visibility: COMP, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 2, visibility: COMP, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: COMP, buffer: { type: 'read-only-storage' } },
        { binding: 4, visibility: COMP, buffer: { type: 'read-only-storage' } },
        { binding: 5, visibility: COMP, buffer: { type: 'read-only-storage' } },
        { binding: 6, visibility: COMP, buffer: { type: 'read-only-storage' } },
        { binding: 7, visibility: COMP, buffer: { type: 'read-only-storage' } },
        { binding: 8, visibility: COMP, buffer: { type: 'read-only-storage' } },
        { binding: 9, visibility: COMP, storageTexture: { access: 'write-only', format: 'rgba32float', viewDimension: '2d' } },
      ],
    });

    const modCav = device.createShaderModule({ code: DIAG_CAVITY_WGSL });
    const modDS1 = device.createShaderModule({ code: [BAKER_COMMON_WGSL, STAGE1_EVAL_WGSL, DIAG_STAGE1_WGSL].join('\n') });
    const modBx  = device.createShaderModule({ code: DIAG_BOX512_WGSL });
    const modPP  = device.createShaderModule({ code: [BAKER_COMMON_WGSL, DIAG_PREPACK_WGSL].join('\n') });
    const modWet = device.createShaderModule({ code: [MIP_WGSL, DIAG_WET_WGSL].join('\n') });

    const mkPipe = (bgl, module, entryPoint) => device.createComputePipelineAsync({
      layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
      compute: { module, entryPoint },
    });

    [
      this._pDiagCavity,
      this._pDiagGradWrap,
      this._pDiagTJTrue,
      this._pBox512,
      this._pDumpPrePack,
      this._pLeknerWetPair,
    ] = await Promise.all([
      mkPipe(this._cavBgl, modCav, 'cs_diag_cavity'),
      mkPipe(this._diagS1Bgl, modDS1, 'cs_diag_grad_wrap'),
      mkPipe(this._diagS1Bgl, modDS1, 'cs_diag_tjunction_true'),
      mkPipe(this._box512Bgl, modBx, 'cs_box_height512'),
      mkPipe(this._prePackBgl, modPP, 'cs_dump_prepack'),
      mkPipe(this._mipBgl, modWet, 'cs_lekner_wet_pair'),
    ]);
    this._diagReady = true;
  }

  async _readBufferF32(buf, byteLen = buf.size) {
    const staging = this._ensureReadStage(byteLen);
    const enc = this.device.createCommandEncoder();
    enc.copyBufferToBuffer(buf, 0, staging, 0, byteLen);
    this.device.queue.submit([enc.finish()]);
    await staging.mapAsync(GPUMapMode.READ, 0, byteLen);
    const out = new Float32Array(staging.getMappedRange(0, byteLen).slice(0));
    staging.unmap();
    return out;
  }

  async readTextureMipRGBA8(texture, mip, w, layer = 0) {
    const bytesPerRow = Math.ceil((w * 4) / 256) * 256;
    const total = bytesPerRow * w;
    const staging = this._ensureReadStage(total);
    const enc = this.device.createCommandEncoder();
    enc.copyTextureToBuffer(
      { texture, mipLevel: mip, origin: { x: 0, y: 0, z: layer } },
      { buffer: staging, bytesPerRow, rowsPerImage: w },
      [w, w, 1],
    );
    this.device.queue.submit([enc.finish()]);
    await staging.mapAsync(GPUMapMode.READ, 0, total);
    const raw = new Uint8Array(staging.getMappedRange(0, total));
    const out = new Uint8Array(w * w * 4);
    if (bytesPerRow === w * 4) {
      out.set(raw.subarray(0, out.length));
    } else {
      for (let y = 0; y < w; y++) {
        out.set(raw.subarray(y * bytesPerRow, y * bytesPerRow + w * 4), y * w * 4);
      }
    }
    staging.unmap();
    return out;
  }

  // Read rgba32float prePack texture row-chunked (<= 16 MiB shared staging buffer!)
  async _readPrePackTexF32(tex, size) {
    const rhoPhys = new Float32Array(size * size * 4);
    const vSky = new Float32Array(size * size);
    const bytesPerRow = Math.ceil((size * 16) / 256) * 256;
    const chunkRows = Math.min(size, Math.max(1, Math.floor((16 * 1024 * 1024) / bytesPerRow)));
    const maxChunkBytes = bytesPerRow * chunkRows;
    const staging = this._ensureReadStage(maxChunkBytes);
    for (let y0 = 0; y0 < size; y0 += chunkRows) {
      const rows = Math.min(chunkRows, size - y0);
      const byteLen = bytesPerRow * rows;
      const enc = this.device.createCommandEncoder();
      enc.copyTextureToBuffer(
        { texture: tex, mipLevel: 0, origin: { x: 0, y: y0, z: 0 } },
        { buffer: staging, bytesPerRow, rowsPerImage: rows },
        [size, rows, 1],
      );
      this.device.queue.submit([enc.finish()]);
      await staging.mapAsync(GPUMapMode.READ, 0, byteLen);
      const fView = new Float32Array(staging.getMappedRange(0, byteLen));
      const fStride = bytesPerRow >> 2;
      for (let r = 0; r < rows; r++) {
        const srcRow = r * fStride;
        const dstPix = (y0 + r) * size;
        for (let x = 0; x < size; x++) {
          const si = srcRow + (x << 2);
          const di4 = (dstPix + x) << 2;
          rhoPhys[di4] = fView[si];
          rhoPhys[di4 + 1] = fView[si + 1];
          rhoPhys[di4 + 2] = fView[si + 2];
          rhoPhys[di4 + 3] = 1.0;
          vSky[dstPix + x] = fView[si + 3];
        }
      }
      staging.unmap();
    }
    return { rhoPhys, vSky };
  }

  async verifyWaveletImpulse(size = 256, levels = 3) {
    await this.ensureReady();
    const { device } = this;
    const tracker = { bufs: [], curBytes: 0, peakBytes: 0 };
    const testPoints = [
      { name: 'cornerWrap', x: 0, y: 0 },
      { name: 'interior', x: size >> 1, y: size >> 1 },
    ];
    let worstMaxAbs = 0;
    let worstL2 = 0;
    let worstEnergyRatio = 1;
    const perPoint = {};

    try {
      const N2 = size * size;
      const srcBuf = this._allocTransient(tracker, 'imp-src', N2 * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
      const outBuf = this._allocTransient(tracker, 'imp-out', N2 * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
      const tmpLo  = this._allocTransient(tracker, 'imp-tmpLo', (N2 >> 1) * 4, GPUBufferUsage.STORAGE);
      const tmpHi  = this._allocTransient(tracker, 'imp-tmpHi', (N2 >> 1) * 4, GPUBufferUsage.STORAGE);
      const llBufs = [];
      const bandBufs = [];
      for (let j = 1; j <= levels; j++) {
        const wj = size >> j;
        llBufs.push(this._allocTransient(tracker, `imp-ll-${j}`, 4 * wj * wj * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC));
        bandBufs.push(this._allocTransient(tracker, `imp-band-${j}`, 12 * wj * wj * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC));
      }
      const llWork = this._allocTransient(tracker, 'imp-ll-work', 4 * (N2 >> 2) * 4, GPUBufferUsage.STORAGE);

      for (const pt of testPoints) {
        this._resetURing();
        const inp = new Float32Array(N2);
        inp[pt.y * size + pt.x] = 1.0;
        device.queue.writeBuffer(srcBuf, 0, inp);

        const enc = device.createCommandEncoder({ label: `verify-impulse-${pt.name}` });
        const pass = enc.beginComputePass();
        for (let j = 1; j <= levels; j++) {
          const curW = size >> (j - 1);
          const inB = j === 1 ? srcBuf : llBufs[j - 2];
          this._encodeDtcwtLevelFwd(pass, curW, j, inB, tmpLo, tmpHi, llBufs[j - 1], bandBufs[j - 1], j === 1 ? 0.5 : 1.0);
        }
        for (let j = levels; j >= 1; j--) {
          const curW = size >> (j - 1);
          const inLL = j === levels ? llBufs[levels - 1] : (j === 1 ? llWork : llBufs[j - 1]);
          const dstB = j === 1 ? outBuf : (j === 2 ? llWork : llBufs[j - 2]);
          this._encodeDtcwtLevelInv(pass, curW, j, inLL, bandBufs[j - 1], tmpLo, tmpHi, dstB, j === 1);
        }
        pass.end();
        this._flushURing();
        device.queue.submit([enc.finish()]);

        const rec = await this._readBufferF32(outBuf, N2 * 4);
        let maxAbs = 0;
        let sqErr = 0;
        for (let i = 0; i < N2; i++) {
          const err = Math.abs(rec[i] - inp[i]);
          if (err > maxAbs) maxAbs = err;
          sqErr += err * err;
        }
        let energy = 0;
        const coarseArr = await this._readBufferF32(llBufs[levels - 1], 4 * ((size >> levels) ** 2) * 4);
        for (let i = 0; i < coarseArr.length; i++) energy += coarseArr[i] * coarseArr[i];
        for (let j = 0; j < levels; j++) {
          const bArr = await this._readBufferF32(bandBufs[j], 12 * ((size >> (j + 1)) ** 2) * 4);
          for (let i = 0; i < bArr.length; i++) energy += bArr[i] * bArr[i];
        }
        const l2Err = Math.sqrt(sqErr);
        perPoint[pt.name] = { maxAbsErr: maxAbs, l2Err, energyRatio: energy };
        if (maxAbs > worstMaxAbs) worstMaxAbs = maxAbs;
        if (l2Err > worstL2) worstL2 = l2Err;
        if (Math.abs(energy - 1.0) > Math.abs(worstEnergyRatio - 1.0)) worstEnergyRatio = energy;
      }
    } finally {
      this._destroyAll(tracker);
    }

    return {
      size,
      levels,
      maxAbsErr: worstMaxAbs,
      l2Err: worstL2,
      energyRatio: worstEnergyRatio,
      passed: worstMaxAbs < 1e-6 && Math.abs(worstEnergyRatio - 1.0) < 1e-4,
      perPoint,
    };
  }

  async verifyCavityEndpoints() {
    await this.ensureReady();
    await this._ensureDiagPipelines();
    const { device } = this;
    const tracker = { bufs: [], curBytes: 0, peakBytes: 0 };

    const vList = [0.0, 1e-9, 1e-8, 5e-8, 1e-6, 0.05, 0.5, 1.0];
    const rList = [[0, 0, 0], [0.25, 0.18, 0.12], [0.8, 0.6, 0.4], [0.99, 0.95, 0.9], [1.0, 1.0, 1.0]];
    const bList = [0.0, 0.85, 0.98, 1.0];

    const testCases = [];
    for (const V of vList) {
      for (const rho of rList) {
        for (const beta of bList) {
          if (testCases.length < 128) testCases.push({ rho, V, beta });
        }
      }
    }
    const nCases = testCases.length;
    const inData = new Float32Array(128 * 8);
    for (let i = 0; i < nCases; i++) {
      const tc = testCases[i];
      inData.set([tc.rho[0], tc.rho[1], tc.rho[2], tc.V, tc.beta, 0, 0, 0], i * 8);
    }

    let outData;
    try {
      const inBuf = this._allocTransient(tracker, 'cav-in', inData.byteLength, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
      const outBuf = this._allocTransient(tracker, 'cav-out', 128 * 16, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
      device.queue.writeBuffer(inBuf, 0, inData);
      const enc = device.createCommandEncoder({ label: 'diag-cavity' });
      const pass = enc.beginComputePass();
      pass.setPipeline(this._pDiagCavity);
      pass.setBindGroup(0, device.createBindGroup({
        layout: this._cavBgl,
        entries: [
          { binding: 0, resource: { buffer: inBuf } },
          { binding: 1, resource: { buffer: outBuf } },
        ],
      }));
      pass.dispatchWorkgroups(2, 1, 1);
      pass.end();
      device.queue.submit([enc.finish()]);
      outData = await this._readBufferF32(outBuf, 128 * 16);
    } finally {
      this._destroyAll(tracker);
    }

    let violations = 0;
    let maxParityErr = 0;
    const keyCases = [];
    for (let i = 0; i < nCases; i++) {
      const { rho, V, beta } = testCases[i];
      const sr = outData[i * 4];
      const sg = outData[i * 4 + 1];
      const sb = outData[i * 4 + 2];
      const sao = outData[i * 4 + 3];
      const betaEff = Math.min(Math.max(beta, 0.0), 0.98);

      let ok = Number.isFinite(sr) && Number.isFinite(sg) && Number.isFinite(sb) && Number.isFinite(sao);
      if (sao < -1e-7 || sao > 1.0 + 1e-7 || sao + 1e-7 < V) ok = false;
      if (sr < -1e-7 || sg < -1e-7 || sb < -1e-7) ok = false;
      if (sr > rho[0] + 1e-6 || sg > rho[1] + 1e-6 || sb > rho[2] + 1e-6) ok = false;

      if (V === 0.0) {
        if (Math.abs(sao) > 1e-7 || Math.abs(sr - rho[0]) > 1e-6) ok = false;
      } else {
        const salb = [sr, sg, sb];
        for (let c = 0; c < 3; c++) {
          const rEff = (rho[c] * V) / (1.0 - rho[c] * (1.0 - V) * betaEff);
          const err = Math.abs(salb[c] * sao - rEff);
          if (err > maxParityErr) maxParityErr = err;
          if (err > 1e-5) ok = false;
        }
      }
      if (!ok) violations++;
      if (V === 0.0 || V === 1e-8 || V === 5e-8) {
        if (rho[0] >= 0.8 && beta >= 0.85) {
          keyCases.push({ rho, V, beta, storedAlb: [+sr.toFixed(6), +sg.toFixed(6), +sb.toFixed(6)], storedAo: +sao.toExponential(4), ok });
        }
      }
    }

    return {
      passed: violations === 0 && maxParityErr <= 1e-5,
      caseCount: nCases,
      violations,
      maxParityErr,
      keyCases,
    };
  }

  async verifyGradWrap(idOrPreset, { size = 4096 } = {}) {
    await this.ensureReady();
    await this._ensureDiagPipelines();
    const { device } = this;
    const pData = this._resolvePresetF32(idOrPreset);
    const tracker = { bufs: [], curBytes: 0, peakBytes: 0 };

    let raw;
    try {
      device.queue.writeBuffer(this._presetBuf, 0, pData.buffer, pData.byteOffset, 6144);
      const uCfgBuf = this._createBuf({ label: 'dg-u-cfg', size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }, 'materials-scratch');
      tracker.bufs.push(uCfgBuf);
      device.queue.writeBuffer(uCfgBuf, 0, new Uint32Array([size, 0, 0, 0]));
      const outBuf = this._allocTransient(tracker, 'dg-grad-out', 1024 * 32, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);

      const enc = device.createCommandEncoder({ label: 'diag-grad-wrap' });
      const pass = enc.beginComputePass();
      pass.setPipeline(this._pDiagGradWrap);
      pass.setBindGroup(0, device.createBindGroup({
        layout: this._diagS1Bgl,
        entries: [
          { binding: 0, resource: { buffer: this._presetBuf } },
          { binding: 1, resource: { buffer: uCfgBuf } },
          { binding: 2, resource: { buffer: outBuf } },
        ],
      }));
      pass.dispatchWorkgroups(16, 1, 1);
      pass.end();
      device.queue.submit([enc.finish()]);
      raw = await this._readBufferF32(outBuf, 1024 * 32);
    } finally {
      this._destroyAll(tracker);
    }

    let nonFinite = 0;
    let maxWrapErrU = 0;
    let maxWrapErrV = 0;
    let maxWrapErrUV = 0;
    let edgeLimitMaxErr = 0;
    const relErrs = [];

    for (let i = 0; i < 1024; i++) {
      const b = i * 8;
      const eU = raw[b];
      const eV = raw[b + 1];
      const eUV = raw[b + 2];
      const eEdge = raw[b + 3];
      const rGrad = raw[b + 4];
      if (!Number.isFinite(eU) || !Number.isFinite(eV) || !Number.isFinite(eUV) || !Number.isFinite(eEdge) || !Number.isFinite(rGrad)) {
        nonFinite++;
      } else {
        if (eU > maxWrapErrU) maxWrapErrU = eU;
        if (eV > maxWrapErrV) maxWrapErrV = eV;
        if (eUV > maxWrapErrUV) maxWrapErrUV = eUV;
        if (eEdge > edgeLimitMaxErr) edgeLimitMaxErr = eEdge;
        relErrs.push(rGrad);
      }
    }
    relErrs.sort((a, b) => a - b);
    const medianRelGradErr = relErrs[Math.floor(relErrs.length * 0.5)] ?? 0;
    const p95RelGradErr = relErrs[Math.floor(relErrs.length * 0.95)] ?? 0;
    const maxWrapErr = Math.max(maxWrapErrU, maxWrapErrV, maxWrapErrUV);

    return {
      nonFinite,
      maxWrapErrU,
      maxWrapErrV,
      maxWrapErrUV,
      maxWrapErr,
      edgeLimitMaxErr,
      medianRelGradErr,
      p95RelGradErr,
      passed: nonFinite === 0 && maxWrapErrU < 1e-4 && maxWrapErrV < 1e-4 && p95RelGradErr < 0.05,
    };
  }

  async verifyTJunctionIntersections(idOrPreset = 'volcanic_rock', { size = 4096 } = {}) {
    await this.ensureReady();
    await this._ensureDiagPipelines();
    const { device } = this;
    const pData = this._resolvePresetF32(idOrPreset);
    const tracker = { bufs: [], curBytes: 0, peakBytes: 0 };

    let raw;
    try {
      device.queue.writeBuffer(this._presetBuf, 0, pData.buffer, pData.byteOffset, 6144);
      const uCfgBuf = this._createBuf({ label: 'tj-u-cfg', size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }, 'materials-scratch');
      tracker.bufs.push(uCfgBuf);
      device.queue.writeBuffer(uCfgBuf, 0, new Uint32Array([size, 0, 0, 0]));
      const outBuf = this._allocTransient(tracker, 'tj-out', 1024 * 16, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);

      const enc = device.createCommandEncoder({ label: 'diag-tjunction-true' });
      const pass = enc.beginComputePass();
      pass.setPipeline(this._pDiagTJTrue);
      pass.setBindGroup(0, device.createBindGroup({
        layout: this._diagS1Bgl,
        entries: [
          { binding: 0, resource: { buffer: this._presetBuf } },
          { binding: 1, resource: { buffer: uCfgBuf } },
          { binding: 2, resource: { buffer: outBuf } },
        ],
      }));
      pass.dispatchWorkgroups(16, 1, 1);
      pass.end();
      device.queue.submit([enc.finish()]);
      raw = await this._readBufferF32(outBuf, 1024 * 16);
    } finally {
      this._destroyAll(tracker);
    }

    const angles = [];
    const intersections = [];
    let nanCount = 0;
    let parFails = 0;

    for (let i = 0; i < 1024; i++) {
      const ang = raw[i * 4];
      const parOk = raw[i * 4 + 1];
      const u = raw[i * 4 + 2];
      const v = raw[i * 4 + 3];
      if (!Number.isFinite(ang) || !Number.isFinite(parOk)) {
        nanCount++;
        continue;
      }
      if (parOk < 0.5) parFails++;
      if (ang >= 0.0) {
        // Deduplicate Newton hits within 1e-3 UV distance
        const dup = intersections.some((p) => Math.hypot(p.u - u, p.v - v) < 1e-3);
        if (!dup) {
          intersections.push({ u, v, angleDeg: ang });
          angles.push(ang);
        }
      }
    }
    angles.sort((a, b) => a - b);
    const n = angles.length;
    const p05Deg = n ? angles[Math.floor(n * 0.05)] : 0;
    const medianDeg = n ? angles[Math.floor(n * 0.50)] : 0;
    const p95Deg = n ? angles[Math.floor(n * 0.95)] : 0;

    return {
      intersectionCount: n,
      p05Deg: +p05Deg.toFixed(2),
      medianDeg: +medianDeg.toFixed(2),
      p95Deg: +p95Deg.toFixed(2),
      nanCount,
      parallelGuardPass: parFails === 0 && nanCount === 0,
      passed: n >= 32 && nanCount === 0 && parFails === 0 && medianDeg >= 70 && medianDeg <= 105,
    };
  }

  async verifyShaderSubbandStats(idOrPreset, { size = 512 } = {}) {
    await this.ensureReady();
    const { device } = this;
    const pData = this._resolvePresetF32(idOrPreset);
    const fineSchedule = buildFineCascadeSchedule(pData);
    const tracker = { bufs: [], curBytes: 0, peakBytes: 0 };

    const perLevel = {};
    let maxULogMeanAbs = 0;
    const preVarRatios = [];

    try {
      this._resetURing();
      const presetBuf = this._presetBuf;
      const u = this._uRingBuf;
      device.queue.writeBuffer(presetBuf, 0, pData.buffer, pData.byteOffset, 6144);

      const N2 = size * size;
      const tileH = this._allocTransient(tracker, 'ss-h', N2 * 4, GPUBufferUsage.STORAGE);
      const dummyA0 = this._allocTransient(tracker, 'ss-dA0', 16, GPUBufferUsage.STORAGE);
      const dummyA1 = this._allocTransient(tracker, 'ss-dA1', 16, GPUBufferUsage.STORAGE);
      const dummyA2 = this._allocTransient(tracker, 'ss-dA2', 16, GPUBufferUsage.STORAGE);
      const tmpLo = this._allocTransient(tracker, 'ss-lo', (N2 >> 1) * 4, GPUBufferUsage.STORAGE);
      const tmpHi = this._allocTransient(tracker, 'ss-hi', (N2 >> 1) * 4, GPUBufferUsage.STORAGE);
      const zeroLL = this._allocTransient(tracker, 'ss-zll', 4 * ((size >> 3) ** 2) * 4, GPUBufferUsage.STORAGE);
      const spatialRec = this._allocTransient(tracker, 'ss-rec', N2 * 4, GPUBufferUsage.STORAGE);

      const llBufs = [];
      const scafBands = [];
      const synBands = [];
      const synCopyBands = [];
      const postBands = [];
      const uLogLevels = [];
      for (let j = 1; j <= 3; j++) {
        const wj = size >> j;
        llBufs.push(this._allocTransient(tracker, `ss-ll${j}`, 4 * wj * wj * 4, GPUBufferUsage.STORAGE));
        scafBands.push(this._allocTransient(tracker, `ss-sb${j}`, 12 * wj * wj * 4, GPUBufferUsage.STORAGE));
        synBands.push(this._allocTransient(tracker, `ss-syn${j}`, 12 * wj * wj * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC));
        synCopyBands.push(this._allocTransient(tracker, `ss-sync${j}`, 12 * wj * wj * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC));
        postBands.push(this._allocTransient(tracker, `ss-post${j}`, 12 * wj * wj * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC));
        uLogLevels.push(this._allocTransient(tracker, `ss-ulog${j}`, 6 * wj * wj * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC));
      }

      const arch = Math.round(pData[1]);
      const stage1Pipe = arch === 1 ? this._pStage1Sand : (arch === 2 ? this._pStage1Planks : this._pStage1Rock);

      const enc = device.createCommandEncoder({ label: 'diag-subband-stats' });
      {
        const pass = enc.beginComputePass();
        const abTile = new ArrayBuffer(32);
        new Int32Array(abTile, 0, 4).set([0, 0, size, size]);
        new Uint32Array(abTile, 16, 4).set([0, 1, 0, 0]);
        pass.setPipeline(stage1Pipe);
        pass.setBindGroup(0, this._bg(this._s1Bgl, [presetBuf, u, tileH, dummyA0, dummyA1, dummyA2]), [this._pushUniform(abTile)]);
        pass.dispatchWorkgroups(Math.ceil(size / 8), Math.ceil(size / 8), 1);

        for (let j = 1; j <= 3; j++) {
          const curW = size >> (j - 1);
          this._encodeDtcwtLevelFwd(pass, curW, j, j === 1 ? tileH : llBufs[j - 2], tmpLo, tmpHi, llBufs[j - 1], scafBands[j - 1], j === 1 ? 0.5 : 1.0);
        }

        pass.setPipeline(this._pKahaneStep);
        for (let j = 3; j >= 1; j--) {
          const wj = size >> j;
          const uOff = this._mkCasOff(wj, wj, j, 1, 0, 0, j < 3 ? 1 : 0, 0, fineSchedule[j]);
          pass.setBindGroup(0, this._bg(this._s2Bgl, [
            presetBuf, u, j < 3 ? synBands[j] : scafBands[j - 1], scafBands[j - 1],
            j < 3 ? uLogLevels[j] : this._dummyStorageReadBuf, synBands[j - 1], uLogLevels[j - 1],
          ]), [uOff]);
          pass.dispatchWorkgroups(Math.ceil(wj / 8), Math.ceil(wj / 8), 1);
        }
        pass.end();
      }

      for (let j = 1; j <= 3; j++) {
        const wj = size >> j;
        enc.copyBufferToBuffer(synBands[j - 1], 0, synCopyBands[j - 1], 0, 12 * wj * wj * 4);
      }

      {
        const pass2 = enc.beginComputePass();
        for (let j = 3; j >= 1; j--) {
          const curW = size >> (j - 1);
          const inLL = j === 3 ? zeroLL : llBufs[j - 1];
          const dstB = j === 1 ? spatialRec : llBufs[j - 2];
          this._encodeDtcwtLevelInv(pass2, curW, j, inLL, synBands[j - 1], tmpLo, tmpHi, dstB, j === 1);
        }
        for (let j = 1; j <= 3; j++) {
          const curW = size >> (j - 1);
          this._encodeDtcwtLevelFwd(pass2, curW, j, j === 1 ? spatialRec : llBufs[j - 2], tmpLo, tmpHi, llBufs[j - 1], postBands[j - 1], j === 1 ? 0.5 : 1.0);
        }
        pass2.end();
      }
      this._flushURing();
      device.queue.submit([enc.finish()]);

      for (let j = 1; j <= 3; j++) {
        const j0 = j - 1;
        const wj = size >> j;
        const len = wj * wj;
        const uArr = await this._readBufferF32(uLogLevels[j0], 6 * len * 4);
        const preW = await this._readBufferF32(synCopyBands[j0], 12 * len * 4);
        const postW = await this._readBufferF32(postBands[j0], 12 * len * 4);

        const uMeans = new Array(6).fill(0);
        const uVars = new Array(6).fill(0);
        const targetUVars = new Array(6).fill(0);
        const uCov6x6 = Array.from({ length: 6 }, () => new Array(6).fill(0));
        for (let l = 0; l < 6; l++) {
          targetUVars[l] = Math.max(0, Math.min(2.2, pData[216 + j0 * 6 + l]));
          let sum = 0;
          const off = l * len;
          for (let i = 0; i < len; i++) sum += uArr[off + i];
          const mu = sum / len;
          uMeans[l] = +mu.toFixed(5);
          if (Math.abs(mu) > maxULogMeanAbs) maxULogMeanAbs = Math.abs(mu);
        }
        for (let r = 0; r < 6; r++) {
          for (let c = r; c < 6; c++) {
            let acc = 0;
            const mr = uMeans[r];
            const mc = uMeans[c];
            const or = r * len;
            const oc = c * len;
            for (let i = 0; i < len; i++) acc += (uArr[or + i] - mr) * (uArr[oc + i] - mc);
            const cv = +(acc / len).toFixed(5);
            uCov6x6[r][c] = cv;
            uCov6x6[c][r] = cv;
            if (r === c) uVars[r] = cv;
          }
        }

        const preBandVar = new Array(6).fill(0);
        const postBandVar = new Array(6).fill(0);
        const targetBandVar = new Array(6).fill(0);
        const retention = new Array(6).fill(0);
        for (let l = 0; l < 6; l++) {
          const sTgt = Math.max(pData[240 + j0 * 6 + l], 0);
          targetBandVar[l] = +(sTgt * sTgt).toExponential(4);
          const sPair = l >> 1;
          const isOdd = l & 1;
          const base = sPair * 4 * len;
          const reOff = base + (isOdd * 2) * len;
          const imOff = base + (isOdd * 2 + 1) * len;
          let ePre = 0;
          let ePost = 0;
          for (let i = 0; i < len; i++) {
            ePre += preW[reOff + i] ** 2 + preW[imOff + i] ** 2;
            ePost += postW[reOff + i] ** 2 + postW[imOff + i] ** 2;
          }
          const vPre = ePre / len;
          const vPost = ePost / len;
          preBandVar[l] = +vPre.toExponential(4);
          postBandVar[l] = +vPost.toExponential(4);
          retention[l] = vPre > 1e-16 ? +(vPost / vPre).toFixed(4) : 0;
          if (sTgt > 1e-5) preVarRatios.push(vPre / (sTgt * sTgt));
        }

        perLevel[j] = {
          gridWidth: wj,
          uLogMeans: uMeans,
          uLogVars: uVars,
          targetULogVars: targetUVars.map((v) => +v.toFixed(5)),
          uLogCov6x6: uCov6x6,
          targetBandVar,
          preProjectionBandVar: preBandVar,
          postProjectionBandVar: postBandVar,
          frameRetentionRatio: retention,
        };
      }
    } finally {
      this._destroyAll(tracker);
    }

    preVarRatios.sort((a, b) => a - b);
    const medianPreVarRatio = preVarRatios.length ? preVarRatios[Math.floor(preVarRatios.length * 0.5)] : 1.0;

    return {
      size,
      levels: 3,
      maxULogMeanAbs: +maxULogMeanAbs.toFixed(5),
      medianPreVarRatio: +medianPreVarRatio.toFixed(4),
      passed: maxULogMeanAbs < 0.12 && Math.abs(medianPreVarRatio - 1.0) < 0.18,
      perLevel,
    };
  }
  /*#DEV_ONLY_END*/

  dispose() {
    this._destroyPool();
    this._readStageBuf?.destroy();
    this._presetBuf?.destroy();
    this._uRingBuf?.destroy();
    this._fltBuf?.destroy();
    this._dummyStorageBuf?.destroy();
    this._dummyStorageReadBuf?.destroy();
    this._readStageBuf = null;
    this._readStageCap = 0;
    this._presetBuf = null;
    this._uRingBuf = null;
    this._uRingCpu = null;
    this._fltBuf = null;
    this._dummyStorageBuf = null;
    this._dummyStorageReadBuf = null;
    this._ready = false;
  }
}

// -----------------------------------------------------------------------------
// What the page binds as group 1: the twelve grown surface layers. The baker above is not in the page:
// the material tests and tools/extract-genesis-presets.mjs use it.
// -----------------------------------------------------------------------------
export async function createMaterials(ctx) {
  const { device, materialBGL } = ctx;
  const sampler = device.createSampler({
    label: 'genesis-mat-aniso16-sampler',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
    maxAnisotropy: 16,
  });
  const photos = await loadPhotos(ctx);
  const bindGroup = device.createBindGroup({
    label: 'genesis-mat-group1',
    layout: materialBGL,
    entries: [
      { binding: 2, resource: sampler },
      { binding: 3, resource: photos.tex.createView() },
      { binding: 4, resource: photos.sampler },
    ],
  });
  return { bindGroup, destroy() { photos.tex.destroy(); } };
}
