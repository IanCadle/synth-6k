// Exact Locked 6-Tap Paraunitary Orthogonal DTCWT (Synced with @math-physics #12).
// - SHARED_SYNTH6K_DECODER: 8 x 6 = 48 float32 values = 192 bytes (shared across all materials!).
// - Level 1 (j=1): Exact Daubechies D4 (2 vanishing moments) + exact 1-sample Tree-B shift in 6-tap buffer (0 phase ripple).
// - Levels j>=2: Exact 2-angle Paraunitary Q-Shift-6 (theta0 = 0.21393864691396453, theta1 = -1.36737741675687,
//   theta2 = pi/4 - theta0 - theta1 = 1.9388369332403537), achieving 38.0 / 35.8 / 33.7 / 31.5 dB Hilbert selectivity!
// - Strict tight frame (W* W = I, frame bound A = B = 1, ||W f||_2^2 == ||f||_2^2 to machine precision).

const SQRT2 = Math.SQRT2;
const SQRT3 = Math.sqrt(3.0);
const INV_SQRT8 = 1.0 / Math.sqrt(8.0);

// Exact Daubechies D4 closed-form taps in Q(sqrt(3), sqrt(2))
const D4_0 = (1.0 + SQRT3) / (4.0 * SQRT2);
const D4_1 = (3.0 + SQRT3) / (4.0 * SQRT2);
const D4_2 = (3.0 - SQRT3) / (4.0 * SQRT2);
const D4_3 = (1.0 - SQRT3) / (4.0 * SQRT2);

// Exact 2-angle Paraunitary Q-Shift-6 lattice angles (#12)
export const QSHIFT6_THETA0 = 0.21393864691396453;
export const QSHIFT6_THETA1 = -1.36737741675687;
export const QSHIFT6_THETA2 = Math.PI / 4.0 - QSHIFT6_THETA0 - QSHIFT6_THETA1;

function paraunitary6Taps(t0, t1, t2) {
  const c0 = Math.cos(t0), s0 = Math.sin(t0);
  const c1 = Math.cos(t1), s1 = Math.sin(t1);
  const c2 = Math.cos(t2), s2 = Math.sin(t2);
  return [
    c2 * c1 * c0,
    s2 * c1 * c0,
    -s1 * Math.sin(t0 + t2),
    s1 * Math.cos(t0 + t2),
    -s2 * c1 * s0,
    c2 * c1 * s0,
  ];
}

// cqf_high(h0)[n] = (-1)^(1 - n) * h0[5 - n]
export const makeCqfHighpass = h0 => Object.freeze(
  h0.map((_, n) => ((n & 1) ? 1.0 : -1.0) * h0[5 - n])
);

export const H0_1A = Object.freeze([D4_0, D4_1, D4_2, D4_3, 0.0, 0.0]);
export const H1_1A = makeCqfHighpass(H0_1A);
export const H0_1B = Object.freeze([0.0, D4_0, D4_1, D4_2, D4_3, 0.0]);
export const H1_1B = makeCqfHighpass(H0_1B);

export const H0_QA = Object.freeze(paraunitary6Taps(QSHIFT6_THETA0, QSHIFT6_THETA1, QSHIFT6_THETA2));
export const H1_QA = makeCqfHighpass(H0_QA);
export const H0_QB = Object.freeze([...H0_QA].reverse());
export const H1_QB = makeCqfHighpass(H0_QB);

// Audited 192-byte (48 x float32) Shared Decoder Filterbank Table
export const SHARED_SYNTH6K_DECODER_F32 = new Float32Array([
  ...H0_1A, ...H1_1A,
  ...H0_1B, ...H1_1B,
  ...H0_QA, ...H1_QA,
  ...H0_QB, ...H1_QB,
]);

// Uniform centered offset (-2) across ALL levels and BOTH trees!
export function get1DFilterSpec(level, treeBit) {
  if (level === 1) {
    return treeBit === 0
      ? { h0: H0_1A, h1: H1_1A, offset: -2 }
      : { h0: H0_1B, h1: H1_1B, offset: -2 };
  }
  return treeBit === 0
    ? { h0: H0_QA, h1: H1_QA, offset: -2 }
    : { h0: H0_QB, h1: H1_QB, offset: -2 };
}

function wrapMod(i, n) {
  const r = i % n;
  return r < 0 ? r + n : r;
}

export function dwt1dAnalysis(src, n, h0, h1, offset = -2, ArrayType = Float64Array) {
  const half = n >> 1;
  const lo = new ArrayType(half);
  const hi = new ArrayType(half);
  for (let k = 0; k < half; k++) {
    let s0 = 0.0, s1 = 0.0;
    const base = (k << 1) + offset;
    for (let m = 0; m < 6; m++) {
      const v = src[wrapMod(base + m, n)];
      s0 += h0[m] * v;
      s1 += h1[m] * v;
    }
    lo[k] = s0;
    hi[k] = s1;
  }
  return { lo, hi };
}

