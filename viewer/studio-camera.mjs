// Synth-6K v6.6 Pure-ESM Studio Camera, Analytic Jacobian & 272B FrameU Packer
// Zero DOM dependencies, zero node:* imports — runs identically in Browser ESM and Node unit tests.

export const FRAME_U_BYTES = 272;
export const FRAME_U_FLOATS = 68;

export const BASE_TAN_HALF_FOV = 1.0 / 1.85;
export const DEFAULT_CURVED_DIST = 2.35;
export const MIN_CURVED_DIST = 1.35;
export const MAX_CURVED_DIST = 4.5;

export const MAX_ZOOM_WALL = 512.0;
export const MAX_ZOOM_CURVED = 128.0;

export const MIN_CURVED_NDOTV = 0.08;
export const SAFE_DOLLY_NDOTV = 0.10;
export const MAX_POLE_ABS_NY = 0.995;

export const CYLINDER_RADIUS = 0.85;
export const CYLINDER_HALF_HEIGHT = 1.05;

export const GEO_SPHERE = 0;
export const GEO_WALL = 1;
export const GEO_CYLINDER = 2;

export const ZOOM_PRESETS = Object.freeze(['fit', 1, 4, 16, 32]);

const TWO_PI = 2.0 * Math.PI;

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function len3(v) {
  return Math.hypot(v[0], v[1], v[2]);
}

function norm3(v) {
  const l = len3(v);
  if (l <= 1e-20) return [0, 0, 1];
  return [v[0] / l, v[1] / l, v[2] / l];
}

/**
 * Right-handed pinhole camera basis matching `viewer/index.html` `fs_main` verbatim.
 */
export function computeCurvedBasis(yaw, pitch, dist) {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const ro = [dist * sy * cp, dist * sp, dist * cy * cp];
  const fwd = norm3([-ro[0], -ro[1], -ro[2]]);
  const right = norm3(cross3(fwd, [0, 1, 0]));
  const up = cross3(right, fwd);
  return { ro, fwd, right, up };
}

/**
 * Construct an off-axis pinhole ray for normalized screen coordinate `(ndcX, ndcY)`
 * where `ndcX = (fx * 2 - 1) * aspect` and `ndcY = fy * 2 - 1`.
 */
export function buildCurvedRay(basis, ndcX, ndcY, tanHalfFov, frustumX = 0, frustumY = 0) {
  const sx = ndcX * tanHalfFov + frustumX;
  const sy = ndcY * tanHalfFov + frustumY;
  const D = [
    basis.fwd[0] + basis.right[0] * sx + basis.up[0] * sy,
    basis.fwd[1] + basis.right[1] * sx + basis.up[1] * sy,
    basis.fwd[2] + basis.right[2] * sx + basis.up[2] * sy,
  ];
  const invLen = 1.0 / Math.max(len3(D), 1e-20);
  const rd = [D[0] * invLen, D[1] * invLen, D[2] * invLen];
  return { ro: basis.ro, D, invLen, rd };
}

/**
 * Nearest-positive ray intersection against Unit Sphere (`geoMode === 0`) or
 * Open Cylinder (`geoMode === 2`, R=0.85, |y|<=1.05).
 */
export function intersectCurvedSurface(geoMode, ro, rd, isClamp = false) {
  const tile = isClamp ? 1.0 : 2.0;
  if (geoMode === GEO_SPHERE) {
    const b = dot3(ro, rd);
    const c = dot3(ro, ro) - 1.0;
    const disc = b * b - c;
    if (disc < 0) return { hit: false };
    const sqrtDisc = Math.sqrt(disc);
    const t0 = -b - sqrtDisc;
    const t1 = -b + sqrtDisc;
    const t = t0 > 1e-6 ? t0 : (t1 > 1e-6 ? t1 : -1);
    if (t <= 1e-6) return { hit: false };
    const p = [ro[0] + rd[0] * t, ro[1] + rd[1] * t, ro[2] + rd[2] * t];
    const N = norm3(p);
    const phi = Math.atan2(N[2], N[0]);
    const theta = Math.acos(clamp(N[1], -1.0, 1.0));
    const uv = [(phi / TWO_PI + 0.5) * tile, (theta / Math.PI) * tile];
    const dotNV = -(N[0] * rd[0] + N[1] * rd[1] + N[2] * rd[2]);
    return { hit: true, t, p, N, uv, tile, dotNV };
  }
  if (geoMode === GEO_CYLINDER) {
    const a = rd[0] * rd[0] + rd[2] * rd[2];
    if (a <= 1e-12) return { hit: false };
    const b = 2.0 * (ro[0] * rd[0] + ro[2] * rd[2]);
    const c = ro[0] * ro[0] + ro[2] * ro[2] - CYLINDER_RADIUS * CYLINDER_RADIUS;
    const disc = b * b - 4.0 * a * c;
    if (disc < 0) return { hit: false };
    const sqrtDisc = Math.sqrt(disc);
    const t = (-b - sqrtDisc) / (2.0 * a);
    if (t <= 1e-6) return { hit: false };
    const p = [ro[0] + rd[0] * t, ro[1] + rd[1] * t, ro[2] + rd[2] * t];
    if (Math.abs(p[1]) > CYLINDER_HALF_HEIGHT) return { hit: false };
    const N = norm3([p[0], 0.0, p[2]]);
    const phi = Math.atan2(N[2], N[0]);
    const uv = [(phi / TWO_PI + 0.5) * tile, ((CYLINDER_HALF_HEIGHT - p[1]) / (2.0 * CYLINDER_HALF_HEIGHT)) * tile];
    const dotNV = -(N[0] * rd[0] + N[1] * rd[1] + N[2] * rd[2]);
    return { hit: true, t, p, N, uv, tile, dotNV };
  }
  return { hit: false };
}

