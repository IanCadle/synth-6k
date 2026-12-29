// Synth-6K v6.5 Studio Camera, Curved Hit Lock, FrameU & Dawn WebGPU Precision/Seam Test Suite
// Runs pure-CPU mathematical & precision checks (included in `npm run test:unit`)
// PLUS live Dawn WebGPU `rgba32float` offscreen shader validation & seam/precision probes
// (runs on local RTX 3060 Dawn AND Linux Mesa Lavapipe CI!).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  BASE_TAN_HALF_FOV,
  DEFAULT_CURVED_DIST,
  FRAME_U_BYTES,
  FRAME_U_FLOATS,
  GEO_CYLINDER,
  GEO_SPHERE,
  GEO_WALL,
  MAX_ZOOM_CURVED,
  MAX_ZOOM_WALL,
  MIN_CURVED_NDOTV,
  StudioCamera,
  buildCurvedRay,
  computeCurvedBasis,
  computeCurvedLocalM,
  computeFootprintM,
  computeTexelAnchor,
  intersectCurvedSurface,
  projectCurvedPoint,
  screenBrushToTexels,
  subdivideWrappedStroke,
} from '../viewer/studio-camera.mjs';
import {
  S6K_MICRO_DETAIL_DEFAULTS,
  getMicroDetailWgsl,
  packMicroDetailUniform,
} from '../src/s6k-micro-detail.js';
import { createDawnDevice } from '../src/dawn-device.js';
import { GpuResourceLedger } from '../src/s6k-ledger.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('1. Wall deep-zoom: exact uvScale, <0.5 fb px cursor anchor across Fit->512x->1:1, DPR/resize & unwrapped pan past u=128.5', () => {
  // Exact 32x on 4096^2 at 1024 backing height -> uvScale === 1/128
  const camExact = new StudioCamera({ geoMode: GEO_WALL, fbW: 1280, fbH: 1024, bakedW: 4096, bakedH: 4096 });
  camExact.applyPreset(32);
  assert.ok(Math.abs(camExact.M - 32.0) < 1e-9, `Expected M=32, got ${camExact.M}`);
  assert.ok(Math.abs(camExact.uvScale - (1 / 128)) < 1e-12, `Expected uvScale=1/128, got ${camExact.uvScale}`);

  // DPR 1.0, 1.5, 2.0 cursor-anchored zoom sweep: Fit -> 1:1 -> 4x -> 16x -> 32x -> 128x -> 512x -> 32x -> 1:1 -> Fit
  for (const dpr of [1.0, 1.5, 2.0]) {
    const fbW = Math.floor(1280 * dpr);
    const fbH = Math.floor(1024 * dpr);
    const cam = new StudioCamera({ geoMode: GEO_WALL, fbW, fbH, bakedW: 4096, bakedH: 4096 });
    const cursorFx = 0.73;
    const cursorFy = 0.29;
    const targetFbX = cursorFx * fbW;
    const targetFbY = (1.0 - cursorFy) * fbH;
    const anchorUv = cam.pointerToWallUv(cursorFx, cursorFy);

    const targets = [1, 4, 16, 32, 128, 512, 128, 32, 4, 1, cam.getFitM()];
    for (const mTarget of targets) {
      cam.setLogZoom(Math.log2(mTarget), cursorFx, cursorFy);
      const proj = cam.wallUvToFramebuffer(anchorUv.u, anchorUv.v);
      const driftPx = Math.hypot(proj.fbX - targetFbX, proj.fbY - targetFbY);
      assert.ok(
        driftPx < 0.5,
        `Wall cursor drift at DPR=${dpr} M=${mTarget}: ${driftPx.toFixed(6)} fb px (>= 0.5)`,
      );
    }

    // Verify hard 512x cap
    cam.setLogZoom(Math.log2(2048), cursorFx, cursorFy);
    assert.ok(Math.abs(cam.M - MAX_ZOOM_WALL) < 1e-9, `Wall zoom must cap at ${MAX_ZOOM_WALL}, got ${cam.M}`);

    // Verify viewport resize keeps M invariant and center UV stable
    const centerBefore = { u: cam.centerU, v: cam.centerV };
    const mBefore = cam.M;
    cam.setViewport(Math.floor(1600 * dpr), Math.floor(900 * dpr));
    assert.ok(Math.abs(cam.M - mBefore) < 1e-9, 'Resize must preserve M on Wall');
    assert.equal(cam.centerU, centerBefore.u);
    assert.equal(cam.centerV, centerBefore.v);
  }

  // Unwrapped pan past tile 128 and past old [-1.4, 1.4] pitch clamp + whole-tile CPU origin reduction
  const panCam = new StudioCamera({ geoMode: GEO_WALL, fbW: 1024, fbH: 1024, bakedW: 4096, bakedH: 4096, isClamp: false });
  panCam.applyPreset(1);
  // Drag far vertically (no [-1.4, 1.4] pitch clamp!) and horizontally past u=128.5
  panCam.centerU = 128.5;
  panCam.centerV = -64.25;
  panCam.drag(-512, 2048, 1024, 1024);
  assert.ok(panCam.centerV < -64.25, `Wall pan must not be clamped to [-1.4, 1.4], got centerV=${panCam.centerV}`);
  panCam.centerU = 128.5;
  panCam.centerV = -64.25;
  const red = panCam.getWallReducedOrigin();
  assert.ok(Math.abs(red.camFracU - 0.5) < 1e-12 && red.camFracU >= 0 && red.camFracU < 1, `camFracU=${red.camFracU}`);
  assert.ok(Math.abs(red.camFracV - 0.75) < 1e-12 && red.camFracV >= 0 && red.camFracV < 1, `camFracV=${red.camFracV}`);
});