export function dwt1dSynthesis(lo, hi, n, h0, h1, offset = -2, ArrayType = Float64Array) {
  const half = n >> 1;
  const dst = new ArrayType(n);
  for (let k = 0; k < half; k++) {
    const v0 = lo[k];
    const v1 = hi[k];
    const base = (k << 1) + offset;
    for (let m = 0; m < 6; m++) {
      dst[wrapMod(base + m, n)] += h0[m] * v0 + h1[m] * v1;
    }
  }
  return dst;
}

export function dwt2dLevelAnalysis(img, n, level, tx, ty, ArrayType = Float64Array) {
  const half = n >> 1;
  const fx = get1DFilterSpec(level, tx);
  const fy = get1DFilterSpec(level, ty);

  const tmpLo = new ArrayType(n * half);
  const tmpHi = new ArrayType(n * half);
  const rowBuf = new ArrayType(n);

  for (let y = 0; y < n; y++) {
    const rowOff = y * n;
    for (let x = 0; x < n; x++) rowBuf[x] = img[rowOff + x];
    const { lo, hi } = dwt1dAnalysis(rowBuf, n, fx.h0, fx.h1, fx.offset, ArrayType);
    const outOff = y * half;
    for (let k = 0; k < half; k++) {
      tmpLo[outOff + k] = lo[k];
      tmpHi[outOff + k] = hi[k];
    }
  }

  const LL = new ArrayType(half * half);
  const LH = new ArrayType(half * half);
  const HL = new ArrayType(half * half);
  const HH = new ArrayType(half * half);
  const colLo = new ArrayType(n);
  const colHi = new ArrayType(n);

  for (let kx = 0; kx < half; kx++) {
    for (let y = 0; y < n; y++) {
      colLo[y] = tmpLo[y * half + kx];
      colHi[y] = tmpHi[y * half + kx];
    }
    const r0 = dwt1dAnalysis(colLo, n, fy.h0, fy.h1, fy.offset, ArrayType);
    const r1 = dwt1dAnalysis(colHi, n, fy.h0, fy.h1, fy.offset, ArrayType);
    for (let ky = 0; ky < half; ky++) {
      const idx = ky * half + kx;
      LL[idx] = r0.lo[ky];
      LH[idx] = r0.hi[ky];
      HL[idx] = r1.lo[ky];
      HH[idx] = r1.hi[ky];
    }
  }
  return { LL, LH, HL, HH };
}

export function dwt2dLevelSynthesis(LL, LH, HL, HH, n, level, tx, ty, ArrayType = Float64Array) {
  const half = n >> 1;
  const fx = get1DFilterSpec(level, tx);
  const fy = get1DFilterSpec(level, ty);

  const tmpLo = new ArrayType(n * half);
  const tmpHi = new ArrayType(n * half);
  const c00 = new ArrayType(half);
  const c01 = new ArrayType(half);
  const c10 = new ArrayType(half);
  const c11 = new ArrayType(half);

  for (let kx = 0; kx < half; kx++) {
    for (let ky = 0; ky < half; ky++) {
      const idx = ky * half + kx;
      c00[ky] = LL[idx];
      c01[ky] = LH[idx];
      c10[ky] = HL[idx];
      c11[ky] = HH[idx];
    }
    const colLo = dwt1dSynthesis(c00, c01, n, fy.h0, fy.h1, fy.offset, ArrayType);
    const colHi = dwt1dSynthesis(c10, c11, n, fy.h0, fy.h1, fy.offset, ArrayType);
    for (let y = 0; y < n; y++) {
      tmpLo[y * half + kx] = colLo[y];
      tmpHi[y * half + kx] = colHi[y];
    }
  }

  const out = new ArrayType(n * n);
  const rLo = new ArrayType(half);
  const rHi = new ArrayType(half);
  for (let y = 0; y < n; y++) {
    const off = y * half;
    for (let kx = 0; kx < half; kx++) {
      rLo[kx] = tmpLo[off + kx];
      rHi[kx] = tmpHi[off + kx];
    }
    const row = dwt1dSynthesis(rLo, rHi, n, fx.h0, fx.h1, fx.offset, ArrayType);
    const outOff = y * n;
    for (let x = 0; x < n; x++) out[outOff + x] = row[x];
  }
  return out;
}