/**
 * Compute principal singular value magnification `M = 1 / sigma_max(J)` from UV derivatives
 * with respect to backing framebuffer pixels `(fbX, fbY)`.
 */
export function computeFootprintM(dUvDx, dUvDy, bakedW, bakedH) {
  const ax = dUvDx[0] * bakedW;
  const ay = dUvDx[1] * bakedH;
  const bx = dUvDy[0] * bakedW;
  const by = dUvDy[1] * bakedH;
  const g00 = ax * ax + ay * ay;
  const g11 = bx * bx + by * by;
  const g01 = ax * bx + ay * by;
  const trace = g00 + g11;
  const diff = g00 - g11;
  const rad = Math.sqrt(diff * diff + 4.0 * g01 * g01);
  const lambdaMax = 0.5 * (trace + rad);
  const lambdaMin = Math.max(0.0, 0.5 * (trace - rad));
  const sigmaMax = Math.sqrt(Math.max(lambdaMax, 1e-24));
  const sigmaMin = Math.sqrt(lambdaMin);
  const det = Math.abs(ax * by - ay * bx);
  const validFootprint = trace > 1e-20 && det > 1e-4 * trace;
  const M = 1.0 / sigmaMax;
  return { M, sigmaMax, sigmaMin, det, trace, validFootprint };
}

/**
 * Exact analytic UV derivatives & local magnification `M = 1 / sigma_max(J)` on Sphere or Cylinder,
 * matching the WGSL shader's analytic `dphi` / `dv` equations identically.
 */
export function computeCurvedLocalM(geoMode, hit, basis, tanHalfFov, frustumX, frustumY, fbW, fbH, bakedW, bakedH, isClamp = false) {
  if (!hit || !hit.hit) {
    return { M: 1.0, validFootprint: false, dUvDx: [0, 0], dUvDy: [0, 0] };
  }
  const v = [hit.p[0] - basis.ro[0], hit.p[1] - basis.ro[1], hit.p[2] - basis.ro[2]];
  const dotFwd = dot3(v, basis.fwd);
  if (dotFwd <= 1e-9) {
    return { M: 1.0, validFootprint: false, dUvDx: [0, 0], dUvDy: [0, 0] };
  }
  const D = [v[0] / dotFwd, v[1] / dotFwd, v[2] / dotFwd];
  const invLen = 1.0 / Math.max(len3(D), 1e-20);
  const rd = [D[0] * invLen, D[1] * invLen, D[2] * invLen];
  const t = len3(v);

  const step = (2.0 * tanHalfFov) / Math.max(fbH, 1.0);
  const dDdx = [basis.right[0] * step, basis.right[1] * step, basis.right[2] * step];
  const dDdy = [-basis.up[0] * step, -basis.up[1] * step, -basis.up[2] * step];

  const rddx = dot3(rd, dDdx);
  const rddy = dot3(rd, dDdy);
  const drdDx = [(dDdx[0] - rd[0] * rddx) * invLen, (dDdx[1] - rd[1] * rddx) * invLen, (dDdx[2] - rd[2] * rddx) * invLen];
  const drdDy = [(dDdy[0] - rd[0] * rddy) * invLen, (dDdy[1] - rd[1] * rddy) * invLen, (dDdy[2] - rd[2] * rddy) * invLen];

  const N = hit.N;
  const ndr = Math.min(dot3(N, rd), -1e-4);
  const kdx = dot3(N, drdDx) / ndr;
  const kdy = dot3(N, drdDy) / ndr;
  const dpDx = [t * (drdDx[0] - rd[0] * kdx), t * (drdDx[1] - rd[1] * kdx), t * (drdDx[2] - rd[2] * kdx)];
  const dpDy = [t * (drdDy[0] - rd[0] * kdy), t * (drdDy[1] - rd[1] * kdy), t * (drdDy[2] - rd[2] * kdy)];

  const tile = isClamp ? 1.0 : 2.0;
  let dNdx, dNdy, dvDx, dvDy;
  if (geoMode === GEO_SPHERE) {
    dNdx = dpDx;
    dNdy = dpDy;
    const sinTheta = Math.sqrt(Math.max(1.0 - N[1] * N[1], 1e-6));
    const denomV = Math.PI * Math.max(sinTheta, 1e-3);
    dvDx = (-tile * dNdx[1]) / denomV;
    dvDy = (-tile * dNdy[1]) / denomV;
  } else {
    const invR = 1.0 / CYLINDER_RADIUS;
    dNdx = [dpDx[0] * invR, 0.0, dpDx[2] * invR];
    dNdy = [dpDy[0] * invR, 0.0, dpDy[2] * invR];
    const invH = 1.0 / (2.0 * CYLINDER_HALF_HEIGHT);
    dvDx = -tile * dpDx[1] * invH;
    dvDy = -tile * dpDy[1] * invH;
  }

  const r2 = Math.max(N[0] * N[0] + N[2] * N[2], 1e-6);
  const duDx = (tile * (N[0] * dNdx[2] - N[2] * dNdx[0])) / (TWO_PI * r2);
  const duDy = (tile * (N[0] * dNdy[2] - N[2] * dNdy[0])) / (TWO_PI * r2);

  const dUvDx = [duDx, dvDx];
  const dUvDy = [duDy, dvDy];
  const fp = computeFootprintM(dUvDx, dUvDy, bakedW, bakedH);
  return { ...fp, dUvDx, dUvDy };
}

/**
 * Independently verify whether 3D object-space point `P` with outward normal `N` is visible
 * as the nearest positive intersection from `basis.ro`, and project it into NDC & framebuffer coords.
 */