test('2. Curved hit lock & horizon-occlusion prevention: Sphere (0.8,0,0.6) & Cylinder (0.72111,0,0.45) d=2.35 -> 128x -> Fit', () => {
  const fixtures = [
    {
      name: 'Unit Sphere off-center (0.8, 0, 0.6)',
      geoMode: GEO_SPHERE,
      P: [0.8, 0.0, 0.6],
      N: [0.8, 0.0, 0.6],
    },
    {
      name: 'Cylinder off-center equator (0.72111, 0, 0.45)',
      geoMode: GEO_CYLINDER,
      P: [Math.sqrt(0.85 * 0.85 - 0.45 * 0.45), 0.0, 0.45],
      N: [Math.sqrt(0.85 * 0.85 - 0.45 * 0.45) / 0.85, 0.0, 0.45 / 0.85],
    },
    {
      name: 'Cylinder off-center axial (0.72111, 0.38, 0.45)',
      geoMode: GEO_CYLINDER,
      P: [Math.sqrt(0.85 * 0.85 - 0.45 * 0.45), 0.38, 0.45],
      N: [Math.sqrt(0.85 * 0.85 - 0.45 * 0.45) / 0.85, 0.0, 0.45 / 0.85],
    },
  ];

  for (const fxCase of fixtures) {
    const fbW = 1280;
    const fbH = 1024;
    const cam = new StudioCamera({
      geoMode: fxCase.geoMode,
      fbW,
      fbH,
      bakedW: 4096,
      bakedH: 4096,
      isClamp: false,
    });
    assert.equal(cam.dist, DEFAULT_CURVED_DIST);
    assert.equal(cam.tanHalfFov, BASE_TAN_HALF_FOV);

    // Project target point P at initial Fit camera (d=2.35) to obtain cursor position
    const initBasis = computeCurvedBasis(cam.yaw, cam.pitch, cam.dist);
    const initProj = projectCurvedPoint(
      fxCase.geoMode, fxCase.P, fxCase.N, initBasis, cam.tanHalfFov, cam.frustumX, cam.frustumY, fbW, fbH, false,
    );
    assert.ok(initProj.visible, `${fxCase.name}: initial point must be visible at d=2.35`);
    const cursorFx = initProj.fx;
    const cursorFy = initProj.fy;
    const cursorFbX = initProj.fbX;
    const cursorFbY = initProj.fbY;

    // Independent verification helper run at every single zoom step
    const verifyStep = (label) => {
      const basis = computeCurvedBasis(cam.yaw, cam.pitch, cam.dist);
      const proj = projectCurvedPoint(
        fxCase.geoMode, fxCase.P, fxCase.N, basis, cam.tanHalfFov, cam.frustumX, cam.frustumY, fbW, fbH, false,
      );
      assert.ok(proj.nearestHit, `${fxCase.name} [${label}]: P lost nearest positive hit (horizon occluded!)`);
      assert.ok(
        proj.dotNV > MIN_CURVED_NDOTV,
        `${fxCase.name} [${label}]: signed dot(N,V)=${proj.dotNV.toFixed(4)} <= ${MIN_CURVED_NDOTV}`,
      );
      const driftPx = Math.hypot(proj.fbX - cursorFbX, proj.fbY - cursorFbY);
      assert.ok(driftPx < 0.5, `${fxCase.name} [${label}]: cursor drift ${driftPx.toFixed(4)} fb px >= 0.5`);

      // Also independently cast the cursor ray and verify it hits P
      const ndcX = (cursorFx * 2.0 - 1.0) * (fbW / fbH);
      const ndcY = cursorFy * 2.0 - 1.0;
      const ray = buildCurvedRay(basis, ndcX, ndcY, cam.tanHalfFov, cam.frustumX, cam.frustumY);
      const hit = intersectCurvedSurface(fxCase.geoMode, ray.ro, ray.rd, false);
      assert.ok(hit.hit, `${fxCase.name} [${label}]: independent cursor ray missed surface`);
      const err3D = Math.hypot(hit.p[0] - fxCase.P[0], hit.p[1] - fxCase.P[1], hit.p[2] - fxCase.P[2]);
      assert.ok(err3D < 1e-4, `${fxCase.name} [${label}]: 3D hit error ${err3D}`);
      return computeCurvedLocalM(
        fxCase.geoMode, hit, basis, cam.tanHalfFov, cam.frustumX, cam.frustumY, fbW, fbH, 4096, 4096, false,
      ).M;
    };

    // Sweep IN: d=2.35 (local M at P) -> 128x in 50 logarithmic steps
    const mStart = verifyStep('init');
    const zStart = Math.log2(mStart);
    const zMax = Math.log2(MAX_ZOOM_CURVED);
    let peakM = 0;
    for (let i = 1; i <= 50; i++) {
      const z = zStart + ((zMax - zStart) * i) / 50;
      cam.setLogZoom(z, cursorFx, cursorFy);
      peakM = verifyStep(`in-${i}`);
    }
    assert.ok(
      Math.abs(peakM - MAX_ZOOM_CURVED) < 0.05,
      `${fxCase.name}: expected exact 128.0x at peak zoom, measured ${peakM.toFixed(4)}x`,
    );

    // Sweep BACK OUT: 128x -> Fit (local M at P) in 50 logarithmic steps
    for (let i = 1; i <= 50; i++) {
      const z = zMax + ((zStart - zMax) * i) / 50;
      cam.setLogZoom(z, cursorFx, cursorFy);
      verifyStep(`out-${i}`);
    }
    assert.ok(Math.abs(cam.dist - DEFAULT_CURVED_DIST) < 0.05, `${fxCase.name}: zoom-out should return near d=2.35, got ${cam.dist}`);
    assert.ok(Math.abs(cam.frustumX) < 1e-3 && Math.abs(cam.frustumY) < 1e-3, `${fxCase.name}: frustum should unwind near (0,0) at Fit, got (${cam.frustumX}, ${cam.frustumY})`);

    // Also verify real wheelZoom single-click smoothness at grazing P (no sudden jump!)
    const mBeforeWheel = verifyStep('pre-wheel');
    cam.wheelZoom(-100, cursorFx, cursorFy, 0.25);
    const mAfterWheel = verifyStep('post-wheel-1');
    const ratio = mAfterWheel / mBeforeWheel;
    assert.ok(Math.abs(ratio - Math.pow(2, 0.25)) < 0.02, `${fxCase.name}: wheel zoom step jumped (${ratio.toFixed(4)}x vs ${Math.pow(2, 0.25).toFixed(4)}x)`);
  }

  // Fallback check: miss ray, pole, or grazing ray cleanly falls back to center without NaN
  const fallbackCam = new StudioCamera({ geoMode: GEO_SPHERE, fbW: 1024, fbH: 1024, bakedW: 4096, bakedH: 4096 });
  fallbackCam.setLogZoom(Math.log2(16), 0.01, 0.01); // corner miss
  assert.ok(Number.isFinite(fallbackCam.M) && Math.abs(fallbackCam.getMeasuredM(0.5, 0.5) - 16.0) < 0.1);
  assert.equal(fallbackCam.frustumX, 0);
  assert.equal(fallbackCam.frustumY, 0);
});