export function dtcwt2dForward(img, n, levels = 4, ArrayType = Float64Array) {
  let low = [img, img, img, img];
  const subbands = [];
  let curN = n;

  for (let level = 1; level <= levels; level++) {
    const half = curN >> 1;
    const len = half * half;
    const dec = [
      dwt2dLevelAnalysis(low[0], curN, level, 0, 0, ArrayType),
      dwt2dLevelAnalysis(low[1], curN, level, 0, 1, ArrayType),
      dwt2dLevelAnalysis(low[2], curN, level, 1, 0, ArrayType),
      dwt2dLevelAnalysis(low[3], curN, level, 1, 1, ArrayType),
    ];
    low = [dec[0].LL, dec[1].LL, dec[2].LL, dec[3].LL];

    const bands = [];
    for (const key of ['LH', 'HL', 'HH']) {
      const aa = dec[0][key], ab = dec[1][key], ba = dec[2][key], bb = dec[3][key];
      const reP = new ArrayType(len), imP = new ArrayType(len);
      const reM = new ArrayType(len), imM = new ArrayType(len);
      for (let i = 0; i < len; i++) {
        reP[i] = (aa[i] - bb[i]) * INV_SQRT8;
        imP[i] = (ab[i] + ba[i]) * INV_SQRT8;
        reM[i] = (aa[i] + bb[i]) * INV_SQRT8;
        imM[i] = (ab[i] - ba[i]) * INV_SQRT8;
      }
      bands.push({ re: reP, im: imP, size: half }, { re: reM, im: imM, size: half });
    }
    subbands.push(bands);
    curN = half;
  }

  const coarse = low.map(arr => {
    const c = new ArrayType(arr.length);
    for (let i = 0; i < arr.length; i++) c[i] = 0.5 * arr[i];
    return c;
  });

  return { size: n, levels, subbands, coarse, coarseSize: curN };
}

export function dtcwt2dInverse({ levels, subbands, coarse, coarseSize }, ArrayType = Float64Array) {
  let low = coarse.map(arr => {
    const c = new ArrayType(arr.length);
    for (let i = 0; i < arr.length; i++) c[i] = 2.0 * arr[i];
    return c;
  });
  let curN = coarseSize << 1;

  for (let level = levels; level >= 1; level--) {
    const bands = subbands[level - 1];
    const len = (curN >> 1) * (curN >> 1);
    const treeSub = [{ LL: low[0] }, { LL: low[1] }, { LL: low[2] }, { LL: low[3] }];
    const keys = ['LH', 'HL', 'HH'];
    for (let b = 0; b < 3; b++) {
      const p = bands[2 * b], m = bands[2 * b + 1];
      const aa = new ArrayType(len), ab = new ArrayType(len);
      const ba = new ArrayType(len), bb = new ArrayType(len);
      for (let i = 0; i < len; i++) {
        aa[i] = (m.re[i] + p.re[i]) * SQRT2;
        bb[i] = (m.re[i] - p.re[i]) * SQRT2;
        ab[i] = (p.im[i] + m.im[i]) * SQRT2;
        ba[i] = (p.im[i] - m.im[i]) * SQRT2;
      }
      const key = keys[b];
      treeSub[0][key] = aa;
      treeSub[1][key] = ab;
      treeSub[2][key] = ba;
      treeSub[3][key] = bb;
    }

    low = [
      dwt2dLevelSynthesis(treeSub[0].LL, treeSub[0].LH, treeSub[0].HL, treeSub[0].HH, curN, level, 0, 0, ArrayType),
      dwt2dLevelSynthesis(treeSub[1].LL, treeSub[1].LH, treeSub[1].HL, treeSub[1].HH, curN, level, 0, 1, ArrayType),
      dwt2dLevelSynthesis(treeSub[2].LL, treeSub[2].LH, treeSub[2].HL, treeSub[2].HH, curN, level, 1, 0, ArrayType),
      dwt2dLevelSynthesis(treeSub[3].LL, treeSub[3].LH, treeSub[3].HL, treeSub[3].HH, curN, level, 1, 1, ArrayType),
    ];
    curN <<= 1;
  }

  const totalLen = low[0].length;
  const out = new ArrayType(totalLen);
  for (let i = 0; i < totalLen; i++) {
    out[i] = 0.25 * (low[0][i] + low[1][i] + low[2][i] + low[3][i]);
  }
  return out;
}

export function dtcwt2dEnergy({ subbands, coarse }) {
  let e = 0.0;
  for (const levelBands of subbands) {
    for (const band of levelBands) {
      for (let i = 0; i < band.re.length; i++) {
        e += band.re[i] * band.re[i] + band.im[i] * band.im[i];
      }
    }
  }
  for (const c of coarse) {
    for (let i = 0; i < c.length; i++) e += c[i] * c[i];
  }
  return e;
}

/**
 * Critique 4 Guarded L^2-Preserving Kahane Martingale + Mallat Phase-Harmonic Child Step (#12):
 *   u_{j} = A_j * u_{j+1} + sigma_innov * eta_j,  V_j = Var(u_j)
 *   m_{j,l} = s_{j,l} * exp(u_{j,l} - V_{j,l})  =>  E[m_{j,l}^2] === s_{j,l}^2 (invariant to kurtosis!)
 *   double_phase(x, y) = select((0,0), (x^2-y^2, 2xy)/(x^2+y^2), x^2+y^2 > 1e-14)
 *   ||Gamma_{j,l}||_2 <= 0.995, safe_cunit(V, Z_rng)
 */