export function projectCurvedPoint(geoMode, P, N, basis, tanHalfFov, frustumX, frustumY, fbW, fbH, isClamp = false) {
  const v = [P[0] - basis.ro[0], P[1] - basis.ro[1], P[2] - basis.ro[2]];
  const distToP = len3(v);
  const dotFwd = dot3(v, basis.fwd);
  if (distToP <= 1e-9 || dotFwd <= 1e-4) {
    return { visible: false, dotFwd, dotNV: -1 };
  }
  const rd = [v[0] / distToP, v[1] / distToP, v[2] / distToP];
  const dotNV = -(N[0] * rd[0] + N[1] * rd[1] + N[2] * rd[2]);
  const hit = intersectCurvedSurface(geoMode, basis.ro, rd, isClamp);
  const nearestHit = Boolean(hit.hit && Math.abs(hit.t - distToP) <= 1e-4);
  const qx = dot3(v, basis.right) / dotFwd;
  const qy = dot3(v, basis.up) / dotFwd;
  const ndcX = (qx - frustumX) / Math.max(tanHalfFov, 1e-12);
  const ndcY = (qy - frustumY) / Math.max(tanHalfFov, 1e-12);
  const aspect = fbW / Math.max(fbH, 1.0);
  const fx = (ndcX / aspect + 1.0) * 0.5;
  const fy = (ndcY + 1.0) * 0.5;
  const fbX = fx * fbW;
  const fbY = (1.0 - fy) * fbH;
  return {
    visible: nearestHit && dotNV > MIN_CURVED_NDOTV,
    nearestHit,
    dotFwd,
    dotNV,
    qx,
    qy,
    ndcX,
    ndcY,
    fx,
    fy,
    fbX,
    fbY,
    hit,
  };
}

/**
 * Compute `f64` single-origin texel anchor `(cTex, fTex, tile)` for a slot's `(bakedW, bakedH)`:
 * - Repeating (`!isClamp`): pre-reduces `cTex` into `[0, bakedSize)` so `cTex << 10` never overflows `i32`
 * - Clamped (`isClamp`): clamps `cTex` to `[-65536, 65536]` (provably `i32`-overflow-impossible)
 * - Fractional part `fTex` stays strictly in `[0, 1)`
 */
export function computeTexelAnchor(uvX, uvY, bakedW, bakedH, isClamp = false) {
  const bw = Math.max(1, Math.round(Number(bakedW) || 1));
  const bh = Math.max(1, Math.round(Number(bakedH) || 1));
  const tx = Number(uvX) * bw;
  const ty = Number(uvY) * bh;
  const rawCX = Math.floor(tx);
  const rawCY = Math.floor(ty);
  const fTexX = tx - rawCX;
  const fTexY = ty - rawCY;
  const tileX = Math.floor(Number(uvX));
  const tileY = Math.floor(Number(uvY));

  let cTexX, cTexY;
  if (isClamp) {
    cTexX = clamp(rawCX, -65536, 65536) | 0;
    cTexY = clamp(rawCY, -65536, 65536) | 0;
  } else {
    const rx = rawCX % bw;
    const ry = rawCY % bh;
    cTexX = (rx < 0 ? rx + bw : rx) | 0;
    cTexY = (ry < 0 ? ry + bh : ry) | 0;
  }
  return { cTexX, cTexY, fTexX, fTexY, tileX: tileX | 0, tileY: tileY | 0 };
}

/**
 * Screen-scaled paint brush conversion honoring `applySurfaceEdit`'s 1-texel floor.
 */
export function screenBrushToTexels(screenPx, M) {
  const safePx = Math.max(1.0, Number(screenPx) || 1.0);
  const safeM = Math.max(1e-4, Number(M) || 1.0);
  const rawTexels = safePx / safeM;
  const radiusTexels = Math.max(1.0, rawTexels);
  const clampedToTexelFloor = rawTexels < 1.0;
  const effectiveCursorPx = Math.max(safePx, safeM);
  return { radiusTexels, effectiveCursorPx, clampedToTexelFloor };
}

/**
 * Subdivide an unwrapped `f64` texel stroke `(p0 -> p1)` into continuous sub-segments
 * so fast drags never jump or stall across tile boundaries.
 */
export function subdivideWrappedStroke(p0, p1, maxStepTexels = 256) {
  const x0 = Number(p0.x);
  const y0 = Number(p0.y);
  const x1 = Number(p1.x);
  const y1 = Number(p1.y);
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  if (dist <= 1e-6) {
    return [{ x0, y0, x1: x0, y1: y0, isPoint: true }];
  }
  const stepMax = Math.max(1.0, Number(maxStepTexels) || 256);
  const count = Math.max(1, Math.ceil(dist / stepMax));
  const out = [];
  for (let i = 0; i < count; i++) {
    const t0 = i / count;
    const t1 = (i + 1) / count;
    out.push({
      x0: x0 + dx * t0,
      y0: y0 + dy * t0,
      x1: x0 + dx * t1,
      y1: y0 + dy * t1,
      isPoint: false,
    });
  }
  return out;
}

/**
 * Pure `f64` Studio Camera controller supporting:
 * - Logarithmic zoom `z = log2(M)` where `M` is backing framebuffer pixels per baked texel
 * - Wall: unwrapped `f64` pan (no pitch clamp), whole-tile CPU origin reduction, cursor-anchored zoom to `512×`
 * - Sphere & Cylinder: visibility-safe dolly + closed-form optical `tanHalfFov` & off-axis `(frustumX, frustumY)`
 *   hit lock up to `128×`, analytic `dphi` / `dv` Jacobian matching `RENDER_WGSL`
 */