test('3. FrameU 272-byte packing (f32/i32/u32 views), texel anchor clamping, collapsed footprint guard, brush & strokes', () => {
  const cam = new StudioCamera({ geoMode: GEO_CYLINDER, fbW: 1920, fbH: 1080, bakedW: 4096, bakedH: 4096 });
  cam.applyPreset(16);
  const microA = packMicroDetailUniform(S6K_MICRO_DETAIL_DEFAULTS.OFF);
  const microB = packMicroDetailUniform({ ...S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, strength: 1.25 });
  const f32 = cam.packFrameUniforms({
    lightDir: [0.5, 0.7, 0.5],
    live: [0.25, 0.5, 0.1, -0.15],
    viewMode: 11,
    splitX: 0.42,
    splitActive: 1,
    debugMode: 11,
    metaA: [2.5, 19, 4096, 4096],
    metaB: [1.0, 8, 1024, 1024],
    alphaCutoffA: 0.72,
    alphaCutoffB: 0.35,
    anchorCellA: [-7, -13, -1, -2],
    anchorCellB: [-7, 42, 3, -4],
    microA,
    microB,
    seedA: 0xf1234567,
    seedB: 0x89abcdef,
  });
  assert.equal(f32.byteLength, FRAME_U_BYTES);
  assert.equal(FRAME_U_BYTES, 272);
  assert.equal(f32.length, FRAME_U_FLOATS);
  const i32 = new Int32Array(f32.buffer);
  const u32 = new Uint32Array(f32.buffer);

  assert.equal(f32[13], 11);   // viewMode
  assert.ok(Math.abs(f32[7] - 0.72) < 1e-6, `Expected lightDir.w (alphaCutoffA)=0.72, got ${f32[7]}`);
  assert.ok(Math.abs(f32[47] - 0.35) < 1e-6, `Expected anchorFracB.w (alphaCutoffB)=0.35, got ${f32[47]}`);
  assert.equal(f32[14], GEO_CYLINDER);
  assert.ok(Math.abs(f32[15] - (1920 / 1080)) < 1e-5);
  assert.ok(Math.abs(f32[18] - 0.42) < 1e-6); // splitX
  assert.equal(f32[19], 1.0);  // splitActive
  assert.equal(f32[26], 4096); // bakedWA (byte 104)
  assert.equal(f32[30], 1024); // bakedWB (byte 120)
  assert.equal(i32[32], -7);   // anchorCellA.x (byte 128)
  assert.equal(i32[33], -13);  // anchorCellA.y
  assert.equal(i32[40], -7);   // anchorCellB.x (byte 160)
  assert.equal(i32[41], 42);   // anchorCellB.y
  assert.equal(f32[46], 11);   // debugMode (byte 184)
  assert.equal(f32[48], 0);    // microA0.mode === OFF (byte 192)
  assert.equal(f32[56], 1);    // microB0.mode === GRANULAR (byte 224)
  assert.ok(Math.abs(f32[57] - 1.25) < 1e-6); // microB0.strength
  assert.equal(u32[64], 0xf1234567); // seeds.x (byte 256)
  assert.equal(u32[65], 0x89abcdef); // seeds.y (byte 260)

  // computeTexelAnchor: repeating wraps into [0, bakedSize); clamped clamps to [-65536, 65536]
  const repAnc = computeTexelAnchor(128.5001, -37.25, 4096, 4096, false);
  assert.ok(repAnc.cTexX >= 0 && repAnc.cTexX < 4096 && repAnc.cTexY >= 0 && repAnc.cTexY < 4096);
  assert.ok(repAnc.fTexX >= 0 && repAnc.fTexX < 1 && repAnc.fTexY >= 0 && repAnc.fTexY < 1);
  const clampAnc = computeTexelAnchor(-100.0, 100.0, 4096, 4096, true);
  assert.equal(clampAnc.cTexX, -65536);
  assert.equal(clampAnc.cTexY, 65536);

  // Footprint validity guard: collapsed 1D footprint a=(1/8,0), b=(0,0) MUST be rejected cleanly!
  const collapsed = computeFootprintM([1 / (8 * 4096), 0], [0, 0], 4096, 4096);
  assert.equal(collapsed.validFootprint, false);
  const iso = computeFootprintM([1 / (32 * 4096), 0], [0, 1 / (32 * 4096)], 4096, 4096);
  assert.equal(iso.validFootprint, true);
  assert.ok(Math.abs(iso.M - 32.0) < 1e-9);

  // Screen-scaled paint brush & honest 1-texel floor
  const b1 = screenBrushToTexels(24, 1.0);
  assert.equal(b1.radiusTexels, 24.0);
  assert.equal(b1.effectiveCursorPx, 24.0);
  assert.equal(b1.clampedToTexelFloor, false);

  const bDeep = screenBrushToTexels(24, 64.0);
  assert.equal(bDeep.radiusTexels, 1.0);
  assert.equal(bDeep.effectiveCursorPx, 64.0);
  assert.equal(bDeep.clampedToTexelFloor, true);

  // Unwrapped stroke subdivision across tile boundary & long strokes
  const seamSegs = subdivideWrappedStroke({ x: 4095.5, y: 2048 }, { x: 4096.5, y: 2048 }, 256);
  assert.equal(seamSegs.length, 1);
  assert.equal(seamSegs[0].isPoint, false);
  assert.equal(seamSegs[0].x0, 4095.5);
  assert.equal(seamSegs[0].x1, 4096.5);

  const longSegs = subdivideWrappedStroke({ x: 128 * 4096 - 10, y: 100 }, { x: 128 * 4096 + 990, y: 100 }, 256);
  assert.equal(longSegs.length, 4);
  assert.equal(longSegs[0].x0, 128 * 4096 - 10);
  assert.equal(longSegs[longSegs.length - 1].x1, 128 * 4096 + 990);

  // V03: Smooth GGX NDF increases monotonically down to r=0.025 (no 1e-5 collapse below r=0.205)
  const ggxIso = (rgh, ndh) => {
    const a = rgh * rgh;
    const a2 = a * a;
    const ndh2 = ndh * ndh;
    const den = (1.0 - ndh2) + ndh2 * a2;
    return a2 / Math.max(3.14159265 * den * den, 1e-15);
  };
  const rSweep = [0.5, 0.2, 0.1, 0.045, 0.025];
  const dVals = rSweep.map((r) => ggxIso(r, 1.0));
  for (let i = 1; i < dVals.length; i++) {
    assert.ok(dVals[i] > dVals[i - 1], `V03: GGX D(${rSweep[i]})=${dVals[i]} must exceed D(${rSweep[i - 1]})=${dVals[i - 1]}`);
  }
  assert.ok(dVals[dVals.length - 1] > 800000, `V03: GGX D(0.025) expected ~814873, got ${dVals[dVals.length - 1]}`);

  // V04: Orthogonalizing anisotropic tangent frame against perturbed Nw makes s=0 equal isotropic GGX
  const ggxAnisoZeroS = (Nw, H, rgh, T = [1, 0, 0], B = [0, -1, 0], dir2 = [1, 0]) => {
    const a = rgh * rgh;
    const Traw = [T[0] * dir2[0] + B[0] * dir2[1], T[1] * dir2[0] + B[1] * dir2[1], T[2] * dir2[0] + B[2] * dir2[1]];
    const dNT = Nw[0] * Traw[0] + Nw[1] * Traw[1] + Nw[2] * Traw[2];
    const Tproj = [Traw[0] - Nw[0] * dNT, Traw[1] - Nw[1] * dNT, Traw[2] - Nw[2] * dNT];
    const Tlen = Math.hypot(Tproj[0], Tproj[1], Tproj[2]);
    const Tw = [Tproj[0] / Tlen, Tproj[1] / Tlen, Tproj[2] / Tlen];
    const Bw = [
      Nw[1] * Tw[2] - Nw[2] * Tw[1],
      Nw[2] * Tw[0] - Nw[0] * Tw[2],
      Nw[0] * Tw[1] - Nw[1] * Tw[0],
    ];
    const ndh = Math.max(Nw[0] * H[0] + Nw[1] * H[1] + Nw[2] * H[2], 0);
    const toh = Tw[0] * H[0] + Tw[1] * H[1] + Tw[2] * H[2];
    const boh = Bw[0] * H[0] + Bw[1] * H[1] + Bw[2] * H[2];
    const dA = (toh * toh) / (a * a) + (boh * boh) / (a * a) + ndh * ndh;
    return 1.0 / Math.max(3.14159265 * a * a * dA * dA, 1e-12);
  };
  const pertNormals = [
    [0.6, 0.0, 0.8],
    [0.0, 0.6, 0.8],
    [0.48, -0.36, 0.8],
    [0.8, 0.0, 0.6],
  ];
  for (const Nw of pertNormals) {
    const dIso = ggxIso(0.5, 1.0);
    const dAni = ggxAnisoZeroS(Nw, Nw, 0.5);
    assert.ok(Math.abs(dAni - dIso) < 1e-4, `V04: aniso(s=0) ${dAni} must match iso ${dIso} at Nw=[${Nw}]`);
  }
});