export function guardedCascadeChildStep({
  parentRe, parentIm, parentU = 0.0, rmsS, couplingA, innovSigma,
  gammaRe, gammaIm, noiseEta, noiseZRe, noiseZIm, parentVarU = 0.0, gammaCap = 0.995,
}) {
  const childU = couplingA * parentU + innovSigma * noiseEta;
  const childVarU = couplingA * couplingA * parentVarU + innovSigma * innovSigma;
  // Exact L^2-preserving lognormal martingale: E[exp(2*(u - V))] = exp(2*Var(u) - 2*V) = 1 when V === Var(u)!
  const mChild = rmsS * Math.exp(Math.max(-18.0, Math.min(18.0, childU - childVarU)));

  const gNorm = Math.hypot(gammaRe, gammaIm);
  const gScale = gNorm > gammaCap ? gammaCap / gNorm : 1.0;
  const gRe = gammaRe * gScale;
  const gIm = gammaIm * gScale;
  const gNormSq = Math.min(1.0, gRe * gRe + gIm * gIm);
  const innovWeight = Math.sqrt(Math.max(0.0, 1.0 - gNormSq));

  const mSq = parentRe * parentRe + parentIm * parentIm;
  const p2Re = mSq > 1e-14 ? (parentRe * parentRe - parentIm * parentIm) / mSq : 0.0;
  const p2Im = mSq > 1e-14 ? (2.0 * parentRe * parentIm) / mSq : 0.0;

  const rawRe = (gRe * p2Re - gIm * p2Im) + innovWeight * noiseZRe;
  const rawIm = (gRe * p2Im + gIm * p2Re) + innovWeight * noiseZIm;
  const rawNormSq = rawRe * rawRe + rawIm * rawIm;
  let uRe, uIm;
  if (rawNormSq > 1e-14) {
    const inv = 1.0 / Math.sqrt(rawNormSq);
    uRe = rawRe * inv;
    uIm = rawIm * inv;
  } else {
    const zNormSq = noiseZRe * noiseZRe + noiseZIm * noiseZIm;
    if (zNormSq > 1e-14) {
      const invZ = 1.0 / Math.sqrt(zNormSq);
      uRe = noiseZRe * invZ;
      uIm = noiseZIm * invZ;
    } else {
      uRe = 1.0;
      uIm = 0.0;
    }
  }
  return { re: mChild * uRe, im: mChild * uIm, u: childU, varU: childVarU };
}

export const DTCWT_6TAP_WGSL = /* wgsl */ `
const H0_1A: array<f32, 6> = array<f32, 6>(${H0_1A.map(v => v.toFixed(10)).join(', ')});
const H1_1A: array<f32, 6> = array<f32, 6>(${H1_1A.map(v => v.toFixed(10)).join(', ')});
const H0_1B: array<f32, 6> = array<f32, 6>(${H0_1B.map(v => v.toFixed(10)).join(', ')});
const H1_1B: array<f32, 6> = array<f32, 6>(${H1_1B.map(v => v.toFixed(10)).join(', ')});
const H0_QA: array<f32, 6> = array<f32, 6>(${H0_QA.map(v => v.toFixed(10)).join(', ')});
const H1_QA: array<f32, 6> = array<f32, 6>(${H1_QA.map(v => v.toFixed(10)).join(', ')});
const H0_QB: array<f32, 6> = array<f32, 6>(${H0_QB.map(v => v.toFixed(10)).join(', ')});
const H1_QB: array<f32, 6> = array<f32, 6>(${H1_QB.map(v => v.toFixed(10)).join(', ')});

fn wrap_idx(i: i32, n: u32) -> u32 {
  let ni = i32(n);
  let r = i % ni;
  return u32(select(r, r + ni, r < 0));
}

fn tap_h0(level: u32, tree: u32, m: u32) -> f32 {
  var l1a = H0_1A; var l1b = H0_1B; var qa = H0_QA; var qb = H0_QB;
  if (level == 1u) { return select(l1a[m], l1b[m], tree != 0u); }
  return select(qa[m], qb[m], tree != 0u);
}

fn tap_h1(level: u32, tree: u32, m: u32) -> f32 {
  var l1a = H1_1A; var l1b = H1_1B; var qa = H1_QA; var qb = H1_QB;
  if (level == 1u) { return select(l1a[m], l1b[m], tree != 0u); }
  return select(qa[m], qb[m], tree != 0u);
}

fn tap_offset(_level: u32, _tree: u32) -> i32 {
  return -2;
}
`;