export class StudioCamera {
  constructor({
    geoMode = GEO_WALL,
    fbW = 1024,
    fbH = 1024,
    bakedW = 4096,
    bakedH = 4096,
    isClamp = false,
  } = {}) {
    this.geoMode = geoMode;
    this.fbW = Math.max(1, fbW);
    this.fbH = Math.max(1, fbH);
    this.bakedW = Math.max(1, bakedW);
    this.bakedH = Math.max(1, bakedH);
    this.isClamp = Boolean(isClamp);

    // Wall state (unwrapped f64)
    this.centerU = 0.5;
    this.centerV = 0.5;

    // Curved state (f64)
    this.yaw = 0.0;
    this.pitch = 0.0;
    this.dist = DEFAULT_CURVED_DIST;
    this.tanHalfFov = BASE_TAN_HALF_FOV;
    this.frustumX = 0.0;
    this.frustumY = 0.0;

    // Primary logarithmic zoom z = log2(M)
    this.z = Math.log2(this.getFitM());
    this.applyPreset('fit');
  }

  get aspect() {
    return this.fbW / Math.max(this.fbH, 1.0);
  }

  get maxM() {
    return this.geoMode === GEO_WALL ? MAX_ZOOM_WALL : MAX_ZOOM_CURVED;
  }

  get minM() {
    if (this.geoMode === GEO_WALL) {
      return Math.min(this.getFitM() * 0.25, 0.05);
    }
    const basisMax = computeCurvedBasis(this.yaw, this.pitch, MAX_CURVED_DIST);
    const ray = buildCurvedRay(basisMax, 0, 0, BASE_TAN_HALF_FOV, 0, 0);
    const hit = intersectCurvedSurface(this.geoMode, ray.ro, ray.rd, this.isClamp);
    if (!hit.hit) return 0.05;
    const fp = computeCurvedLocalM(
      this.geoMode, hit, basisMax, BASE_TAN_HALF_FOV, 0, 0,
      this.fbW, this.fbH, this.bakedW, this.bakedH, this.isClamp,
    );
    return Math.max(0.02, fp.M);
  }

  get M() {
    return 2.0 ** this.z;
  }

  get uvScale() {
    const bakedMax = Math.max(this.bakedW, this.bakedH);
    return this.fbH / Math.max(bakedMax * this.M, 1e-12);
  }

  getFitM() {
    if (this.geoMode === GEO_WALL) {
      const bakedMax = Math.max(this.bakedW, this.bakedH);
      return Math.min(this.fbW, this.fbH) / Math.max(bakedMax, 1.0);
    }
    const basis = computeCurvedBasis(0, 0, DEFAULT_CURVED_DIST);
    const ray = buildCurvedRay(basis, 0, 0, BASE_TAN_HALF_FOV, 0, 0);
    const hit = intersectCurvedSurface(this.geoMode, ray.ro, ray.rd, this.isClamp);
    if (!hit.hit) return 0.25;
    const fp = computeCurvedLocalM(
      this.geoMode, hit, basis, BASE_TAN_HALF_FOV, 0, 0,
      this.fbW, this.fbH, this.bakedW, this.bakedH, this.isClamp,
    );
    return fp.M;
  }

  setViewport(fbW, fbH) {
    const nw = Math.max(1, Number(fbW) || 1);
    const nh = Math.max(1, Number(fbH) || 1);
    if (nw === this.fbW && nh === this.fbH) return;
    this.fbW = nw;
    this.fbH = nh;
    if (this.geoMode === GEO_WALL) {
      this.z = clamp(this.z, Math.log2(this.minM), Math.log2(this.maxM));
    } else {
      const curM = this.getMeasuredM(0.5, 0.5);
      if (Number.isFinite(curM) && curM > 0) {
        this.z = clamp(Math.log2(curM), Math.log2(this.minM), Math.log2(this.maxM));
      }
    }
  }

  setBakedSize(bakedW, bakedH, isClamp = this.isClamp) {
    const bw = Math.max(1, Number(bakedW) || 1);
    const bh = Math.max(1, Number(bakedH) || 1);
    const prevClamp = this.isClamp;
    this.bakedW = bw;
    this.bakedH = bh;
    this.isClamp = Boolean(isClamp);
    if (this.geoMode === GEO_WALL) {
      if (this.isClamp && !prevClamp) {
        this.centerU = 0.5;
        this.centerV = 0.5;
      }
      this.z = clamp(this.z, Math.log2(this.minM), Math.log2(this.maxM));
    } else {
      const curM = this.getMeasuredM(0.5, 0.5);
      if (Number.isFinite(curM) && curM > 0) {
        this.z = clamp(Math.log2(curM), Math.log2(this.minM), Math.log2(this.maxM));
      }
    }
  }

  setGeoMode(geoMode) {
    const g = geoMode === GEO_SPHERE || geoMode === GEO_CYLINDER ? geoMode : GEO_WALL;
    this.geoMode = g;
    this.applyPreset('fit');
  }

  applyPreset(preset) {
    if (preset === 'fit') {
      this.centerU = 0.5;
      this.centerV = 0.5;
      this.yaw = 0.0;
      this.pitch = 0.0;
      this.dist = DEFAULT_CURVED_DIST;
      this.tanHalfFov = BASE_TAN_HALF_FOV;
      this.frustumX = 0.0;
      this.frustumY = 0.0;
      this.z = Math.log2(this.getFitM());
      return;
    }
    const targetM = clamp(Number(preset) || 1.0, this.minM, this.maxM);
    if (this.geoMode === GEO_WALL) {
      this.z = Math.log2(targetM);
    } else {
      this.frustumX = 0.0;
      this.frustumY = 0.0;
      this._zoomCurvedToCenter(targetM);
    }
  }