test('4. Live Dawn WebGPU probe: RENDER_WGSL + getMicroDetailWgsl() async compile, 272B FrameU GPU i32/u32 readback (-7 & 0xf1234567), Wall 512x & Curved 128x seam (0 B leak)', async (t) => {
  let dawn;
  try {
    dawn = await createDawnDevice();
  } catch (err) {
    if (!process.env.VK_ICD_FILENAMES && /No WebGPU adapter/i.test(String(err?.message || err))) {
      t.skip(`No WebGPU adapter in CPU-only environment (${err.message})`);
      return;
    }
    throw err;
  }
  const { device } = dawn;
  const ledger = new GpuResourceLedger(device);
  const tracked = [];
  const createTex = (desc) => {
    const tex = ledger.createTexture(desc, 'probe');
    tracked.push(tex);
    return tex;
  };
  const createBuf = (desc) => {
    const buf = ledger.createBuffer(desc, 'probe');
    tracked.push(buf);
    return buf;
  };
  const destroyTracked = () => {
    for (const r of tracked) {
      try { r.destroy(); } catch { /* ignore */ }
    }
    tracked.length = 0;
  };

  try {
    // 4a. Extract verbatim RENDER_WGSL_BODY from viewer/index.html + inject getMicroDetailWgsl()
    //     and compile via createRenderPipelineAsync on Dawn!
    const html = readFileSync(path.join(ROOT, 'viewer', 'index.html'), 'utf8');
    const wgslMatch = html.match(/const\s+RENDER_WGSL_BODY\s*=\s*\/\*\s*wgsl\s*\*\/\s*`([\s\S]*?)`;/);
    assert.ok(wgslMatch, 'Could not extract RENDER_WGSL_BODY from viewer/index.html');
    const renderWgsl = `${getMicroDetailWgsl()}\n${wgslMatch[1]}`;

    device.pushErrorScope('validation');
    const studioMod = device.createShaderModule({ label: 'studio-render-wgsl-v66', code: renderWgsl });
    const studioInfo = await studioMod.getCompilationInfo();
    const studioErrs = studioInfo.messages.filter((m) => m.type === 'error');
    assert.equal(studioErrs.length, 0, `RENDER_WGSL compile errors:\n${studioErrs.map((e) => e.message).join('\n')}`);
    const studioPipe = await device.createRenderPipelineAsync({
      label: 'studio-render-pipe-v66',
      layout: 'auto',
      vertex: { module: studioMod, entryPoint: 'vs_main' },
      fragment: { module: studioMod, entryPoint: 'fs_main', targets: [{ format: 'rgba8unorm' }] },
      primitive: { topology: 'triangle-list' },
    });
    const valErr = await device.popErrorScope();
    assert.equal(valErr, null, `RENDER_WGSL pipeline validation error: ${valErr?.message}`);

    // 4b. Real GPU uniform readback of 272B FrameU verifying i32 negative cTex = -7, u32 seed = 0xf1234567 & alphaCutoffA/B!
    const READBACK_WGSL = /* wgsl */ `
struct FrameU {
  viewPos: vec4f,
  lightDir: vec4f,
  live: vec4f,
  opts: vec4f,
  cam: vec4f,
  curvedCam: vec4f,
  metaA: vec4f,
  metaB: vec4f,
  anchorCellA: vec4<i32>,
  anchorFracA: vec4f,
  anchorCellB: vec4<i32>,
  anchorFracB: vec4f,
  microA0: vec4f,
  microA1: vec4f,
  microB0: vec4f,
  microB1: vec4f,
  seeds: vec4<u32>,
};
@group(0) @binding(0) var<uniform> u: FrameU;
@group(0) @binding(1) var<storage, read_write> outWords: array<u32, 10>;

@compute @workgroup_size(1) fn cs_read_frame_u() {
  outWords[0] = bitcast<u32>(u.anchorCellA.x);
  outWords[1] = bitcast<u32>(u.anchorCellA.y);
  outWords[2] = bitcast<u32>(u.anchorCellB.x);
  outWords[3] = bitcast<u32>(u.anchorCellB.y);
  outWords[4] = u.seeds.x;
  outWords[5] = u.seeds.y;
  outWords[6] = bitcast<u32>(u.microB0.y);
  outWords[7] = bitcast<u32>(u.metaA.z);
  outWords[8] = bitcast<u32>(u.lightDir.w);
  outWords[9] = bitcast<u32>(u.anchorFracB.w);
}`;
    const rbPipe = await device.createComputePipelineAsync({
      label: 'frame-u-readback-pipe',
      layout: 'auto',
      compute: { module: device.createShaderModule({ code: READBACK_WGSL }), entryPoint: 'cs_read_frame_u' },
    });
    const rbUniformBuf = createBuf({
      label: 'frame-u-rb-uniform',
      size: FRAME_U_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const rbOutBuf = createBuf({
      label: 'frame-u-rb-storage',
      size: 40,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    const rbReadBuf = createBuf({
      label: 'frame-u-rb-read',
      size: 40,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const rbCam = new StudioCamera({ geoMode: GEO_WALL, fbW: 128, fbH: 128, bakedW: 4096, bakedH: 4096 });
    const rbPacked = rbCam.packFrameUniforms({
      anchorCellA: [-7, -19, -1, 2],
      anchorCellB: [-7, 99, 3, -4],
      alphaCutoffA: 0.72,
      alphaCutoffB: 0.35,
      microB: packMicroDetailUniform({ ...S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, strength: 1.5 }),
      seedA: 0xf1234567,
      seedB: 0xdeadbeef,
    });
    device.queue.writeBuffer(rbUniformBuf, 0, rbPacked.buffer);
    const rbBg = device.createBindGroup({
      layout: rbPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: rbUniformBuf } },
        { binding: 1, resource: { buffer: rbOutBuf } },
      ],
    });
    const rbEnc = device.createCommandEncoder();
    const rbPass = rbEnc.beginComputePass();
    rbPass.setPipeline(rbPipe);
    rbPass.setBindGroup(0, rbBg);
    rbPass.dispatchWorkgroups(1);
    rbPass.end();
    rbEnc.copyBufferToBuffer(rbOutBuf, 0, rbReadBuf, 0, 40);
    device.queue.submit([rbEnc.finish()]);
    await device.queue.onSubmittedWorkDone();
    await rbReadBuf.mapAsync(GPUMapMode.READ);
    const rbBytes = rbReadBuf.getMappedRange().slice(0);
    rbReadBuf.unmap();
    const rbI32 = new Int32Array(rbBytes);
    const rbU32 = new Uint32Array(rbBytes);
    const rbF32 = new Float32Array(rbBytes);
    assert.equal(rbI32[0], -7, `GPU anchorCellA.x must read back -7, got ${rbI32[0]}`);
    assert.equal(rbI32[1], -19, `GPU anchorCellA.y must read back -19, got ${rbI32[1]}`);
    assert.equal(rbI32[2], -7, `GPU anchorCellB.x must read back -7, got ${rbI32[2]}`);
    assert.equal(rbI32[3], 99, `GPU anchorCellB.y must read back 99, got ${rbI32[3]}`);
    assert.equal(rbU32[4], 0xf1234567, `GPU seeds.x must read back 0xf1234567, got 0x${rbU32[4].toString(16)}`);
    assert.equal(rbU32[5], 0xdeadbeef, `GPU seeds.y must read back 0xdeadbeef, got 0x${rbU32[5].toString(16)}`);
    assert.ok(Math.abs(rbF32[6] - 1.5) < 1e-6, `GPU microB0.y strength must read back 1.5, got ${rbF32[6]}`);
    assert.equal(rbF32[7], 4096, `GPU metaA.z bakedWA must read back 4096, got ${rbF32[7]}`);
    assert.ok(Math.abs(rbF32[8] - 0.72) < 1e-6, `GPU lightDir.w alphaCutoffA must read back 0.72, got ${rbF32[8]}`);
    assert.ok(Math.abs(rbF32[9] - 0.35) < 1e-6, `GPU anchorFracB.w alphaCutoffB must read back 0.35, got ${rbF32[9]}`);

    // 4c. Offscreen rgba32float camera math & seam-mip probe using the exact 272B FrameU & analytic dUvDx/dUvDy equations
    const PROBE_WGSL = /* wgsl */ `
struct FrameU {
  viewPos: vec4f,
  lightDir: vec4f,
  live: vec4f,
  opts: vec4f,
  cam: vec4f,
  curvedCam: vec4f,
  metaA: vec4f,
  metaB: vec4f,
  anchorCellA: vec4<i32>,
  anchorFracA: vec4f,
  anchorCellB: vec4<i32>,
  anchorFracB: vec4f,
  microA0: vec4f,
  microA1: vec4f,
  microB0: vec4f,
  microB1: vec4f,
  seeds: vec4<u32>,
};
@group(0) @binding(0) var<uniform> u: FrameU;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var mipTex: texture_2d<f32>;

struct VSOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex fn vs_main(@builtin(vertex_index) vid: u32) -> VSOut {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VSOut;
  o.pos = vec4f(p[vid], 0.0, 1.0);
  o.uv = p[vid] * 0.5 + 0.5;
  return o;
}

@fragment fn fs_probe(in: VSOut) -> @location(0) vec4f {
  let aspect = u.opts.w;
  let ndc = vec2f((in.uv.x * 2.0 - 1.0) * aspect, (in.uv.y * 2.0 - 1.0));
  let geo = i32(round(u.opts.z));

  let wallDeltaUv = vec2f((in.uv.x - 0.5) * aspect, (0.5 - in.uv.y)) * u.opts.x;
  let dWallDx = dpdx(wallDeltaUv);
  let dWallDy = dpdy(wallDeltaUv);
  let invFbH = max(abs(dpdy(in.uv.y)), 1e-6);

  var uv = vec2f(0.0);
  var dUvDx = dWallDx;
  var dUvDy = dWallDy;
  var hit = true;

  if (geo == 1) {
    uv = u.anchorFracA.zw + wallDeltaUv;
  } else {
    let ro = u.viewPos.xyz;
    let tanHalfFov = max(u.viewPos.w, 1e-6);
    let fwd = normalize(-ro);
    let right = normalize(cross(fwd, vec3f(0.0, 1.0, 0.0)));
    let up = cross(right, fwd);
    let D = fwd + right * (ndc.x * tanHalfFov + u.curvedCam.x) + up * (ndc.y * tanHalfFov + u.curvedCam.y);
    let invLen = 1.0 / max(length(D), 1e-6);
    let rd = D * invLen;

    let dStep = 2.0 * tanHalfFov * invFbH;
    let dDdx = right * dStep;
    let dDdy = -up * dStep;
    let drdDx = (dDdx - rd * dot(rd, dDdx)) * invLen;
    let drdDy = (dDdy - rd * dot(rd, dDdy)) * invLen;

    if (geo == 0) {
      let b_t = dot(ro, rd);
      let c_t = dot(ro, ro) - 1.0;
      let disc = b_t * b_t - c_t;
      if (disc < 0.0) { hit = false; }
      else {
        let t = -b_t - sqrt(disc);
        if (t <= 1e-5) { hit = false; }
        else {
          let p = ro + rd * t;
          let N = normalize(p);
          let phi = atan2(N.z, N.x);
          let theta = acos(clamp(N.y, -1.0, 1.0));
          let tile = 2.0;
          uv = vec2f(phi / 6.28318530718 + 0.5, theta / 3.14159265359) * tile;
          let ndr = min(dot(N, rd), -1e-4);
          let dpDx = t * (drdDx - rd * (dot(N, drdDx) / ndr));
          let dpDy = t * (drdDy - rd * (dot(N, drdDy) / ndr));
          let r2 = max(N.x * N.x + N.z * N.z, 1e-6);
          let sinTheta = sqrt(max(1.0 - N.y * N.y, 1e-6));
          dUvDx = vec2f(tile * (N.x * dpDx.z - N.z * dpDx.x) / (6.28318530718 * r2), -tile * dpDx.y / (3.14159265359 * max(sinTheta, 1e-3)));
          dUvDy = vec2f(tile * (N.x * dpDy.z - N.z * dpDy.x) / (6.28318530718 * r2), -tile * dpDy.y / (3.14159265359 * max(sinTheta, 1e-3)));
        }
      }
    } else {
      let a_c = rd.x * rd.x + rd.z * rd.z;
      let b_c = 2.0 * (ro.x * rd.x + ro.z * rd.z);
      let c_c = ro.x * ro.x + ro.z * ro.z - 0.85 * 0.85;
      let disc = b_c * b_c - 4.0 * a_c * c_c;
      if (disc < 0.0) { hit = false; }
      else {
        let t = (-b_c - sqrt(disc)) / max(2.0 * a_c, 1e-5);
        let p = ro + rd * t;
        if (t <= 1e-5 || abs(p.y) > 1.05) { hit = false; }
        else {
          let N = normalize(vec3f(p.x, 0.0, p.z));
          let phi = atan2(N.z, N.x);
          let tile = 2.0;
          uv = vec2f(phi / 6.28318530718 + 0.5, (1.05 - p.y) / 2.1) * tile;
          let ndr = min(dot(N, rd), -1e-4);
          let dpDx = t * (drdDx - rd * (dot(N, drdDx) / ndr));
          let dpDy = t * (drdDy - rd * (dot(N, drdDy) / ndr));
          let dNdx = vec3f(dpDx.x, 0.0, dpDx.z) / 0.85;
          let dNdy = vec3f(dpDy.x, 0.0, dpDy.z) / 0.85;
          let r2 = max(N.x * N.x + N.z * N.z, 1e-6);
          dUvDx = vec2f(tile * (N.x * dNdx.z - N.z * dNdx.x) / (6.28318530718 * r2), -tile * dpDx.y / 2.1);
          dUvDy = vec2f(tile * (N.x * dNdy.z - N.z * dNdy.x) / (6.28318530718 * r2), -tile * dpDy.y / 2.1);
        }
      }
    }
  }

  let mipSample = textureSampleGrad(mipTex, samp, uv, dUvDx, dUvDy);
  if (!hit) { return vec4f(-1.0, 0.0, 0.0, 0.0); }

  let bakedSize = max(u.metaA.zw, vec2f(1.0));
  let aJ = dUvDx * bakedSize;
  let bJ = dUvDy * bakedSize;
  let g00 = dot(aJ, aJ);
  let g11 = dot(bJ, bJ);
  let g01 = dot(aJ, bJ);
  let traceJ = g00 + g11;
  let diffJ = g00 - g11;
  let lambdaMax = 0.5 * (traceJ + sqrt(diffJ * diffJ + 4.0 * g01 * g01));
  let localM = 1.0 / sqrt(max(lambdaMax, 1e-20));
  // Output: (dUvDx.x, dUvDy.y, localM, mipSample.g) — mip0 has g=1.0, higher mips have g=0.0!
  return vec4f(dUvDx.x, dUvDy.y, localM, mipSample.g);
}`;

    const W = 128;
    const H = 128;
    const probeMod = device.createShaderModule({ label: 'probe-wgsl', code: PROBE_WGSL });
    const probePipe = device.createRenderPipeline({
      label: 'probe-pipe',
      layout: 'auto',
      vertex: { module: probeMod, entryPoint: 'vs_main' },
      fragment: { module: probeMod, entryPoint: 'fs_probe', targets: [{ format: 'rgba32float' }] },
      primitive: { topology: 'triangle-list' },
    });

    // Mip-color diagnostic texture (256x256, 9 mips): mip 0 = green (0,255,0,255), mips 1..8 = red (255,0,0,255)
    // Any mip-spike across the longitude seam phi = +-pi causes mipSample.g to drop from 1.0 -> 0.0!
    const mipSize = 256;
    const mipLevels = 9;
    const mipTex = createTex({
      label: 'probe-mip-tex',
      size: [mipSize, mipSize, 1],
      mipLevelCount: mipLevels,
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    for (let lvl = 0; lvl < mipLevels; lvl++) {
      const s = mipSize >> lvl;
      const buf = new Uint8Array(s * s * 4);
      for (let i = 0; i < buf.length; i += 4) {
        buf[i] = lvl === 0 ? 0 : 255;
        buf[i + 1] = lvl === 0 ? 255 : 0;
        buf[i + 2] = 0;
        buf[i + 3] = 255;
      }
      device.queue.writeTexture({ texture: mipTex, mipLevel: lvl }, buf, { bytesPerRow: s * 4 }, [s, s, 1]);
    }

    const samp = device.createSampler({
      magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear',
      addressModeU: 'repeat', addressModeV: 'repeat', maxAnisotropy: 16,
    });
    const uBuf = createBuf({
      label: 'probe-ubuf',
      size: FRAME_U_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const outTex = createTex({
      label: 'probe-out-f32',
      size: [W, H, 1],
      format: 'rgba32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    const bytesPerRow = W * 16; // 2048 (multiple of 256!)
    const readBuf = createBuf({
      label: 'probe-readback',
      size: bytesPerRow * H,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });

    const bg = device.createBindGroup({
      layout: probePipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uBuf } },
        { binding: 1, resource: samp },
        { binding: 2, resource: mipTex.createView() },
      ],
    });

    async function runProbe(f32Uniforms) {
      device.queue.writeBuffer(uBuf, 0, f32Uniforms);
      const enc = device.createCommandEncoder();
      const pass = enc.beginRenderPass({
        colorAttachments: [{
          view: outTex.createView(),
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: 'clear',
          storeOp: 'store',
        }],
      });
      pass.setPipeline(probePipe);
      pass.setBindGroup(0, bg);
      pass.draw(3);
      pass.end();
      enc.copyTextureToBuffer({ texture: outTex }, { buffer: readBuf, bytesPerRow }, [W, H, 1]);
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
      await readBuf.mapAsync(GPUMapMode.READ);
      const copy = new Float32Array(readBuf.getMappedRange().slice(0));
      readBuf.unmap();
      return copy;
    }

    // Case A: Wall at 512x panned to u = 128.5 — 100% of central 16x4 pixels MUST have non-zero dpdx(uv) === 1/(4096*512)!
    const wallCam = new StudioCamera({ geoMode: GEO_WALL, fbW: W, fbH: H, bakedW: 4096, bakedH: 4096, isClamp: false });
    wallCam.centerU = 128.5;
    wallCam.centerV = -37.25;
    wallCam.setLogZoom(Math.log2(512), 0.5, 0.5);
    const wallData = await runProbe(wallCam.packFrameUniforms());
    const expectedStep = 1.0 / (4096 * 512);
    let nonZeroCount = 0;
    for (let y = 62; y < 66; y++) {
      for (let x = 56; x < 72; x++) {
        const idx = (y * W + x) * 4;
        const dUx = wallData[idx];
        const dVy = wallData[idx + 1];
        const localM = wallData[idx + 2];
        assert.ok(dUx > 0, `Wall 512x u=128.5 dpdx collapsed to ${dUx} at (${x},${y})`);
        assert.ok(Math.abs(dUx - expectedStep) / expectedStep < 0.01, `dUx=${dUx} vs expected ${expectedStep}`);
        assert.ok(Math.abs(dVy - expectedStep) / expectedStep < 0.01, `dVy=${dVy} vs expected ${expectedStep}`);
        assert.ok(Math.abs(localM - 512.0) / 512.0 < 0.01, `localM=${localM} vs 512`);
        nonZeroCount++;
      }
    }
    assert.equal(nonZeroCount, 64, '100% of central 16x4 pixels must pass Wall 512x derivative check');

    // Case B & C: Sphere & Cylinder at 128x directly straddling the longitude seam phi = +-pi (yaw = -pi/2 -> N = (-1, 0, 0)!)
    for (const [label, geo] of [['Sphere', GEO_SPHERE], ['Cylinder', GEO_CYLINDER]]) {
      const cCam = new StudioCamera({ geoMode: geo, fbW: W, fbH: H, bakedW: 4096, bakedH: 4096, isClamp: false });
      cCam.yaw = -Math.PI * 0.5;
      cCam.pitch = 0.0;
      cCam.setLogZoom(Math.log2(128), 0.5, 0.5);
      const cData = await runProbe(cCam.packFrameUniforms());

      const y = 64;
      const dUxVals = [];
      for (let x = 56; x < 72; x++) {
        const idx = (y * W + x) * 4;
        const dUx = cData[idx];
        const localM = cData[idx + 2];
        const mipG = cData[idx + 3];
        assert.ok(Number.isFinite(localM) && Math.abs(localM - 128.0) / 128.0 < 0.02, `${label} 128x localM=${localM} at x=${x}`);
        assert.ok(mipG > 0.99, `${label} 128x longitude seam mip spike detected at x=${x}: mipG=${mipG}`);
        dUxVals.push(Math.abs(dUx));
      }
      const med = [...dUxVals].sort((a, b) => a - b)[Math.floor(dUxVals.length / 2)];
      assert.ok(med > 0, `${label} 128x median |dUvDx.x| must be > 0`);
      for (let i = 1; i < dUxVals.length; i++) {
        const relJump = Math.abs(dUxVals[i] - dUxVals[i - 1]) / med;
        assert.ok(relJump < 0.05, `${label} 128x longitude seam derivative jump ${relJump.toFixed(4)} at step ${i}`);
      }
    }

    // 4d. Live Dawn WebGPU pixel-level execution of verbatim viewer/index.html RENDER_WGSL_BODY
    //     covering V02 (split UV unity), V03 (smooth GGX), V04 (orthonormal aniso), V05 (cutoff & subunit emission), & V08 (split/debug/packed2)!
    {
      const SW = 64;
      const SH = 64;
      const sRowBytes = 256; // >= SW * 4, 256B aligned
      const sOutTex = createTex({
        label: 'studio-v71-out',
        size: [SW, SH, 1],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      });
      const sReadBuf = createBuf({
        label: 'studio-v71-read',
        size: sRowBytes * SH,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      const mk1x1 = (label, r, g, b, a) => {
        const tx = createTex({
          label,
          size: [1, 1, 1],
          format: 'rgba8unorm',
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        device.queue.writeTexture({ texture: tx }, new Uint8Array([r, g, b, a]), { bytesPerRow: 4 }, [1, 1, 1]);
        return tx;
      };
      // UV-gradient 64x64 texture for V02 split correspondence check
      const gradTex = createTex({
        label: 'studio-v02-grad',
        size: [64, 64, 1],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      const gradBytes = new Uint8Array(64 * 64 * 4);
      for (let y = 0; y < 64; y++) {
        for (let x = 0; x < 64; x++) {
          const o = (y * 64 + x) * 4;
          gradBytes[o] = Math.round((x / 63) * 255);
          gradBytes[o + 1] = Math.round((y / 63) * 255);
          gradBytes[o + 2] = 64;
          gradBytes[o + 3] = 255;
        }
      }
      device.queue.writeTexture({ texture: gradTex }, gradBytes, { bytesPerRow: 64 * 4 }, [64, 64, 1]);

      const tDefAlb = mk1x1('s-alb', 0, 0, 0, 255);
      const tDefNrm = mk1x1('s-nrm', 128, 128, 255, 255);
      const tDefOrm = mk1x1('s-orm', 255, 128, 0, 255);
      const tDefH = mk1x1('s-h', 128, 128, 128, 255);
      const tDefEmi = mk1x1('s-emi', 0, 0, 0, 255);
      const tDefAni = mk1x1('s-ani', 255, 128, 0, 255); // dir=(1,0), strength=0
      const sampClamp = device.createSampler({
        magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge',
      });

      const renderStudio = async (f32U, slotsA = {}, slotsB = {}) => {
        device.queue.writeBuffer(uBuf, 0, f32U);
        const sBg = device.createBindGroup({
          layout: studioPipe.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: uBuf } },
            { binding: 1, resource: slotsA.samp || samp },
            { binding: 2, resource: (slotsA.t0 || tDefAlb).createView() },
            { binding: 3, resource: (slotsA.t1 || tDefNrm).createView() },
            { binding: 4, resource: (slotsA.t2 || tDefOrm).createView() },
            { binding: 5, resource: (slotsA.t3 || tDefH).createView() },
            { binding: 6, resource: (slotsA.t4 || tDefEmi).createView() },
            { binding: 7, resource: (slotsA.t5 || tDefAni).createView() },
            { binding: 8, resource: slotsB.samp || samp },
            { binding: 9, resource: (slotsB.t0 || tDefAlb).createView() },
            { binding: 10, resource: (slotsB.t1 || tDefNrm).createView() },
            { binding: 11, resource: (slotsB.t2 || tDefOrm).createView() },
            { binding: 12, resource: (slotsB.t3 || tDefH).createView() },
            { binding: 13, resource: (slotsB.t4 || tDefEmi).createView() },
            { binding: 14, resource: (slotsB.t5 || tDefAni).createView() },
          ],
        });
        const enc = device.createCommandEncoder();
        const pass = enc.beginRenderPass({
          colorAttachments: [{
            view: sOutTex.createView(),
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
            loadOp: 'clear',
            storeOp: 'store',
          }],
        });
        pass.setPipeline(studioPipe);
        pass.setBindGroup(0, sBg);
        pass.draw(3);
        pass.end();
        enc.copyTextureToBuffer({ texture: sOutTex }, { buffer: sReadBuf, bytesPerRow: sRowBytes }, [SW, SH, 1]);
        device.queue.submit([enc.finish()]);
        await device.queue.onSubmittedWorkDone();
        await sReadBuf.mapAsync(GPUMapMode.READ);
        const px = new Uint8Array(sReadBuf.getMappedRange().slice(0));
        sReadBuf.unmap();
        return px;
      };
      const pxAt = (buf, x, y) => {
        const o = y * sRowBytes + x * 4;
        return [buf[o], buf[o + 1], buf[o + 2], buf[o + 3]];
      };

      // V02: Split Sphere & Cylinder (Side A clamped flags=8, Side B repeat flags=0) must sample identical UVs across split seam!
      for (const [label, geo] of [['Sphere', GEO_SPHERE], ['Cylinder', GEO_CYLINDER]]) {
        const cam2 = new StudioCamera({ geoMode: geo, fbW: SW, fbH: SH, bakedW: 64, bakedH: 64, isClamp: true });
        const px = await renderStudio(
          cam2.packFrameUniforms({
            viewMode: 1, // BaseColor Albedo
            splitX: 0.5,
            splitActive: 1,
            metaA: [0, 8, 64, 64], // isClamp=1
            metaB: [0, 0, 64, 64], // isClamp=0 (dropped source)
            isClampA: true,
            isClampB: true,
          }),
          { samp: sampClamp, t0: gradTex },
          { samp: sampClamp, t0: gradTex },
        );
        const left = pxAt(px, 31, 32);
        const right = pxAt(px, 32, 32);
        // Adjacent pixels across x=31|32 must stay within a few LSBs (1x scale), NOT jump by 2x UV tiling!
        assert.ok(Math.abs(left[0] - right[0]) <= 8 && Math.abs(left[1] - right[1]) <= 4,
          `V02 (${label}): split seam UV mismatch left=${left} right=${right}`);
      }

      // V03: Smooth GGX highlight monotonicity on Wall with N=V=L=(0,0,1), black albedo, sweeping rgh=[0.5..0.025]
      const wallCam = new StudioCamera({ geoMode: GEO_WALL, fbW: SW, fbH: SH, bakedW: 64, bakedH: 64 });
      const specVals = [];
      for (const rByte of [128, 51, 26, 12, 6]) {
        const ormR = mk1x1(`s-orm-${rByte}`, 255, rByte, 0, 255);
        const px = await renderStudio(
          wallCam.packFrameUniforms({ lightDir: [0, 0, 1], viewMode: 0, metaA: [0, 0, 64, 64] }),
          { t0: tDefAlb, t1: tDefNrm, t2: ormR },
        );
        specVals.push(pxAt(px, 32, 32)[0]);
      }
      for (let i = 1; i < specVals.length; i++) {
        assert.ok(specVals[i] >= specVals[i - 1], `V03 GPU: specular must not dim as roughness drops (${specVals})`);
      }
      assert.ok(specVals[specVals.length - 1] >= 200, `V03 GPU: smooth r=0.025 specular collapsed to ${specVals[specVals.length - 1]}`);

      // V04: Anisotropic GGX with s=0 matches isotropic GGX on perturbed normal Nw = H = (0.6, 0, 0.8)
      const tPertNrm = mk1x1('s-pert-nrm', Math.round((0.6 * 0.5 + 0.5) * 255), 128, Math.round((0.8 * 0.5 + 0.5) * 255), 255);
      const pxIso = await renderStudio(
        wallCam.packFrameUniforms({ lightDir: [0.96, 0, 0.28], viewMode: 0, metaA: [0, 0, 64, 64] }), // L so normalize(L+V) = (0.6,0,0.8) = Nw!
        { t0: tDefAlb, t1: tPertNrm, t2: tDefOrm },
      );
      const pxAni = await renderStudio(
        wallCam.packFrameUniforms({ lightDir: [0.96, 0, 0.28], viewMode: 0, metaA: [0, 4, 64, 64] }), // hasAniso=1, s=0
        { t0: tDefAlb, t1: tPertNrm, t2: tDefOrm, t5: tDefAni },
      );
      const cIso = pxAt(pxIso, 32, 32)[0];
      const cAni = pxAt(pxAni, 32, 32)[0];
      assert.ok(cIso >= 100 && Math.abs(cAni - cIso) <= 2, `V04 GPU: aniso(s=0)=${cAni} must match iso=${cIso} on perturbed Nw=(0.6,0,0.8)`);

      // V05: Custom alphaCutoff=0.7 discards alpha=0.6 to dark checkerboard, while cutoff=0.5 keeps bright albedo;
      //      and subunit emissiveIntensity=0.25 is strictly dimmer than 1.0!
      const tCutAlb = mk1x1('s-cut-alb', 240, 240, 240, Math.round(0.6 * 255));
      const pxCutKeep = await renderStudio(
        wallCam.packFrameUniforms({ lightDir: [0, 0, 1], viewMode: 0, metaA: [0, 1, 64, 64], alphaCutoffA: 0.5 }),
        { t0: tCutAlb, t1: tDefNrm, t2: tDefOrm },
      );
      const pxCutDrop = await renderStudio(
        wallCam.packFrameUniforms({ lightDir: [0, 0, 1], viewMode: 0, metaA: [0, 1, 64, 64], alphaCutoffA: 0.7 }),
        { t0: tCutAlb, t1: tDefNrm, t2: tDefOrm },
      );
      assert.ok(pxAt(pxCutKeep, 32, 32)[0] > 180, `V05 GPU: alpha=0.6 with cutoff=0.5 must render albedo, got ${pxAt(pxCutKeep, 32, 32)[0]}`);
      assert.ok(pxAt(pxCutDrop, 32, 32)[0] < 120, `V05 GPU: alpha=0.6 with cutoff=0.7 must discard to dark checkerboard, got ${pxAt(pxCutDrop, 32, 32)[0]}`);

      const tWhiteEmi = mk1x1('s-white-emi', 255, 255, 255, 255);
      const pxEmiLow = await renderStudio(
        wallCam.packFrameUniforms({ lightDir: [0, 0, -1], viewMode: 0, metaA: [0.25, 2, 64, 64] }),
        { t0: tDefAlb, t1: tDefNrm, t2: tDefOrm, t4: tWhiteEmi },
      );
      const pxEmiOne = await renderStudio(
        wallCam.packFrameUniforms({ lightDir: [0, 0, -1], viewMode: 0, metaA: [1.0, 2, 64, 64] }),
        { t0: tDefAlb, t1: tDefNrm, t2: tDefOrm, t4: tWhiteEmi },
      );
      assert.ok(pxAt(pxEmiLow, 32, 32)[0] < pxAt(pxEmiOne, 32, 32)[0] - 40,
        `V05 GPU: emissiveIntensity=0.25 (${pxAt(pxEmiLow, 32, 32)[0]}) must be strictly dimmer than 1.0 (${pxAt(pxEmiOne, 32, 32)[0]})`);

      // V08: Early-out !hit, Camera Debug (mode=10), A|B split single-side sampling & packed2
      const tRed = mk1x1('s-red', 240, 20, 20, 255);
      const tBlue = mk1x1('s-blue', 20, 20, 240, 255);
      const pxSplit = await renderStudio(
        wallCam.packFrameUniforms({ viewMode: 1, splitX: 0.5, splitActive: 1, metaA: [0, 16, 64, 64], metaB: [0, 16, 64, 64] }),
        { t0: tRed },
        { t0: tBlue },
      );
      assert.ok(pxAt(pxSplit, 16, 32)[0] > 200 && pxAt(pxSplit, 16, 32)[2] < 40, `V08 GPU: Side A must render red, got ${pxAt(pxSplit, 16, 32)}`);
      assert.ok(pxAt(pxSplit, 48, 32)[2] > 200 && pxAt(pxSplit, 48, 32)[0] < 40, `V08 GPU: Side B must render blue, got ${pxAt(pxSplit, 48, 32)}`);

      const pxCamDbg = await renderStudio(
        wallCam.packFrameUniforms({ viewMode: 10, metaA: [0, 0, 64, 64] }),
      );
      assert.equal(pxAt(pxCamDbg, 32, 32)[3], 255, 'V08 GPU: mode == 10 Camera Debug must render cleanly');
    }
  } finally {
    destroyTracked();
    const stats = ledger.snapshot();
    assert.equal(stats.liveBytes, 0, `GPU probe leaked ${stats.liveBytes} bytes`);
    assert.equal(stats.activeHandles, 0, `GPU probe leaked ${stats.activeHandles} handles`);
    device.destroy();
  }
});