  /**
   * Unwrapped `f64` Wall UV at normalized viewport coordinates `(fx, fy)`
   * where `fx = fbX / fbW` in `[0, 1]` and `fy = 1 - fbY / fbH` in `[0, 1]`.
   */
  pointerToWallUv(fx, fy) {
    const s = this.uvScale;
    const u = this.centerU + (fx - 0.5) * this.aspect * s;
    const v = this.centerV + (0.5 - fy) * s;
    return { u, v };
  }

  /**
   * Unwrapped `f64` Wall texel coordinates at `(fx, fy)`.
   */
  pointerToWallTexel(fx, fy, bakedW = this.bakedW, bakedH = this.bakedH) {
    const { u, v } = this.pointerToWallUv(fx, fy);
    return { x: u * bakedW, y: v * bakedH };
  }

  /**
   * Project an unwrapped `f64` Wall UV back to backing framebuffer pixel coordinates.
   */
  wallUvToFramebuffer(u, v) {
    const s = this.uvScale;
    const fx = (u - this.centerU) / Math.max(this.aspect * s, 1e-20) + 0.5;
    const fy = 0.5 - (v - this.centerV) / Math.max(s, 1e-20);
    return { fbX: fx * this.fbW, fbY: (1.0 - fy) * this.fbH, fx, fy };
  }

  /**
   * Whole-tile CPU origin reduction so WGSL `dpdx`/`dpdy` on `deltaUv` never collapses at `512×`.
   */
  getWallReducedOrigin() {
    if (this.isClamp) {
      return { camFracU: this.centerU, camFracV: this.centerV };
    }
    return {
      camFracU: this.centerU - Math.floor(this.centerU),
      camFracV: this.centerV - Math.floor(this.centerV),
    };
  }

  /**
   * Cast a ray on Sphere/Cylinder at normalized viewport coordinates `(fx, fy)`.
   */
  castCurvedRay(fx = 0.5, fy = 0.5) {
    const basis = computeCurvedBasis(this.yaw, this.pitch, this.dist);
    const ndcX = (fx * 2.0 - 1.0) * this.aspect;
    const ndcY = fy * 2.0 - 1.0;
    const ray = buildCurvedRay(basis, ndcX, ndcY, this.tanHalfFov, this.frustumX, this.frustumY);
    const hit = intersectCurvedSurface(this.geoMode, ray.ro, ray.rd, this.isClamp);
    return { basis, ndcX, ndcY, ray, hit };
  }

  /**
   * Measure local magnification `M = 1 / sigma_max(J)` at `(fx, fy)` for any slot's `(bakedW, bakedH)`.
   */
  getMeasuredM(fx = 0.5, fy = 0.5, bakedW = this.bakedW, bakedH = this.bakedH, isClamp = this.isClamp) {
    if (this.geoMode === GEO_WALL) {
      const slotMax = Math.max(1, bakedW, bakedH);
      return this.fbH / Math.max(slotMax * this.uvScale, 1e-20);
    }
    const { basis, hit } = this.castCurvedRay(fx, fy);
    if (hit.hit) {
      return computeCurvedLocalM(
        this.geoMode, hit, basis, this.tanHalfFov, this.frustumX, this.frustumY,
        this.fbW, this.fbH, bakedW, bakedH, isClamp,
      ).M;
    }
    // Fallback to center ray if cursor misses geometry
    const cRay = buildCurvedRay(basis, 0, 0, this.tanHalfFov, 0, 0);
    const cHit = intersectCurvedSurface(this.geoMode, cRay.ro, cRay.rd, isClamp);
    if (!cHit.hit) return this.M;
    return computeCurvedLocalM(
      this.geoMode, cHit, basis, this.tanHalfFov, 0, 0,
      this.fbW, this.fbH, bakedW, bakedH, isClamp,
    ).M;
  }

  _isSafeAnchorFromEye(P, N, dist) {
    const basis = computeCurvedBasis(this.yaw, this.pitch, dist);
    const proj = projectCurvedPoint(
      this.geoMode, P, N, basis, BASE_TAN_HALF_FOV, 0, 0,
      this.fbW, this.fbH, this.isClamp,
    );
    return proj.nearestHit && proj.dotFwd > 0.05 && proj.dotNV >= SAFE_DOLLY_NDOTV;
  }

  _mAtAnchor(P, N, dist, tanHalfFov) {
    const basis = computeCurvedBasis(this.yaw, this.pitch, dist);
    const v = [P[0] - basis.ro[0], P[1] - basis.ro[1], P[2] - basis.ro[2]];
    const t = len3(v);
    const hit = { hit: true, t, p: P, N };
    return computeCurvedLocalM(
      this.geoMode, hit, basis, tanHalfFov, 0, 0,
      this.fbW, this.fbH, this.bakedW, this.bakedH, this.isClamp,
    ).M;
  }

  _zoomCurvedToCenter(targetM) {
    const clampedM = clamp(targetM, this.minM, MAX_ZOOM_CURVED);
    const probeAtDist = (d, thf) => {
      const basis = computeCurvedBasis(this.yaw, this.pitch, d);
      const ray = buildCurvedRay(basis, 0, 0, thf, 0, 0);
      const hit = intersectCurvedSurface(this.geoMode, ray.ro, ray.rd, this.isClamp);
      if (!hit.hit) return { hit: false, M: clampedM };
      const fp = computeCurvedLocalM(
        this.geoMode, hit, basis, thf, 0, 0,
        this.fbW, this.fbH, this.bakedW, this.bakedH, this.isClamp,
      );
      return { hit: true, M: fp.M };
    };

    const atMinBase = probeAtDist(MIN_CURVED_DIST, BASE_TAN_HALF_FOV);
    if (!atMinBase.hit) {
      this.z = Math.log2(clampedM);
      return;
    }
    if (clampedM >= atMinBase.M) {
      this.dist = MIN_CURVED_DIST;
      this.tanHalfFov = BASE_TAN_HALF_FOV * (atMinBase.M / clampedM);
    } else {
      let lo = MIN_CURVED_DIST;
      let hi = MAX_CURVED_DIST;
      for (let i = 0; i < 24; i++) {
        const mid = 0.5 * (lo + hi);
        const p = probeAtDist(mid, BASE_TAN_HALF_FOV);
        if (p.M > clampedM) lo = mid;
        else hi = mid;
      }
      this.dist = 0.5 * (lo + hi);
      this.tanHalfFov = BASE_TAN_HALF_FOV;
    }
    this.frustumX = 0.0;
    this.frustumY = 0.0;
    const actual = probeAtDist(this.dist, this.tanHalfFov).M;
    this.z = Math.log2(Math.max(actual, 1e-6));
  }

  /**
   * Continuous logarithmic zoom to `nextZ = log2(M_target)` anchored at cursor `(cursorFx, cursorFy)`.
   */
  setLogZoom(nextZ, cursorFx = 0.5, cursorFy = 0.5) {
    const minZ = Math.log2(this.minM);
    const maxZ = Math.log2(this.maxM);
    const clampedZ = clamp(nextZ, minZ, maxZ);

    if (this.geoMode === GEO_WALL) {
      const oldScale = this.uvScale;
      this.z = clampedZ;
      const newScale = this.uvScale;
      const offX = (cursorFx - 0.5) * this.aspect;
      const offY = 0.5 - cursorFy;
      this.centerU += offX * (oldScale - newScale);
      this.centerV += offY * (oldScale - newScale);
      return;
    }

    // Sphere / Cylinder anchored zoom (visibility-safe dolly + closed-form optical tanHalfFov & frustum shift)
    const targetM = 2.0 ** clampedZ;
    const { basis, ndcX, ndcY, hit } = this.castCurvedRay(cursorFx, cursorFy);
    const validAnchor = Boolean(
      hit.hit &&
      Math.abs(hit.N[1]) <= MAX_POLE_ABS_NY &&
      hit.dotNV > MIN_CURVED_NDOTV,
    );

    if (!validAnchor) {
      this._zoomCurvedToCenter(targetM);
      return;
    }

    const P = hit.p;
    const N = hit.N;
    const currentLocalM = computeCurvedLocalM(
      this.geoMode, hit, basis, this.tanHalfFov, this.frustumX, this.frustumY,
      this.fbW, this.fbH, this.bakedW, this.bakedH, this.isClamp,
    ).M;
    const anchorMinZ = Math.min(minZ, Math.log2(Math.max(this._mAtAnchor(P, N, MAX_CURVED_DIST, BASE_TAN_HALF_FOV), 1e-4)));
    const anchorTargetM = 2.0 ** clamp(nextZ, anchorMinZ, maxZ);

    let newDist = this.dist;
    let newTanHalfFov = this.tanHalfFov;
    let dampFactor = 1.0;

    const mAtCurBase = this._mAtAnchor(P, N, this.dist, BASE_TAN_HALF_FOV);
    if (anchorTargetM >= currentLocalM) {
      // Zooming IN: only dolly if above distance floor, at base FOV, point stays safely visible,
      // AND dollying inward genuinely magnifies P (limb points foreshorten if dollied closer -> use optical zoom!)
      let didDolly = false;
      if (this.dist > MIN_CURVED_DIST + 1e-9 && this.tanHalfFov >= BASE_TAN_HALF_FOV - 1e-6) {
        let safeMinDist = this.dist;
        if (this._isSafeAnchorFromEye(P, N, MIN_CURVED_DIST)) {
          safeMinDist = MIN_CURVED_DIST;
        } else {
          let lo = MIN_CURVED_DIST;
          let hi = this.dist;
          for (let i = 0; i < 16; i++) {
            const mid = 0.5 * (lo + hi);
            if (this._isSafeAnchorFromEye(P, N, mid)) hi = mid;
            else lo = mid;
          }
          safeMinDist = hi;
        }
        const mAtSafeMin = this._mAtAnchor(P, N, safeMinDist, BASE_TAN_HALF_FOV);
        if (safeMinDist < this.dist - 1e-5 && mAtSafeMin > mAtCurBase * 1.01) {
          didDolly = true;
          if (anchorTargetM <= mAtSafeMin) {
            let lo = safeMinDist;
            let hi = this.dist;
            for (let i = 0; i < 20; i++) {
              const mid = 0.5 * (lo + hi);
              if (this._mAtAnchor(P, N, mid, BASE_TAN_HALF_FOV) > anchorTargetM) lo = mid;
              else hi = mid;
            }
            newDist = 0.5 * (lo + hi);
            newTanHalfFov = BASE_TAN_HALF_FOV;
          } else {
            newDist = safeMinDist;
            newTanHalfFov = BASE_TAN_HALF_FOV * (mAtSafeMin / anchorTargetM);
          }
        }
      }
      if (!didDolly) {
        newDist = this.dist;
        newTanHalfFov = Math.min(BASE_TAN_HALF_FOV, BASE_TAN_HALF_FOV * (mAtCurBase / anchorTargetM));
      }
    } else {
      // Zooming OUT: first widen tanHalfFov optically at current dist, then back out dist toward Fit/Max
      if (anchorTargetM >= mAtCurBase * (1.0 - 1e-9)) {
        newDist = this.dist;
        newTanHalfFov = Math.min(BASE_TAN_HALF_FOV, BASE_TAN_HALF_FOV * (mAtCurBase / anchorTargetM));
      } else {
        newTanHalfFov = BASE_TAN_HALF_FOV;
        const mAtMax = this._mAtAnchor(P, N, MAX_CURVED_DIST, BASE_TAN_HALF_FOV);
        if (anchorTargetM <= mAtMax) {
          newDist = MAX_CURVED_DIST;
        } else {
          let lo = this.dist;
          let hi = MAX_CURVED_DIST;
          for (let i = 0; i < 20; i++) {
            const mid = 0.5 * (lo + hi);
            if (this._mAtAnchor(P, N, mid, BASE_TAN_HALF_FOV) > anchorTargetM) lo = mid;
            else hi = mid;
          }
          newDist = 0.5 * (lo + hi);
        }
        // Smoothly damp off-axis frustum shift toward 0 only when zooming out past Fit distance
        if (newDist > DEFAULT_CURVED_DIST) {
          dampFactor = clamp(1.0 - (newDist - DEFAULT_CURVED_DIST) / 0.8, 0.0, 1.0);
        }
      }
    }

    const basisNew = computeCurvedBasis(this.yaw, this.pitch, newDist);
    const vNew = [P[0] - basisNew.ro[0], P[1] - basisNew.ro[1], P[2] - basisNew.ro[2]];
    const dotFwdNew = dot3(vNew, basisNew.fwd);
    if (dotFwdNew <= 1e-4) {
      this._zoomCurvedToCenter(anchorTargetM);
      return;
    }
    const qx = dot3(vNew, basisNew.right) / dotFwdNew;
    const qy = dot3(vNew, basisNew.up) / dotFwdNew;

    this.dist = newDist;
    this.tanHalfFov = newTanHalfFov;
    this.frustumX = (qx - ndcX * newTanHalfFov) * dampFactor;
    this.frustumY = (qy - ndcY * newTanHalfFov) * dampFactor;
    const finalM = this._mAtAnchor(P, N, this.dist, this.tanHalfFov);
    this.z = clamp(Math.log2(Math.max(finalM, 1e-6)), anchorMinZ, maxZ);
  }

  /**
   * Smooth exponential wheel zoom (supports mouse wheel and trackpad pinch/scroll deltas).
   * On curved surfaces, anchors relative to the local M at the cursor so grazing hits never jump.
   */
  wheelZoom(deltaY, cursorFx = 0.5, cursorFy = 0.5, wheelStep = 0.16) {
    const clampedDelta = clamp(deltaY, -240, 240);
    const dz = -(clampedDelta / 100.0) * wheelStep;
    let baseZ = this.z;
    if (this.geoMode !== GEO_WALL) {
      const { basis, hit } = this.castCurvedRay(cursorFx, cursorFy);
      if (hit.hit && Math.abs(hit.N[1]) <= MAX_POLE_ABS_NY && hit.dotNV > MIN_CURVED_NDOTV) {
        const localM = computeCurvedLocalM(
          this.geoMode, hit, basis, this.tanHalfFov, this.frustumX, this.frustumY,
          this.fbW, this.fbH, this.bakedW, this.bakedH, this.isClamp,
        ).M;
        baseZ = Math.log2(Math.max(localM, 1e-6));
      }
    }
    this.setLogZoom(baseZ + dz, cursorFx, cursorFy);
  }

  /**
   * Drag handler:
   * - Wall: exact 1:1 grab-and-drag in unwrapped `f64` (NO pitch clamp!)
   * - Sphere & Cylinder: orbit scaled by `tanHalfFov / BASE_TAN_HALF_FOV`
   */
  drag(dxCss, dyCss, cssW, cssH) {
    if (this.geoMode === GEO_WALL) {
      const s = this.uvScale;
      const denom = Math.max(cssH, 1.0);
      this.centerU -= (dxCss / denom) * s;
      this.centerV -= (dyCss / denom) * s;
      return;
    }
    const fovRatio = this.tanHalfFov / BASE_TAN_HALF_FOV;
    const sens = 0.008 * fovRatio;
    this.yaw += dxCss * sens;
    this.pitch = clamp(this.pitch + dyCss * sens, -1.45, 1.45);
  }

  /**
   * Pack the 272-byte (`17 x vec4`, 16-byte aligned) `FrameU` uniform buffer in ONE `ArrayBuffer(272)`
   * using typed `Float32Array`, `Int32Array`, and `Uint32Array` views:
   *   0..15   viewPos:     vec4<f32> (camX, camY, camZ, tanHalfFov)
   *  16..31   lightDir:    vec4<f32> (lx, ly, lz, alphaCutoffA)
   *  32..47   live:        vec4<f32> (wet, patina, wear, roughBias)
   *  48..63   opts:        vec4<f32> (uvScale, viewMode, geoMode, aspect)
   *  64..79   cam:         vec4<f32> (yaw, pitch, splitX, splitActive)
   *  80..95   curvedCam:   vec4<f32> (frustumX, frustumY, dist, poleGuard)
   *  96..111  metaA:       vec4<f32> (emIntensityA, flagsA, bakedWA, bakedHA)
   * 112..127  metaB:       vec4<f32> (emIntensityB, flagsB, bakedWB, bakedHB)
   * 128..143  anchorCellA: vec4<i32> (cTexAX, cTexAY, tileAX, tileAY)
   * 144..159  anchorFracA: vec4<f32> (fTexAX, fTexAY, camFracU, camFracV)
   * 160..175  anchorCellB: vec4<i32> (cTexBX, cTexBY, tileBX, tileBY)
   * 176..191  anchorFracB: vec4<f32> (fTexBX, fTexBY, debugMode, alphaCutoffB)
   * 192..223  microA0/A1:  2 x vec4<f32> (Slot A procedural micro-detail params)
   * 224..255  microB0/B1:  2 x vec4<f32> (Slot B procedural micro-detail params)
   * 256..271  seeds:       vec4<u32> (seedA, seedB, 0, 0)
   */
  packFrameUniforms({
    lightDir = [0.55, 0.74, 0.38],
    live = [0, 0, 0, 0],
    viewMode = 0,
    splitX = 0.5,
    splitActive = 0,
    poleGuard = MAX_POLE_ABS_NY,
    debugMode = 0,
    metaA = [1, 0, this.bakedW, this.bakedH],
    metaB = [1, 0, this.bakedW, this.bakedH],
    alphaCutoffA = 0.5,
    alphaCutoffB = 0.5,
    isClampA = this.isClamp,
    isClampB = this.isClamp,
    anchorCellA = null,
    anchorFracA = null,
    anchorCellB = null,
    anchorFracB = null,
    microA = null,
    microB = null,
    seedA = 101,
    seedB = 101,
  } = {}) {
    const buf = new ArrayBuffer(FRAME_U_BYTES);
    const f32 = new Float32Array(buf);
    const i32 = new Int32Array(buf);
    const u32 = new Uint32Array(buf);

    const basis = this.geoMode === GEO_WALL
      ? { ro: [0, 0, DEFAULT_CURVED_DIST] }
      : computeCurvedBasis(this.yaw, this.pitch, this.dist);
    const { camFracU, camFracV } = this.getWallReducedOrigin();

    const bakedWA = metaA[2] || this.bakedW;
    const bakedHA = metaA[3] || this.bakedH;
    const bakedWB = metaB[2] || this.bakedW;
    const bakedHB = metaB[3] || this.bakedH;

    const ancA = computeTexelAnchor(this.centerU, this.centerV, bakedWA, bakedHA, isClampA);
    const ancB = computeTexelAnchor(this.centerU, this.centerV, bakedWB, bakedHB, isClampB);

    // 0..15: viewPos
    f32[0] = basis.ro[0];
    f32[1] = basis.ro[1];
    f32[2] = basis.ro[2];
    f32[3] = this.tanHalfFov;
    // 16..31: lightDir (w = alphaCutoffA)
    const cutA = Number.isFinite(Number(alphaCutoffA)) ? clamp(Number(alphaCutoffA), 0.0, 1.0) : 0.5;
    const cutB = Number.isFinite(Number(alphaCutoffB)) ? clamp(Number(alphaCutoffB), 0.0, 1.0) : 0.5;
    f32[4] = lightDir[0];
    f32[5] = lightDir[1];
    f32[6] = lightDir[2];
    f32[7] = cutA;
    // 32..47: live
    f32[8] = live[0];
    f32[9] = live[1];
    f32[10] = live[2];
    f32[11] = live[3];
    // 48..63: opts
    f32[12] = this.uvScale;
    f32[13] = viewMode;
    f32[14] = this.geoMode;
    f32[15] = this.aspect;
    // 64..79: cam
    f32[16] = this.yaw;
    f32[17] = this.pitch;
    f32[18] = splitX;
    f32[19] = splitActive ? 1.0 : 0.0;
    // 80..95: curvedCam
    f32[20] = this.frustumX;
    f32[21] = this.frustumY;
    f32[22] = this.dist;
    f32[23] = poleGuard;
    // 96..111: metaA
    f32[24] = metaA[0];
    f32[25] = metaA[1];
    f32[26] = bakedWA;
    f32[27] = bakedHA;
    // 112..127: metaB
    f32[28] = metaB[0];
    f32[29] = metaB[1];
    f32[30] = bakedWB;
    f32[31] = bakedHB;
    // 128..143: anchorCellA (vec4<i32>)
    i32[32] = anchorCellA ? (anchorCellA[0] | 0) : ancA.cTexX;
    i32[33] = anchorCellA ? (anchorCellA[1] | 0) : ancA.cTexY;
    i32[34] = anchorCellA ? (anchorCellA[2] | 0) : ancA.tileX;
    i32[35] = anchorCellA ? (anchorCellA[3] | 0) : ancA.tileY;
    // 144..159: anchorFracA (vec4<f32>)
    f32[36] = anchorFracA ? anchorFracA[0] : ancA.fTexX;
    f32[37] = anchorFracA ? anchorFracA[1] : ancA.fTexY;
    f32[38] = anchorFracA && anchorFracA[2] !== undefined ? anchorFracA[2] : camFracU;
    f32[39] = anchorFracA && anchorFracA[3] !== undefined ? anchorFracA[3] : camFracV;
    // 160..175: anchorCellB (vec4<i32>)
    i32[40] = anchorCellB ? (anchorCellB[0] | 0) : ancB.cTexX;
    i32[41] = anchorCellB ? (anchorCellB[1] | 0) : ancB.cTexY;
    i32[42] = anchorCellB ? (anchorCellB[2] | 0) : ancB.tileX;
    i32[43] = anchorCellB ? (anchorCellB[3] | 0) : ancB.tileY;
    // 176..191: anchorFracB (w = alphaCutoffB)
    f32[44] = anchorFracB ? anchorFracB[0] : ancB.fTexX;
    f32[45] = anchorFracB ? anchorFracB[1] : ancB.fTexY;
    f32[46] = debugMode;
    f32[47] = cutB;
    // 192..223: microA0, microA1 (2 x vec4<f32>)
    if (microA && microA.length >= 8) {
      for (let i = 0; i < 8; i++) f32[48 + i] = microA[i];
    }
    // 224..255: microB0, microB1 (2 x vec4<f32>)
    if (microB && microB.length >= 8) {
      for (let i = 0; i < 8; i++) f32[56 + i] = microB[i];
    }
    // 256..271: seeds (vec4<u32>)
    u32[64] = (seedA >>> 0);
    u32[65] = (seedB >>> 0);
    u32[66] = 0;
    u32[67] = 0;

    return f32;
  }
}
