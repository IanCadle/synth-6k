// Synth-6K v6.7 Detail Profiles, Normal-Range, Zero-Drift Mips & Covariant Tangent-Flow Anti-Repeat Test Suite
// Verifies on real Dawn WebGPU hardware:
//  (a) 4-stage directional asymmetric ramp OpenGL test (import -> height -> UV rotate/flow -> TBN shade) +
//      blended-height normal error < 0.5 deg across 90/270/'free'/'flow'/'flow-flip180' (flowStrength=0 & >0)
//      plus seamless wrap continuity around unwrapped hex cell centers.
//  (b) normalRange=0.25 end-to-end 4x quantization accuracy & Toksvig mip invariance
//      (normalRange=1.0 bit-identical to default baseline).
//  (c) FLAG_LINEAR_ALBEDO_MIP zero Jensen drift across ALL mips (0.5000 +/- 0.002).
//  (d) detail-hybrid (scalarScale=1 & 0.5, BC5+BC7 & uncompressed, mips on/off, normalPrecision='16bit')
//      + varying-roughness / constant-normal isolation + non-monotone sebum-collar BC7 Mode-5 rot=1 PSNR check
//      + detail-compact-1tex (detailAlpha='height' & 'ao', BC7 & uncompressed, mips on/off).
//  (e) bakeDetailAtlas + 4-bucket VRAM ledger (residentTextures, retainedScratch, transientPeak,
//      postDisposeLiveBytes === 0, plus exact 2 bpp rg8unorm accounting).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createDawnDevice } from '../src/dawn-device.js';
import {
  GpuResourceLedger,
  Synth6kBaker,
  createGelatinSynth6k,
} from '../src/gelatin-synth6k.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const loadPreset = (rel) => new Uint8Array(readFileSync(path.join(ROOT, rel)));

const READ_TEX_WGSL = /* wgsl */ `
struct ReadCfg { dims: vec4<u32>, };
@group(0) @binding(0) var<uniform> u_r: ReadCfg;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> outBuf: array<vec4<f32>>;

@compute @workgroup_size(8, 8, 1)
fn cs_read_tex(@builtin(global_invocation_id) gid: vec3<u32>) {
  let w = u_r.dims.x;
  let h = u_r.dims.y;
  if (gid.x >= w || gid.y >= h) { return; }
  outBuf[gid.y * w + gid.x] = textureLoad(srcTex, vec2<i32>(i32(gid.x), i32(gid.y)), 0);
}
`;

// Hardware-sample ANY WebGPU texture format (BC5, BC7, RG8, RG16, RGBA16F, RGBA8) via Dawn textureLoad
async function hwDecodeTextureMipF32(device, texture, mip = 0, layer = 0) {
  const w = Math.max(1, texture.width >> mip);
  const h = Math.max(1, texture.height >> mip);
  const mod = device.createShaderModule({ code: READ_TEX_WGSL });
  const pipe = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module: mod, entryPoint: 'cs_read_tex' },
  });
  const byteLen = w * h * 16;
  const uBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const outBuf = device.createBuffer({ size: byteLen, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const readBuf = device.createBuffer({ size: byteLen, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  device.queue.writeBuffer(uBuf, 0, new Uint32Array([w, h, 0, 0]));
  try {
    const view = texture.createView({
      dimension: '2d',
      baseArrayLayer: layer,
      arrayLayerCount: 1,
      baseMipLevel: mip,
      mipLevelCount: 1,
    });
    const bg = device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uBuf } },
        { binding: 1, resource: view },
        { binding: 2, resource: { buffer: outBuf } },
      ],
    });
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(pipe);
    pass.setBindGroup(0, bg);
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8), 1);
    pass.end();
    enc.copyBufferToBuffer(outBuf, 0, readBuf, 0, byteLen);
    device.queue.submit([enc.finish()]);
    await readBuf.mapAsync(GPUMapMode.READ, 0, byteLen);
    const out = new Float32Array(readBuf.getMappedRange(0, byteLen).slice(0));
    readBuf.unmap();
    return { data: out, width: w, height: h };
  } finally {
    uBuf.destroy();
    outBuf.destroy();
    readBuf.destroy();
  }
}

function uploadRgba8Tex(device, rgba, w, h = w, label = 'test-src') {
  const tex = device.createTexture({
    label,
    size: [w, h, 1],
    mipLevelCount: 1,
    format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
  });
  device.queue.writeTexture(
    { texture: tex, mipLevel: 0 },
    rgba,
    { bytesPerRow: w * 4, rowsPerImage: h },
    [w, h, 1],
  );
  return tex;
}

function buildAsymmetricHeightNormalTextures(device, size = 256, {
  kSlope = 0.075,
  normalRange = 1.0,
} = {}) {
  const rgba0 = new Uint8Array(size * size * 4);
  const rgba1 = new Uint8Array(size * size * 4);
  const TWO_PI = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      // Smooth periodic asymmetric multi-wave height field (clearly breaks 90/270 & Y-flip symmetries!)
      const hVal = 0.5
        + 0.16 * Math.sin(TWO_PI * u)
        + 0.11 * Math.cos(TWO_PI * 2 * v + 0.55)
        + 0.08 * Math.sin(TWO_PI * (u + 2 * v) + 0.3);
      const dhDu = 0.16 * TWO_PI * Math.cos(TWO_PI * u)
        + 0.08 * TWO_PI * Math.cos(TWO_PI * (u + 2 * v) + 0.3);
      const dhDv = -0.11 * 2 * TWO_PI * Math.sin(TWO_PI * 2 * v + 0.55)
        + 0.08 * 2 * TWO_PI * Math.cos(TWO_PI * (u + 2 * v) + 0.3);

      // OpenGL Y-up tangent-space normal: n_gl = normalize(-k * dH/du, +k * dH/dv, 1.0)
      const gx = -kSlope * dhDu;
      const gy = +kSlope * dhDv;
      const invLen = 1.0 / Math.hypot(gx, gy, 1.0);
      const nx = gx * invLen;
      const ny = gy * invLen;
      const nxEnc = Math.max(-1, Math.min(1, nx / normalRange));
      const nyEnc = Math.max(-1, Math.min(1, ny / normalRange));

      const idx = (y * size + x) * 4;
      rgba0[idx + 0] = 128;
      rgba0[idx + 1] = 128;
      rgba0[idx + 2] = 128;
      rgba0[idx + 3] = Math.round(0.45 * 255);
      rgba1[idx + 0] = Math.round((0.5 + 0.5 * nxEnc) * 255);
      rgba1[idx + 1] = Math.round((0.5 + 0.5 * nyEnc) * 255);
      rgba1[idx + 2] = 220;
      rgba1[idx + 3] = Math.round(Math.max(0, Math.min(1, hVal)) * 255);
    }
  }
  return {
    tex0: uploadRgba8Tex(device, rgba0, size, size, 'test-ramp-0'),
    tex1: uploadRgba8Tex(device, rgba1, size, size, 'test-ramp-1'),
    rgba0,
    rgba1,
  };
}

function hexCellMaxWeight(u, v, hexScale) {
  const px = u * hexScale;
  const py = v * hexScale;
  const sx = px - 0.5 * py;
  const sy = py;
  const fx = sx - Math.floor(sx);
  const fy = sy - Math.floor(sy);
  const w0 = 1.0 - Math.max(fx, fy);
  const w1 = Math.abs(fx - fy);
  const w2 = Math.min(fx, fy);
  const p0 = w0 * w0 * w0;
  const p1 = w1 * w1 * w1;
  const p2 = w2 * w2 * w2;
  const sum = p0 + p1 + p2;
  return Math.max(p0, p1, p2) / Math.max(sum, 1e-6);
}

function measureBlendedHeightNormalErrorDeg(rgba1, size, {
  kSlope = 0.075,
  normalRange = 1.0,
  hexScale = 4.0,
  uvRepeat = 1.0,
  minDomWeight = 0.985,
  stepPx = 4,
} = {}) {
  const du1 = uvRepeat / size;
  const dv1 = uvRepeat / size;
  const du = stepPx * du1;
  const dv = stepPx * dv1;
  // Linear-regression Savitzky-Golay derivative over [-stepPx..+stepPx] (suppresses 8-bit H quantization noise!)
  let sgDenom = 0;
  for (let k = -stepPx; k <= stepPx; k++) sgDenom += k * k;
  const lightDir = (() => {
    const l = [0.62, 0.48, 0.62];
    const inv = 1 / Math.hypot(l[0], l[1], l[2]);
    return [l[0] * inv, l[1] * inv, l[2] * inv];
  })();
  let sumErr = 0;
  let maxErr = 0;
  let sumShadeDiff = 0;
  let maxShadeDiff = 0;
  let count = 0;
  const H = (x, y) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return rgba1[(wy * size + wx) * 4 + 3] / 255.0;
  };
  for (let y = stepPx + 1; y < size - stepPx - 1; y++) {
    const v = ((y + 0.5) / size) * uvRepeat;
    for (let x = stepPx + 1; x < size - stepPx - 1; x++) {
      const u = ((x + 0.5) / size) * uvRepeat;
      // Check pixel and its finite-diff stencil sit cleanly inside a single dominant hex patch
      if (
        hexCellMaxWeight(u, v, hexScale) < minDomWeight
        || hexCellMaxWeight(u + du, v, hexScale) < minDomWeight
        || hexCellMaxWeight(u - du, v, hexScale) < minDomWeight
        || hexCellMaxWeight(u, v + dv, hexScale) < minDomWeight
        || hexCellMaxWeight(u, v - dv, hexScale) < minDomWeight
      ) continue;

      let numU = 0;
      let numV = 0;
      for (let k = -stepPx; k <= stepPx; k++) {
        if (k === 0) continue;
        // 3-row box average perpendicular to derivative axis cuts 8-bit noise further without biasing smooth wave
        const hU = (H(x + k, y - 1) + 2 * H(x + k, y) + H(x + k, y + 1)) * 0.25;
        const hV = (H(x - 1, y + k) + 2 * H(x, y + k) + H(x + 1, y + k)) * 0.25;
        numU += k * hU;
        numV += k * hV;
      }
      const dHdu = numU / (sgDenom * du1);
      const dHdv = numV / (sgDenom * dv1);
      const hx = -kSlope * dHdu;
      const hy = +kSlope * dHdv;
      const hInv = 1 / Math.hypot(hx, hy, 1.0);
      const hnx = hx * hInv;
      const hny = hy * hInv;
      const hnz = hInv;

      const idx = (y * size + x) * 4;
      const gnx = ((rgba1[idx + 0] / 255.0) * 2.0 - 1.0) * normalRange;
      const gny = ((rgba1[idx + 1] / 255.0) * 2.0 - 1.0) * normalRange;
      const gnz = Math.sqrt(Math.max(1.0 - gnx * gnx - gny * gny, 0.01));
      const gInv = 1 / Math.hypot(gnx, gny, gnz);
      const nx = gnx * gInv;
      const ny = gny * gInv;
      const nz = gnz * gInv;

      const dotVal = Math.max(-1, Math.min(1, nx * hnx + ny * hny + nz * hnz));
      const angDeg = Math.acos(dotVal) * (180 / Math.PI);
      sumErr += angDeg;
      if (angDeg > maxErr) maxErr = angDeg;

      // Stage 4: OpenGL TBN diffuse shade agreement
      const shadeGpu = Math.max(0, nx * lightDir[0] + ny * lightDir[1] + nz * lightDir[2]);
      const shadeH = Math.max(0, hnx * lightDir[0] + hny * lightDir[1] + hnz * lightDir[2]);
      const sDiff = Math.abs(shadeGpu - shadeH);
      sumShadeDiff += sDiff;
      maxShadeDiff = Math.max(maxShadeDiff, sDiff);
      count++;
    }
  }
  return {
    count,
    meanErrDeg: count ? sumErr / count : Infinity,
    maxErrDeg: maxErr,
    meanShadeDiff: count ? sumShadeDiff / count : Infinity,
    maxShadeDiff,
  };
}

function buildFlowFieldData(w, h, angleFn, channels = 2) {
  const data = new Uint8Array(w * h * channels);
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const a = angleFn(u, v);
      const tx = Math.cos(a);
      const ty = Math.sin(a);
      const base = (y * w + x) * channels;
      data[base + 0] = Math.round((0.5 + 0.5 * tx) * 255);
      data[base + 1] = Math.round((0.5 + 0.5 * ty) * 255);
      if (channels === 4) {
        data[base + 2] = 0;
        data[base + 3] = 255;
      }
    }
  }
  return { data, width: w, height: h, channels };
}

function computePsnr(ref, testVals) {
  let mse = 0;
  for (let i = 0; i < ref.length; i++) {
    const d = ref[i] - testVals[i];
    mse += d * d;
  }
  mse /= Math.max(1, ref.length);
  if (mse < 1e-12) return 99.0;
  return 10 * Math.log10(1.0 / mse);
}

let dawn;
let device;

test.before(async () => {
  dawn = await createDawnDevice();
  device = dawn.device;
});

test.after(() => {
  device?.destroy?.();
});

// ============================================================================
// (a) 4-Stage OpenGL Directional Asymmetric Ramp + Covariant Tangent-Flow Anti-Repeat
// ============================================================================
test('a1. 4-stage OpenGL directional asymmetric ramp & blended-height normal error < 0.5 deg across 90/270/free/flow/flow-flip180', async () => {
  const baker = new Synth6kBaker(device);
  const size = 512;
  const kSlope = 0.075;
  const srcFull = buildAsymmetricHeightNormalTextures(device, size, { kSlope, normalRange: 1.0 });
  const srcScaled = buildAsymmetricHeightNormalTextures(device, size, { kSlope, normalRange: 0.25 });

  // Stage 1 -> 2 sanity: raw imported OpenGL normal matches finite-diff of imported height
  // (8-bit H+N quantization floor is ~0.28 deg at normalRange=1.0 and lower at normalRange=0.25)
  const stage1Check = measureBlendedHeightNormalErrorDeg(srcFull.rgba1, size, {
    kSlope, normalRange: 1.0, hexScale: 0.25, minDomWeight: 0.0, stepPx: 4,
  });
  const stage1Scaled = measureBlendedHeightNormalErrorDeg(srcScaled.rgba1, size, {
    kSlope, normalRange: 0.25, hexScale: 0.25, minDomWeight: 0.0, stepPx: 4,
  });
  assert.ok(stage1Check.meanErrDeg < 0.35, `Stage 1->2 import ramp normal error too high: ${stage1Check.meanErrDeg.toFixed(3)} deg`);
  assert.ok(stage1Scaled.meanErrDeg < stage1Check.meanErrDeg, `Expected normalRange=0.25 import error (${stage1Scaled.meanErrDeg.toFixed(3)}) < normalRange=1.0 (${stage1Check.meanErrDeg.toFixed(3)})`);

  const curvedFlow2Ch = buildFlowFieldData(128, 128, (u, v) => 0.65 * Math.sin(Math.PI * 2 * u) + 0.50 * Math.cos(Math.PI * 2 * v), 2);
  const const90Flow = buildFlowFieldData(64, 64, () => Math.PI * 0.5, 4);
  const const270Flow = buildFlowFieldData(64, 64, () => -Math.PI * 0.5, 4);
  const constFlowGpuTex = uploadRgba8Tex(device, const90Flow.data, 64, 64, 'test-flow-gpu');

  const cases = [
    { name: 'none', src: srcFull, nr: 1.0, opts: { rotateMode: 'none', scale: 2.0, seed: 11, heightSharpen: 0.0, contrastPreserve: 0.0 } },
    { name: '90-multi-seed-1', src: srcFull, nr: 1.0, opts: { rotateMode: '90', scale: 2.0, seed: 17, heightSharpen: 0.0, contrastPreserve: 0.0 } },
    { name: '90-multi-seed-2', src: srcFull, nr: 1.0, opts: { rotateMode: '90', scale: 2.0, seed: 99, heightSharpen: 0.0, contrastPreserve: 0.0 } },
    { name: 'flow-const-90-gputex', src: srcFull, nr: 1.0, opts: { rotateMode: 'flow', flowTex: constFlowGpuTex, flowStrength: 1.0, scale: 2.0, seed: 21, heightSharpen: 0.0, contrastPreserve: 0.0 } },
    { name: 'flow-const-270', src: srcFull, nr: 1.0, opts: { rotateMode: 'flow', flowTex: const270Flow, flowStrength: 1.0, scale: 2.0, seed: 23, heightSharpen: 0.0, contrastPreserve: 0.0 } },
    { name: 'free-full', src: srcFull, nr: 1.0, opts: { rotateMode: 'free', scale: 2.0, seed: 31, heightSharpen: 0.0, contrastPreserve: 0.0 } },
    { name: 'free-nr025', src: srcScaled, nr: 0.25, opts: { rotateMode: 'free', normalRange: 0.25, scale: 2.0, seed: 37, heightSharpen: 0.0, contrastPreserve: 0.0 } },
    { name: 'flow-shear-str0', src: srcFull, nr: 1.0, opts: { rotateMode: 'flow', flowTex: curvedFlow2Ch, flowStrength: 0.0, scale: 2.0, seed: 41, heightSharpen: 0.0, contrastPreserve: 0.0 } },
    { name: 'flow-shear-str1', src: srcFull, nr: 1.0, opts: { rotateMode: 'flow', flowTex: curvedFlow2Ch, flowStrength: 1.0, scale: 2.0, seed: 41, heightSharpen: 0.0, contrastPreserve: 0.0 } },
    { name: 'flow-shear-nr025', src: srcScaled, nr: 0.25, opts: { rotateMode: 'flow', flowTex: curvedFlow2Ch, flowStrength: 1.0, normalRange: 0.25, scale: 2.0, seed: 43, heightSharpen: 0.0, contrastPreserve: 0.0 } },
    { name: 'flow-flip180-str0', src: srcFull, nr: 1.0, opts: { rotateMode: 'flow-flip180', flowTex: curvedFlow2Ch, flowStrength: 0.0, scale: 2.0, seed: 47, heightSharpen: 0.0, contrastPreserve: 0.0 } },
    { name: 'flow-flip180-str1', src: srcFull, nr: 1.0, opts: { rotateMode: 'flow-flip180', flowTex: curvedFlow2Ch, flowStrength: 1.0, scale: 2.0, seed: 47, heightSharpen: 0.0, contrastPreserve: 0.0 } },
  ];

  let outStr0 = null;
  let outStr1 = null;
  try {
    for (const c of cases) {
      const res = await baker.applyAntiRepeat(c.src.tex0, c.src.tex1, c.opts);
      const out1 = await res.readRGBA8(1);
      res.destroy();

      if (c.name === 'flow-shear-str0') outStr0 = out1;
      if (c.name === 'flow-shear-str1') outStr1 = out1;

      const stats = measureBlendedHeightNormalErrorDeg(out1, size, {
        kSlope,
        normalRange: c.nr,
        hexScale: c.opts.scale,
        uvRepeat: 1.0,
        minDomWeight: 0.985,
        stepPx: 4,
      });
      assert.ok(stats.count > 1000, `${c.name}: expected > 1000 interior pixels, got ${stats.count}`);
      assert.ok(
        stats.meanErrDeg < 0.5,
        `${c.name}: mean blended-height normal error ${stats.meanErrDeg.toFixed(3)} deg >= 0.5 deg (max=${stats.maxErrDeg.toFixed(3)} deg)`,
      );
      assert.ok(
        stats.meanShadeDiff < 0.01,
        `${c.name}: mean TBN diffuse shade mismatch ${stats.meanShadeDiff.toFixed(4)} >= 0.01 (max=${stats.maxShadeDiff.toFixed(4)})`,
      );
      assert.ok(
        stats.maxShadeDiff < 0.08,
        `${c.name}: max TBN diffuse shade mismatch ${stats.maxShadeDiff.toFixed(4)} >= 0.08`,
      );
    }

    // Verify flowStrength=1.0 genuinely rotates/shears compared to flowStrength=0.0
    let diffSum = 0;
    for (let i = 0; i < outStr0.length; i += 4) {
      diffSum += Math.abs(outStr0[i] - outStr1[i]) + Math.abs(outStr0[i + 1] - outStr1[i + 1]);
    }
    const meanDiff = diffSum / (size * size * 2);
    assert.ok(meanDiff > 3.0, `Expected flowStrength=1.0 to visibly transform normals vs flowStrength=0.0, got meanDiff=${meanDiff.toFixed(3)}`);

    // Verify seamless toroidal wrap continuity across X & Y boundaries for 'free' and 'flow'
    for (const mode of ['free', 'flow', 'flow-flip180']) {
      const ar = await baker.applyAntiRepeat(srcFull.tex0, srcFull.tex1, {
        rotateMode: mode,
        flowTex: curvedFlow2Ch,
        flowStrength: 1.0,
        scale: 4.0,
        uvRepeat: 1.0,
        wrapPeriod: 2,
        seed: 73,
      });
      const out1 = await ar.readRGBA8(1);
      ar.destroy();
      let maxEdgeJumpX = 0;
      let maxEdgeJumpY = 0;
      for (let i = 0; i < size; i++) {
        const lx = (i * size + 0) * 4;
        const rx = (i * size + (size - 1)) * 4;
        const ty = (0 * size + i) * 4;
        const by = ((size - 1) * size + i) * 4;
        maxEdgeJumpX = Math.max(maxEdgeJumpX, Math.abs(out1[lx + 3] - out1[rx + 3]));
        maxEdgeJumpY = Math.max(maxEdgeJumpY, Math.abs(out1[ty + 3] - out1[by + 3]));
      }
      assert.ok(maxEdgeJumpX <= 8, `${mode} seamless X wrap jump ${maxEdgeJumpX} > 8`);
      assert.ok(maxEdgeJumpY <= 8, `${mode} seamless Y wrap jump ${maxEdgeJumpY} > 8`);
    }
  } finally {
    constFlowGpuTex.destroy();
    srcFull.tex0.destroy();
    srcFull.tex1.destroy();
    srcScaled.tex0.destroy();
    srcScaled.tex1.destroy();
    baker.dispose();
  }
});

// ============================================================================
// (b) normalRange=0.25 Quantization Accuracy & Toksvig Mip Invariance
// ============================================================================
test('b1. normalRange=1.0 is bit-identical to default baseline; normalRange=0.25 gives ~4x finer normal precision & Toksvig mip invariance', async () => {
  const baker = new Synth6kBaker(device);
  const preset = loadPreset('presets/blueprint/veined_marble.s6k');

  try {
    // 1. normalRange=1.0 must be 100% bit-identical to omitted default
    const baseDefault = await baker.bakeMaterial(preset, { size: 256, format: 'rgba8', generateMips: true });
    const baseExplicit1 = await baker.bakeMaterial(preset, { size: 256, format: 'rgba8', generateMips: true, normalRange: 1.0 });
    assert.equal(baseDefault.normalRange, 1.0);
    assert.equal(baseExplicit1.normalRange, 1.0);
    for (const mip of [0, 1, 2]) {
      const a0 = await baseDefault.readMipRGBA8(0, mip);
      const b0 = await baseExplicit1.readMipRGBA8(0, mip);
      const a1 = await baseDefault.readMipRGBA8(1, mip);
      const b1 = await baseExplicit1.readMipRGBA8(1, mip);
      assert.deepEqual(a0, b0, `tex0 mip ${mip} differs between omitted normalRange and normalRange=1.0`);
      assert.deepEqual(a1, b1, `tex1 mip ${mip} differs between omitted normalRange and normalRange=1.0`);
    }

    // 2. normalRange=0.25 on real preset agrees on physical normals AND preserves Toksvig roughness across mips
    const mat025 = await baker.bakeMaterial(preset, { size: 256, format: 'rgba8', generateMips: true, normalRange: 0.25 });
    assert.equal(mat025.normalRange, 0.25);

    const n1_m0 = await baseDefault.readMipRGBA8(1, 0);
    const n25_m0 = await mat025.readMipRGBA8(1, 0);
    let inRangeCount = 0;
    let maxPhysDiff = 0;
    let uniqueVals1 = new Set();
    let uniqueVals25 = new Set();
    for (let i = 0; i < n1_m0.length; i += 4) {
      const nx1 = (n1_m0[i] / 255) * 2 - 1;
      const ny1 = (n1_m0[i + 1] / 255) * 2 - 1;
      const nx25 = ((n25_m0[i] / 255) * 2 - 1) * 0.25;
      const ny25 = ((n25_m0[i + 1] / 255) * 2 - 1) * 0.25;
      if (Math.abs(nx1) <= 0.20 && Math.abs(ny1) <= 0.20) {
        inRangeCount++;
        maxPhysDiff = Math.max(maxPhysDiff, Math.abs(nx1 - nx25), Math.abs(ny1 - ny25));
        uniqueVals1.add(n1_m0[i]);
        uniqueVals25.add(n25_m0[i]);
      }
    }
    assert.ok(inRangeCount > 1000, `Expected > 1000 in-range normal texels, got ${inRangeCount}`);
    assert.ok(maxPhysDiff < 0.012, `Physical normal mismatch between normalRange=1.0 and 0.25: ${maxPhysDiff.toFixed(4)}`);
    assert.ok(
      uniqueVals25.size > uniqueVals1.size * 2.0,
      `Expected normalRange=0.25 to use >2x more 8-bit quantization levels (${uniqueVals25.size} vs ${uniqueVals1.size})`,
    );

    // 3. Synthetic gentle normal wave mip invariance: Toksvig roughness at mip 1..3 matches between nr=1.0 and nr=0.25!
    const sz = 128;
    const mkMipInput = (nr) => {
      const a = new Uint8Array(sz * sz * 4);
      const n = new Uint8Array(sz * sz * 4);
      for (let y = 0; y < sz; y++) {
        for (let x = 0; x < sz; x++) {
          const i = (y * sz + x) * 4;
          // High-frequency shallow micro-slopes within [-0.22, +0.22] so Toksvig variance is nonzero!
          const nx = 0.20 * (((x & 1) === 0) ? 1 : -1) * Math.cos(y * 0.2);
          const ny = 0.18 * (((y & 1) === 0) ? 1 : -1) * Math.sin(x * 0.2);
          a[i] = 128; a[i + 1] = 128; a[i + 2] = 128; a[i + 3] = 90;
          n[i] = Math.round((0.5 + 0.5 * (nx / nr)) * 255);
          n[i + 1] = Math.round((0.5 + 0.5 * (ny / nr)) * 255);
          n[i + 2] = 230; n[i + 3] = 128;
        }
      }
      const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
      const t0 = device.createTexture({ size: [sz, sz, 1], mipLevelCount: 4, format: 'rgba8unorm', usage });
      const t1 = device.createTexture({ size: [sz, sz, 1], mipLevelCount: 4, format: 'rgba8unorm', usage });
      device.queue.writeTexture({ texture: t0, mipLevel: 0 }, a, { bytesPerRow: sz * 4, rowsPerImage: sz }, [sz, sz, 1]);
      device.queue.writeTexture({ texture: t1, mipLevel: 0 }, n, { bytesPerRow: sz * 4, rowsPerImage: sz }, [sz, sz, 1]);
      return { t0, t1 };
    };
    const m1 = mkMipInput(1.0);
    const m25 = mkMipInput(0.25);
    await baker.ensureReady();
    baker._beginURingBatch(true);
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    baker._encodeMipChainRGBA8(pass, m1.t0, m1.t1, 0, 0, sz, 0, 3, { normalRange: 1.0, linearAlbedoMips: false });
    baker._encodeMipChainRGBA8(pass, m25.t0, m25.t1, 0, 0, sz, 0, 3, { normalRange: 0.25, linearAlbedoMips: false });
    pass.end();
    baker._flushURing();
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();

    for (let mip = 1; mip <= 3; mip++) {
      const w = sz >> mip;
      const r1 = await baker.readTextureMipRGBA8(m1.t0, mip, w);
      const r25 = await baker.readTextureMipRGBA8(m25.t0, mip, w);
      let meanR1 = 0, meanR25 = 0;
      for (let i = 0; i < r1.length; i += 4) {
        meanR1 += r1[i + 3];
        meanR25 += r25[i + 3];
      }
      meanR1 /= (w * w);
      meanR25 /= (w * w);
      assert.ok(meanR1 > 92, `Expected Toksvig to roughen mip ${mip} above 90, got ${meanR1.toFixed(2)}`);
      assert.ok(
        Math.abs(meanR1 - meanR25) < 1.5,
        `Toksvig roughness mip ${mip} not invariant under normalRange=0.25: ${meanR1.toFixed(2)} vs ${meanR25.toFixed(2)}`,
      );
    }

    m1.t0.destroy(); m1.t1.destroy();
    m25.t0.destroy(); m25.t1.destroy();
    baseDefault.destroy();
    baseExplicit1.destroy();
    mat025.destroy();
  } finally {
    baker.dispose();
  }
});

// ============================================================================
// (c) FLAG_LINEAR_ALBEDO_MIP Zero Jensen Drift Across ALL Mips (0.5000 +/- 0.002)
// ============================================================================
test('c1. FLAG_LINEAR_ALBEDO_MIP eliminates Jensen mip drift across every mip level down to 1x1', async () => {
  const baker = new Synth6kBaker(device);
  const sz = 256;
  const mips = 9; // 256 -> 128 -> ... -> 1
  const a0 = new Uint8Array(sz * sz * 4);
  const n0 = new Uint8Array(sz * sz * 4);
  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      const i = (y * sz + x) * 4;
      // High-variance symmetric pattern centered strictly at 127.5/255 = 0.5000!
      const hi = ((x ^ y) & 1) === 0;
      const v = hi ? 178 : 77; // (178 + 77) / 2 = 127.5 => 0.5000 exact!
      a0[i] = v; a0[i + 1] = v; a0[i + 2] = v; a0[i + 3] = 128;
      n0[i] = 128; n0[i + 1] = 128; n0[i + 2] = 255; n0[i + 3] = 128;
    }
  }
  const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
  const mkPair = () => {
    const t0 = device.createTexture({ size: [sz, sz, 1], mipLevelCount: mips, format: 'rgba8unorm', usage });
    const t1 = device.createTexture({ size: [sz, sz, 1], mipLevelCount: mips, format: 'rgba8unorm', usage });
    device.queue.writeTexture({ texture: t0, mipLevel: 0 }, a0, { bytesPerRow: sz * 4, rowsPerImage: sz }, [sz, sz, 1]);
    device.queue.writeTexture({ texture: t1, mipLevel: 0 }, n0, { bytesPerRow: sz * 4, rowsPerImage: sz }, [sz, sz, 1]);
    return { t0, t1 };
  };
  const srgbPair = mkPair();
  const linPair = mkPair();

  try {
    await baker.ensureReady();
    baker._beginURingBatch(true);
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    baker._encodeMipChainRGBA8(pass, srgbPair.t0, srgbPair.t1, 0, 0, sz, 0, mips - 1, { linearAlbedoMips: false });
    baker._encodeMipChainRGBA8(pass, linPair.t0, linPair.t1, 0, 0, sz, 0, mips - 1, { linearAlbedoMips: true });
    pass.end();
    baker._flushURing();
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();

    for (let m = 1; m < mips; m++) {
      const w = Math.max(1, sz >> m);
      const sBuf = await baker.readTextureMipRGBA8(srgbPair.t0, m, w);
      const lBuf = await baker.readTextureMipRGBA8(linPair.t0, m, w);
      let sMean = 0, lMean = 0;
      for (let i = 0; i < sBuf.length; i += 4) {
        sMean += sBuf[i] / 255.0;
        lMean += lBuf[i] / 255.0;
      }
      sMean /= (w * w);
      lMean /= (w * w);
      // Confirm baseline sRGB-linear indeed has strong upward Jensen drift (> 0.53)
      assert.ok(sMean > 0.53, `Expected sRGB-linear mip ${m} to exhibit Jensen drift > 0.53, got ${sMean.toFixed(4)}`);
      // Confirm FLAG_LINEAR_ALBEDO_MIP has ZERO Jensen drift: stays within 0.5000 +/- 0.002!
      assert.ok(
        Math.abs(lMean - 0.5) <= 0.002,
        `FLAG_LINEAR_ALBEDO_MIP mip ${m} drifted from 0.5000: got ${lMean.toFixed(5)}`,
      );
    }

    // 1024^2 -> 1x1 (11 mips) noisy 0.500-mean texture (exact q.50 ties at every level!)
    // Verifies unbiased +/-0.125 LSB checkerboard tie-breaker prevents -0.125 LSB/mip cascaded drift!
    const sz1k = 1024;
    const mips1k = 11;
    const a1k = new Uint8Array(sz1k * sz1k * 4);
    const n1k = new Uint8Array(sz1k * sz1k * 4);
    let rng = 0x9e3779b9;
    for (let y = 0; y < sz1k; y++) {
      for (let x = 0; x < sz1k; x++) {
        // Paired symmetric noise centered strictly at 127.5/255 = 0.5000 with heavy q.50 half-ties
        rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
        const delta = (rng & 15) - 7; // -7..+8 -> paired via (x^y)&1 for exact 127.5 mean
        const v = (((x ^ y) & 1) === 0) ? (128 + delta) : (127 - delta);
        const i = (y * sz1k + x) * 4;
        a1k[i] = v; a1k[i + 1] = v; a1k[i + 2] = v; a1k[i + 3] = 128;
        n1k[i] = 128; n1k[i + 1] = 128; n1k[i + 2] = 255; n1k[i + 3] = 128;
      }
    }
    const t0_1k = device.createTexture({ size: [sz1k, sz1k, 1], mipLevelCount: mips1k, format: 'rgba8unorm', usage });
    const t1_1k = device.createTexture({ size: [sz1k, sz1k, 1], mipLevelCount: mips1k, format: 'rgba8unorm', usage });
    try {
      device.queue.writeTexture({ texture: t0_1k, mipLevel: 0 }, a1k, { bytesPerRow: sz1k * 4, rowsPerImage: sz1k }, [sz1k, sz1k, 1]);
      device.queue.writeTexture({ texture: t1_1k, mipLevel: 0 }, n1k, { bytesPerRow: sz1k * 4, rowsPerImage: sz1k }, [sz1k, sz1k, 1]);
      baker._beginURingBatch(true);
      const enc1k = device.createCommandEncoder();
      const pass1k = enc1k.beginComputePass();
      baker._encodeMipChainRGBA8(pass1k, t0_1k, t1_1k, 0, 0, sz1k, 0, mips1k - 1, { linearAlbedoMips: true });
      pass1k.end();
      baker._flushURing();
      device.queue.submit([enc1k.finish()]);
      await device.queue.onSubmittedWorkDone();

      for (let m = 1; m < mips1k; m++) {
        const w = Math.max(1, sz1k >> m);
        const buf = await baker.readTextureMipRGBA8(t0_1k, m, w);
        let mean = 0;
        for (let i = 0; i < buf.length; i += 4) mean += buf[i] / 255.0;
        mean /= (w * w);
        assert.ok(
          Math.abs(mean - 0.5) <= 0.0025,
          `1024^2 cascaded mip ${m} (${w}x${w}) drifted from 0.5000: got ${mean.toFixed(5)}`,
        );
      }
    } finally {
      t0_1k.destroy();
      t1_1k.destroy();
    }
  } finally {
    srgbPair.t0.destroy(); srgbPair.t1.destroy();
    linPair.t0.destroy(); linPair.t1.destroy();
    baker.dispose();
  }
});

// ============================================================================
// (d) detail-hybrid, scalarScale=0.5, 16-bit normals, BC7 Mode-5 rot=1 sebum collar, detail-compact-1tex
// ============================================================================
test('d1. detail-hybrid varying-roughness + constant-normal & non-monotone sebum-collar BC7 Mode-5 rot=1 PSNR', async () => {
  const baker = new Synth6kBaker(device);
  const sz = 128;
  await baker.ensureReady();

  // 1. Varying roughness + constant normal + AO + Height + MicroLuma through BC5+BC7 & uncompressed detail-hybrid
  const src0Data = new Uint8Array(sz * sz * 4);
  const src1Data = new Uint8Array(sz * sz * 4);
  const constNxU8 = 158; // ~0.12
  const constNyU8 = 108; // ~-0.08
  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      const i = (y * sz + x) * 4;
      const rgh = 0.15 + 0.70 * ((x + 0.5) / sz);
      const ao = 0.25 + 0.65 * ((y + 0.5) / sz);
      const h = 0.5 + 0.35 * Math.sin((x / sz) * Math.PI * 4) * Math.cos((y / sz) * Math.PI * 4);
      const luma = 0.35 + 0.30 * Math.cos(((x + y) / sz) * Math.PI * 2);
      src0Data[i + 0] = Math.round(luma * 255);
      src0Data[i + 1] = Math.round(luma * 255);
      src0Data[i + 2] = Math.round(luma * 255);
      src0Data[i + 3] = Math.round(rgh * 255);
      src1Data[i + 0] = constNxU8;
      src1Data[i + 1] = constNyU8;
      src1Data[i + 2] = Math.round(ao * 255);
      src1Data[i + 3] = Math.round(h * 255);
    }
  }
  const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
  const work0 = device.createTexture({ size: [sz, sz, 1], mipLevelCount: 2, format: 'rgba8unorm', usage });
  const work1 = device.createTexture({ size: [sz, sz, 1], mipLevelCount: 2, format: 'rgba8unorm', usage });
  device.queue.writeTexture({ texture: work0, mipLevel: 0 }, src0Data, { bytesPerRow: sz * 4, rowsPerImage: sz }, [sz, sz, 1]);
  device.queue.writeTexture({ texture: work1, mipLevel: 0 }, src1Data, { bytesPerRow: sz * 4, rowsPerImage: sz }, [sz, sz, 1]);

  const bcUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
  const normBc5 = device.createTexture({ size: [sz, sz, 1], mipLevelCount: 2, format: 'bc5-rg-unorm', usage: bcUsage });
  const scalBc7Half = device.createTexture({ size: [sz >> 1, sz >> 1, 1], mipLevelCount: 1, format: 'bc7-rgba-unorm', usage: bcUsage });

  try {
    baker._beginURingBatch(true);
    const enc = device.createCommandEncoder();
    const passM = enc.beginComputePass();
    baker._encodeMipChainRGBA8(passM, work0, work1, 0, 0, sz, 0, 1, { linearAlbedoMips: true });
    passM.end();
    // Mip 0: normalTex alone; Mip 1: normalTex[1] + scalarTex[0] (half-res!) paired in ONE dispatch!
    baker._emitDetailWorkMips(enc, work0, work1, {
      startMip: 0, count: 2, baseW: sz, globalMipOffset: 0, qx: 0, qy: 0,
      dstTex0: normBc5, dstTex1: scalBc7Half, dstLayer0: 0, dstLayer1: 0,
      mipCountNormal: 2, mipCountScalar: 1,
      detailOpts: { outputProfile: 'detail-hybrid', scalarScale: 0.5, detailAlpha: 'height', normalPrecision: '8bit', normalRange: 1.0, linearAlbedoMips: true },
      fmt: { isCompressed: true, formatNormal: 'bc5-rg-unorm', formatScalar: 'bc7-rgba-unorm' },
    });
    baker._flushURing();
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();

    const decN = await hwDecodeTextureMipF32(device, normBc5, 0);
    let maxNormErr = 0;
    for (let i = 0; i < decN.data.length; i += 4) {
      maxNormErr = Math.max(
        maxNormErr,
        Math.abs(decN.data[i] - constNxU8 / 255),
        Math.abs(decN.data[i + 1] - constNyU8 / 255),
      );
    }
    assert.ok(maxNormErr < 0.005, `BC5 constant normal had roughness bleed / error ${maxNormErr.toFixed(5)}`);

    const decS = await hwDecodeTextureMipF32(device, scalBc7Half, 0);
    const refWork0Mip1 = await baker.readTextureMipRGBA8(work0, 1, sz >> 1);
    const refWork1Mip1 = await baker.readTextureMipRGBA8(work1, 1, sz >> 1);
    let rghErrSum = 0, aoErrSum = 0, hErrSum = 0, lumaErrSum = 0;
    const nPx = (sz >> 1) * (sz >> 1);
    for (let p = 0; p < nPx; p++) {
      const i = p * 4;
      rghErrSum += Math.abs(decS.data[i + 0] - refWork0Mip1[i + 3] / 255);
      aoErrSum += Math.abs(decS.data[i + 1] - refWork1Mip1[i + 2] / 255);
      hErrSum += Math.abs(decS.data[i + 2] - refWork1Mip1[i + 3] / 255);
      const refLuma = (0.299 * refWork0Mip1[i] + 0.587 * refWork0Mip1[i + 1] + 0.114 * refWork0Mip1[i + 2]) / 255;
      lumaErrSum += Math.abs(decS.data[i + 3] - refLuma);
    }
    assert.ok(rghErrSum / nPx < 0.015, `Half-res scalarTex Roughness MAE too high: ${(rghErrSum / nPx).toFixed(4)}`);
    assert.ok(aoErrSum / nPx < 0.015, `Half-res scalarTex AO MAE too high: ${(aoErrSum / nPx).toFixed(4)}`);
    assert.ok(hErrSum / nPx < 0.015, `Half-res scalarTex Height MAE too high: ${(hErrSum / nPx).toFixed(4)}`);
    assert.ok(lumaErrSum / nPx < 0.015, `Half-res scalarTex MicroLuma MAE too high: ${(lumaErrSum / nPx).toFixed(4)}`);

    // 2. Non-monotone sebum-collar BC7 Mode-5 rot=1 PSNR test (vs Mode-6 only!)
    // Physical pore + sebum-collar block: AO, Height, and MicroLuma correlate strongly along the pore wall,
    // while Roughness has a sharp non-monotone specular sebum rim (drops at collar ring, rises on plateau & core).
    // Rank-1 Mode-6 must sacrifice either Roughness or (AO/Height/Luma); Mode-5 rot=1 isolates R=Roughness cleanly!
    const collar0 = new Uint8Array(sz * sz * 4);
    const collar1 = new Uint8Array(sz * sz * 4);
    const refRgh = new Float32Array(sz * sz);
    const refAll4 = new Float32Array(sz * sz * 4);
    for (let y = 0; y < sz; y++) {
      for (let x = 0; x < sz; x++) {
        const bx = x & 3;
        const by = y & 3;
        const t = (bx + by) / 6.0;
        const ao = 0.08 + 0.88 * t;
        const h = 0.06 + 0.90 * t;
        const luma = 0.12 + 0.78 * t;
        // Non-monotone U-shaped sebum collar: smooth rim at mid-t (bx+by in {2,3,4}), matte at ends (0,1,5,6)
        const s = bx + by;
        const rgh = (s === 2 || s === 3 || s === 4) ? 0.24 : 0.62;
        const idx = (y * sz + x) * 4;
        collar0[idx] = Math.round(luma * 255);
        collar0[idx + 1] = Math.round(luma * 255);
        collar0[idx + 2] = Math.round(luma * 255);
        collar0[idx + 3] = Math.round(rgh * 255);
        collar1[idx] = 128; collar1[idx + 1] = 128;
        collar1[idx + 2] = Math.round(ao * 255);
        collar1[idx + 3] = Math.round(h * 255);
        refRgh[y * sz + x] = collar0[idx + 3] / 255.0;
        refAll4[idx + 0] = collar0[idx + 3] / 255.0;
        refAll4[idx + 1] = collar1[idx + 2] / 255.0;
        refAll4[idx + 2] = collar1[idx + 3] / 255.0;
        refAll4[idx + 3] = collar0[idx + 0] / 255.0;
      }
    }
    const cTex0 = uploadRgba8Tex(device, collar0, sz, sz, 'sebum-0');
    const cTex1 = uploadRgba8Tex(device, collar1, sz, sz, 'sebum-1');
    const outM6 = device.createTexture({ size: [sz, sz, 1], mipLevelCount: 1, format: 'bc7-rgba-unorm', usage: bcUsage });
    const outM5 = device.createTexture({ size: [sz, sz, 1], mipLevelCount: 1, format: 'bc7-rgba-unorm', usage: bcUsage });
    try {
      baker._beginURingBatch(true);
      const encC = device.createCommandEncoder();
      const sv0 = cTex0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
      const sv1 = cTex1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
      baker._encodeBcnUpload(encC, sv0, sv1, null, outM6, { srcW: sz, dstLayer0: null, dstLayer1: 0, detailHybrid: true, enableMode5: false });
      baker._encodeBcnUpload(encC, sv0, sv1, null, outM5, { srcW: sz, dstLayer0: null, dstLayer1: 0, detailHybrid: true, enableMode5: true });
      baker._flushURing();
      device.queue.submit([encC.finish()]);
      await device.queue.onSubmittedWorkDone();

      const decM6 = await hwDecodeTextureMipF32(device, outM6, 0);
      const decM5 = await hwDecodeTextureMipF32(device, outM5, 0);
      const rM6 = new Float32Array(sz * sz);
      const rM5 = new Float32Array(sz * sz);
      for (let p = 0; p < sz * sz; p++) {
        rM6[p] = decM6.data[p * 4];
        rM5[p] = decM5.data[p * 4];
      }
      const psnrR_M6 = computePsnr(refRgh, rM6);
      const psnrR_M5 = computePsnr(refRgh, rM5);
      const psnrAll_M6 = computePsnr(refAll4, decM6.data);
      const psnrAll_M5 = computePsnr(refAll4, decM5.data);
      assert.ok(psnrR_M5 > 40.0, `Expected Mode-5 rot=1 Roughness PSNR > 40 dB on non-monotone collar, got ${psnrR_M5.toFixed(2)} dB`);
      assert.ok(
        psnrR_M5 - psnrR_M6 > 8.0,
        `Expected Mode-5 rot=1 to beat Mode-6 on non-monotone sebum collar Roughness by >8 dB (M5=${psnrR_M5.toFixed(2)} vs M6=${psnrR_M6.toFixed(2)} dB)`,
      );
      assert.ok(
        psnrAll_M5 - psnrAll_M6 > 6.0,
        `Expected Mode-5 rot=1 to beat Mode-6 on joint 4-ch scalar PSNR by >6 dB (M5=${psnrAll_M5.toFixed(2)} vs M6=${psnrAll_M6.toFixed(2)} dB)`,
      );
    } finally {
      cTex0.destroy(); cTex1.destroy(); outM6.destroy(); outM5.destroy();
    }
  } finally {
    work0.destroy(); work1.destroy(); normBc5.destroy(); scalBc7Half.destroy();
    baker.dispose();
  }
});

test('d2. End-to-end bakeMaterial across detail-hybrid (scalarScale=1 & 0.5, BC & uncompressed, mips on/off, 16bit normals) and detail-compact-1tex (height & ao)', async () => {
  const baker = new Synth6kBaker(device);
  const preset = loadPreset('presets/blueprint/pebbles.s6k');

  try {
    // 1. detail-hybrid BC5+BC7 scalarScale=0.5 mips ON and OFF
    for (const generateMips of [true, false]) {
      const m = await baker.bakeMaterial(preset, {
        size: 256,
        outputProfile: 'detail-hybrid',
        compression: 'bc',
        scalarScale: 0.5,
        normalRange: 0.25,
        linearAlbedoMips: true,
        generateMips,
      });
      assert.equal(m.outputProfile, 'detail-hybrid');
      assert.equal(m.compression, 'bc');
      assert.equal(m.formatNormal, 'bc5-rg-unorm');
      assert.equal(m.formatScalar, 'bc7-rgba-unorm');
      assert.equal(m.normalTex.width, 256);
      assert.equal(m.scalarTex.width, 128);
      assert.equal(m.normalTex.mipLevelCount, generateMips ? 9 : 1);
      assert.equal(m.scalarTex.mipLevelCount, generateMips ? 8 : 1);
      assert.equal(m.normalRange, 0.25);
      assert.equal(m.linearAlbedoMips, true);
      const rawN = await m.readMipRawBytes('normal', 0);
      const rawS = await m.readMipRawBytes('scalar', 0);
      assert.equal(rawN.byteLength, (256 / 4) * (256 / 4) * 16);
      assert.equal(rawS.byteLength, (128 / 4) * (128 / 4) * 16);
      // Verify scalarTex mip 0 is non-zero Toksvig-filtered data even when generateMips=false
      const decS = await hwDecodeTextureMipF32(device, m.scalarTex, 0);
      let sumR = 0;
      for (let i = 0; i < decS.data.length; i += 4) sumR += decS.data[i];
      const meanR = sumR / (128 * 128);
      assert.ok(meanR > 0.05 && meanR < 0.99, `detail-hybrid scalarTex mip 0 (generateMips=${generateMips}) mean R out of range: ${meanR}`);
      m.destroy();
    }

    // 2. detail-hybrid uncompressed 8bit (rg8unorm + rgba8unorm) & 16bit (rg16unorm or rgba16float)
    const mUncomp8 = await baker.bakeMaterial(preset, {
      size: 128,
      outputProfile: 'detail-hybrid',
      compression: 'uncompressed',
      scalarScale: 1,
      normalPrecision: '8bit',
      generateMips: true,
    });
    assert.equal(mUncomp8.formatNormal, 'rg8unorm');
    assert.equal(mUncomp8.formatScalar, 'rgba8unorm');
    const rg8Bytes = await mUncomp8.readMipRawBytes('normal', 0);
    assert.equal(rg8Bytes.byteLength, 128 * 128 * 2);
    const rgbaScalar = await mUncomp8.readMipRGBA8('scalar', 0);
    assert.equal(rgbaScalar.byteLength, 128 * 128 * 4);
    mUncomp8.destroy();

    const mUncomp16 = await baker.bakeMaterial(preset, {
      size: 128,
      outputProfile: 'detail-hybrid',
      compression: 'uncompressed',
      scalarScale: 1,
      normalPrecision: '16bit',
      normalRange: 0.25,
      generateMips: true,
    });
    assert.ok(
      mUncomp16.formatNormal === 'rg16unorm' || mUncomp16.formatNormal === 'rgba16float',
      `Expected rg16unorm or rgba16float for 16bit uncompressed normals, got ${mUncomp16.formatNormal}`,
    );
    const dec16 = await hwDecodeTextureMipF32(device, mUncomp16.normalTex, 0);
    let sub8BitCount = 0;
    for (let i = 0; i < dec16.data.length; i += 4) {
      const rx = dec16.data[i] * 255.0;
      if (Math.abs(rx - Math.round(rx)) > 0.08) sub8BitCount++;
    }
    assert.ok(sub8BitCount > 500, `Expected 16bit uncompressed normalTex mip 0 to have true >8-bit values, got only ${sub8BitCount}`);
    mUncomp16.destroy();

    // 3. detail-compact-1tex (height vs ao, BC7 & uncompressed, mips on/off)
    const refPbr = await baker.bakeMaterial(preset, { size: 128, compression: 'uncompressed', generateMips: false });
    const refT0 = await refPbr.readMipRGBA8(0, 0);
    const refT1 = await refPbr.readMipRGBA8(1, 0);

    for (const detailAlpha of ['height', 'ao']) {
      for (const compression of ['bc', 'uncompressed']) {
        for (const generateMips of [true, false]) {
          const c = await baker.bakeMaterial(preset, {
            size: 128,
            outputProfile: 'detail-compact-1tex',
            detailAlpha,
            compression,
            generateMips,
          });
          assert.equal(c.outputProfile, 'detail-compact-1tex');
          assert.equal(c.scalarTex, null);
          assert.equal(c.tex1, null);
          assert.equal(c.compactTex, c.tex0);
          assert.equal(c.normalTex, c.compactTex);
          assert.equal(c.formatCompact, compression === 'bc' ? 'bc7-rgba-unorm' : 'rgba8unorm');
          assert.equal(c.compactTex.mipLevelCount, generateMips ? 8 : 1);

          if (compression === 'uncompressed' && !generateMips) {
            const cBytes = await c.readMipRGBA8('compact', 0);
            let maxDiff = 0;
            for (let i = 0; i < cBytes.length; i += 4) {
              maxDiff = Math.max(
                maxDiff,
                Math.abs(cBytes[i + 0] - refT1[i + 0]), // Nx
                Math.abs(cBytes[i + 1] - refT1[i + 1]), // Ny
                Math.abs(cBytes[i + 2] - refT0[i + 3]), // Roughness
                Math.abs(cBytes[i + 3] - (detailAlpha === 'ao' ? refT1[i + 2] : refT1[i + 3])), // AO or Height
              );
            }
            assert.equal(maxDiff, 0, `Uncompressed detail-compact-1tex (${detailAlpha}) channel mismatch maxDiff=${maxDiff}`);
          } else if (compression === 'bc' && !generateMips) {
            const dec = await hwDecodeTextureMipF32(device, c.compactTex, 0);
            let nxMae = 0, nyMae = 0, rghMae = 0, alphaMae = 0, otherAlphaMae = 0;
            const nPx = 128 * 128;
            for (let p = 0; p < nPx; p++) {
              const i = p * 4;
              nxMae += Math.abs(dec.data[i + 0] - refT1[i + 0] / 255);
              nyMae += Math.abs(dec.data[i + 1] - refT1[i + 1] / 255);
              rghMae += Math.abs(dec.data[i + 2] - refT0[i + 3] / 255);
              const wantCh = (detailAlpha === 'ao' ? refT1[i + 2] : refT1[i + 3]) / 255;
              const otherCh = (detailAlpha === 'ao' ? refT1[i + 3] : refT1[i + 2]) / 255;
              alphaMae += Math.abs(dec.data[i + 3] - wantCh);
              otherAlphaMae += Math.abs(dec.data[i + 3] - otherCh);
            }
            assert.ok(nxMae / nPx < 0.035, `BC7 detail-compact-1tex (${detailAlpha}) Nx MAE=${(nxMae / nPx).toFixed(4)}`);
            assert.ok(nyMae / nPx < 0.035, `BC7 detail-compact-1tex (${detailAlpha}) Ny MAE=${(nyMae / nPx).toFixed(4)}`);
            assert.ok(rghMae / nPx < 0.035, `BC7 detail-compact-1tex (${detailAlpha}) roughness MAE=${(rghMae / nPx).toFixed(4)}`);
            assert.ok(alphaMae / nPx < 0.14, `BC7 detail-compact-1tex (${detailAlpha}) alpha MAE=${(alphaMae / nPx).toFixed(4)}`);
            assert.ok(alphaMae < otherAlphaMae, `BC7 detail-compact-1tex (${detailAlpha}) alpha matched wrong channel (${(alphaMae / nPx).toFixed(4)} vs ${(otherAlphaMae / nPx).toFixed(4)})`);
          }
          c.destroy();
        }
      }
    }
    refPbr.destroy();
  } finally {
    baker.dispose();
  }
});

// ============================================================================
// (e) bakeDetailAtlas + 4-Bucket VRAM Ledger (residentTextures, retainedScratch, transientPeak, postDisposeLiveBytes===0)
// ============================================================================
test('e1. bakeDetailAtlas & 4-bucket VRAM ledger (exact rg8unorm 2 bpp, releaseScratch drop, postDisposeLiveBytes === 0)', async () => {
  const s6k = createGelatinSynth6k(device, { trackVram: true });
  const pMarble = loadPreset('presets/blueprint/veined_marble.s6k');
  const pPebbles = loadPreset('presets/blueprint/pebbles.s6k');
  const pLeather = loadPreset('presets/classic/brown_leather.s6k');

  try {
    // 1. Verify exact 2 bpp rg8unorm accounting in ledger
    const mRg8 = await s6k.bakeMaterial(pMarble, {
      size: 128,
      outputProfile: 'detail-hybrid',
      compression: 'uncompressed',
      normalPrecision: '8bit',
      scalarScale: 1,
      generateMips: false,
    });
    const expectedRg8Bytes = 128 * 128 * 2 + 128 * 128 * 4; // 98,304 B exact!
    assert.equal(mRg8.residentBytes, expectedRg8Bytes);
    const repRg8 = s6k.getMemoryReport();
    assert.equal(repRg8.residentTextures, expectedRg8Bytes, `Ledger rg8unorm accounting mismatch: ${repRg8.residentTextures} vs ${expectedRg8Bytes}`);
    mRg8.destroy();

    // 2. bakeDetailAtlas (detail-hybrid, scalarScale=0.5, 3 layers, BC5+BC7, with flow antiRepeat on slot 2!)
    const flowData = buildFlowFieldData(64, 64, (u, v) => 0.4 * Math.sin(Math.PI * 2 * u + v), 2);
    const atlasHybrid = await s6k.bakeDetailAtlas([
      { preset: pMarble, name: 'slot-0' },
      { preset: pPebbles, name: 'slot-1', normalRange: 0.25 },
      { preset: pLeather, name: 'slot-2', antiRepeat: { rotateMode: 'flow', flowTex: flowData, flowStrength: 0.8, scale: 3.0 } },
    ], {
      size: 256,
      outputProfile: 'detail-hybrid',
      compression: 'bc',
      scalarScale: 0.5,
      normalRange: 0.25,
      linearAlbedoMips: true,
      generateMips: true,
    });
    assert.equal(atlasHybrid.layerCount, 3);
    assert.equal(atlasHybrid.formatNormal, 'bc5-rg-unorm');
    assert.equal(atlasHybrid.formatScalar, 'bc7-rgba-unorm');
    assert.equal(atlasHybrid.normalAtlas.depthOrArrayLayers, 3);
    assert.equal(atlasHybrid.scalarAtlas.depthOrArrayLayers, 3);
    assert.equal(atlasHybrid.normalAtlas.width, 256);
    assert.equal(atlasHybrid.scalarAtlas.width, 128);

    // 3. bakeDetailAtlas (detail-compact-1tex, 2 layers, uncompressed AO alpha)
    const atlasCompact = await s6k.bakeDetailAtlas([
      { preset: pMarble, name: 'compact-0' },
      { preset: pPebbles, name: 'compact-1' },
    ], {
      size: 128,
      outputProfile: 'detail-compact-1tex',
      detailAlpha: 'ao',
      compression: 'uncompressed',
      generateMips: false,
    });
    assert.equal(atlasCompact.layerCount, 2);
    assert.equal(atlasCompact.scalarAtlas, null);
    assert.equal(atlasCompact.compactAtlas.depthOrArrayLayers, 2);

    // 4. Inspect 4-bucket VRAM report on BOTH createGelatinSynth6k() and Synth6kBaker
    const repBefore = s6k.getMemoryReport();
    const repBaker = s6k.baker.getMemoryReport();
    assert.deepEqual(repBefore.residentTextures, repBaker.residentTextures);
    assert.equal(repBefore.residentTextures, atlasHybrid.residentBytes + atlasCompact.residentBytes);
    assert.ok(repBefore.retainedScratch > 0, `Expected non-zero retainedScratch before releaseScratch(), got ${repBefore.retainedScratch}`);
    assert.ok(repBefore.transientPeak >= repBefore.retainedScratch, 'transientPeak must be >= retainedScratch');

    s6k.releaseScratch();
    const repAfterRelease = s6k.getMemoryReport();
    assert.equal(repAfterRelease.residentTextures, repBefore.residentTextures, 'releaseScratch must keep resident textures untouched');
    assert.ok(
      repAfterRelease.retainedScratch < repBefore.retainedScratch,
      `releaseScratch must drop retainedScratch (${repAfterRelease.retainedScratch} vs ${repBefore.retainedScratch})`,
    );

    // Destroy atlases & dispose -> postDisposeLiveBytes === 0 & activeHandles === 0!
    atlasHybrid.dispose();
    atlasCompact.dispose();
    s6k.dispose();
    const repFinal = s6k.getMemoryReport();
    assert.equal(repFinal.residentTextures, 0, `Expected 0 residentTextures after dispose, got ${repFinal.residentTextures}`);
    assert.equal(repFinal.retainedScratch, 0, `Expected 0 retainedScratch after dispose, got ${repFinal.retainedScratch}`);
    assert.equal(repFinal.postDisposeLiveBytes, 0, `Expected postDisposeLiveBytes === 0, got ${repFinal.postDisposeLiveBytes}`);
    assert.equal(repFinal.activeHandles, 0, `Expected 0 activeHandles after dispose, got ${repFinal.activeHandles}`);
    assert.ok(repFinal.transientPeak > 0, 'transientPeak high-water mark must remain recorded after dispose');
  } finally {
    if (!s6k.baker._disposed) s6k.dispose();
  }
});

// ============================================================================
// (f) Patina Ascending Smoothstep Parity (Endpoints, Midpoints & Outside Intervals)
// Verifies 1.0 - smoothstep(0.16, 0.56, h) & 1.0 - smoothstep(0.30, 0.86, ao)
// across cs_apply_living_preview, cs_spot_edit, and promoted cs_spot_edit_multi!
// ============================================================================
test('f1. Patina ascending smoothstep (1 - smoothstep(low, high, x)) matches exact CPU reference at endpoints, midpoints & outside intervals', async () => {
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const smoothstepAsc = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const s2l = (s) => (s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4));
  const l2s = (c) => {
    const v = clamp(c, 0, 1);
    return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(Math.max(v, 1e-7), 1 / 2.4) - 0.055;
  };
  const kmCoating = (rSub, kc, sc, dc) => {
    const d = Math.max(dc, 0);
    if (d <= 1e-5) return rSub.map((v) => clamp(v, 0, 1));
    return [0, 1, 2].map((c) => {
      const S = Math.max(sc[c], 1e-4);
      const a = 1 + Math.max(kc[c], 0) / S;
      const b = Math.sqrt(Math.max(a * a - 1, 1e-8));
      const ex = Math.exp(-2 * b * S * d);
      const om = Math.max(1 - ex, 1e-7);
      const op = 1 + ex;
      const num = (1 - rSub[c] * a) * om + rSub[c] * b * op;
      const den = Math.max((a - rSub[c]) * om + b * op, 1e-6);
      return clamp(num / den, 0, 1);
    });
  };

  const coatKc = [2.6, 1.1, 3.2];
  const coatSc = [0.9, 1.3, 0.7];
  const coatDepth = 1.2;
  const patina = 0.85;
  const baseAlbU8 = [196, 184, 168];
  const baseRghU8 = 110; // ~0.4314

  // Exact height [0.16, 0.56] & AO [0.30, 0.86] test matrix (quantized to u8 so GPU & CPU see identical texels)
  const cases = [
    { name: 'below-both', hU8: Math.round(0.05 * 255), aoU8: Math.round(0.10 * 255) },
    { name: 'lower-endpoints', hU8: Math.round(0.16 * 255), aoU8: Math.round(0.30 * 255) },
    { name: 'h-midpoint-ao-above', hU8: Math.round(0.36 * 255), aoU8: Math.round(0.95 * 255) },
    { name: 'h-above-ao-midpoint', hU8: Math.round(0.80 * 255), aoU8: Math.round(0.58 * 255) },
    { name: 'both-midpoints', hU8: Math.round(0.36 * 255), aoU8: Math.round(0.58 * 255) },
    { name: 'upper-endpoints', hU8: Math.round(0.56 * 255), aoU8: Math.round(0.86 * 255) },
    { name: 'above-both', hU8: Math.round(0.92 * 255), aoU8: Math.round(0.98 * 255) },
  ];

  const evalPatinaRef = (hU8, aoU8, upFactor) => {
    const h = hU8 / 255;
    const ao = aoU8 / 255;
    const crevice = (1 - smoothstepAsc(0.16, 0.56, h)) * 0.65 + (1 - smoothstepAsc(0.30, 0.86, ao)) * 0.85;
    const concav = smoothstepAsc(0.22, 0.85, crevice * upFactor);
    const dCoat = patina * Math.max(coatDepth, 0.5) * concav;
    const linAlb = baseAlbU8.map((v) => s2l(v / 255));
    const coated = kmCoating(linAlb, coatKc, coatSc, dCoat);
    const r0 = clamp(baseRghU8 / 255, 0.045, 0.99);
    const rOut = clamp(r0 + (0.88 - r0) * clamp(dCoat * 0.75, 0, 0.85), 0.045, 0.98);
    return [
      Math.round(l2s(coated[0]) * 255),
      Math.round(l2s(coated[1]) * 255),
      Math.round(l2s(coated[2]) * 255),
      Math.round(rOut * 255),
    ];
  };

  const sz = 64;
  const src0 = new Uint8Array(sz * sz * 4);
  const src1 = new Uint8Array(sz * sz * 4);
  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      const idx = (y * sz + x) * 4;
      const c = cases[x % cases.length];
      src0[idx] = baseAlbU8[0];
      src0[idx + 1] = baseAlbU8[1];
      src0[idx + 2] = baseAlbU8[2];
      src0[idx + 3] = baseRghU8;
      src1[idx] = 128;
      src1[idx + 1] = 128;
      src1[idx + 2] = c.aoU8;
      src1[idx + 3] = c.hU8;
    }
  }

  const baker = new Synth6kBaker(device);
  const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
  const mkPair = () => {
    const t0 = device.createTexture({ size: [sz, sz, 1], mipLevelCount: 1, format: 'rgba8unorm', usage });
    const t1 = device.createTexture({ size: [sz, sz, 1], mipLevelCount: 1, format: 'rgba8unorm', usage });
    device.queue.writeTexture({ texture: t0, mipLevel: 0 }, src0, { bytesPerRow: sz * 4, rowsPerImage: sz }, [sz, sz, 1]);
    device.queue.writeTexture({ texture: t1, mipLevel: 0 }, src1, { bytesPerRow: sz * 4, rowsPerImage: sz }, [sz, sz, 1]);
    return { t0, t1 };
  };

  const liveIn = mkPair();
  const spotSingle = mkPair();
  const spotMulti = mkPair();
  let liveOut = null;

  try {
    // 1. cs_apply_living_preview (worldUpDot = 0.85 => upFactor = 0.50 + 0.50 * 0.85 = 0.925)
    liveOut = await baker.applyLivingPreview(liveIn.t0, liveIn.t1, sz, {
      patina, coatKc, coatSc, coatDepth,
    });
    const livePx = await baker.readTextureMipRGBA8(liveOut.tex0, 0, sz);

    // 2. cs_spot_edit (single segment at center covering full 64x64 with u <= 0.15 -> wetMask == 1.0, worldUpDot = 0.90 -> upFactor = 0.95)
    await baker.applySurfaceEdit(spotSingle.t0, spotSingle.t1, {
      x: 32, y: 32, radius: 220, heightDelta: 0, patina, coatKc, coatSc, coatDepth,
    });
    const singlePx = await baker.readTextureMipRGBA8(spotSingle.t0, 0, sz);

    // 3. cs_spot_edit_multi (2 segments covering center with u <= 0.15 -> wetMask == 1.0, upFactor = 0.95)
    await baker.applySurfaceEdit(spotMulti.t0, spotMulti.t1, {
      segments: [{ ax: 28, ay: 32, bx: 36, by: 32 }, { ax: 32, ay: 28, bx: 32, by: 36 }],
      radius: 220, heightDelta: 0, patina, coatKc, coatSc, coatDepth,
    });
    const multiPx = await baker.readTextureMipRGBA8(spotMulti.t0, 0, sz);

    const row = 32;
    const sampleAt = (buf, ci) => {
      // Sample x = 28 + ci (close to center so u = d / 220 < 0.05 -> wetMask === 1.0 exact!)
      const x = Math.floor(28 / cases.length) * cases.length + ci;
      const off = (row * sz + x) * 4;
      return [buf[off], buf[off + 1], buf[off + 2], buf[off + 3]];
    };

    for (let ci = 0; ci < cases.length; ci++) {
      const c = cases[ci];
      const refLive = evalPatinaRef(c.hU8, c.aoU8, 0.925);
      const refSpot = evalPatinaRef(c.hU8, c.aoU8, 0.95);
      const gotLive = sampleAt(livePx, ci);
      const gotSingle = sampleAt(singlePx, ci);
      const gotMulti = sampleAt(multiPx, ci);

      for (let ch = 0; ch < 4; ch++) {
        assert.ok(
          Math.abs(gotLive[ch] - refLive[ch]) <= 1,
          `livingPreview[${c.name}] ch${ch}: got ${gotLive[ch]} vs ref ${refLive[ch]}`,
        );
        assert.ok(
          Math.abs(gotSingle[ch] - refSpot[ch]) <= 1,
          `spotEdit[${c.name}] ch${ch}: got ${gotSingle[ch]} vs ref ${refSpot[ch]}`,
        );
        assert.ok(
          Math.abs(gotMulti[ch] - refSpot[ch]) <= 1,
          `spotEditMulti[${c.name}] ch${ch}: got ${gotMulti[ch]} vs ref ${refSpot[ch]}`,
        );
        assert.equal(
          gotSingle[ch],
          gotMulti[ch],
          `spotEdit vs spotEditMulti mismatch on ${c.name} ch${ch}: ${gotSingle[ch]} vs ${gotMulti[ch]}`,
        );
      }
    }

    // Explicit monotonic / endpoint sanity assertions:
    // below-both === lower-endpoints (saturated max patina), upper-endpoints === above-both === unchanged base,
    // and midpoints sit strictly between zero and max patina!
    const liveBelow = sampleAt(livePx, 0);
    const liveLoEnd = sampleAt(livePx, 1);
    const liveHMid = sampleAt(livePx, 2);
    const liveAoMid = sampleAt(livePx, 3);
    const liveHiEnd = sampleAt(livePx, 5);
    const liveAbove = sampleAt(livePx, 6);
    assert.deepEqual(liveBelow, liveLoEnd, 'Patina below lower endpoint must match exact lower endpoint');
    assert.deepEqual(liveHiEnd, liveAbove, 'Patina at upper endpoint must match above upper endpoint');
    assert.deepEqual(liveHiEnd, [...baseAlbU8, baseRghU8], 'Patina at upper endpoint must leave surface completely unchanged');
    assert.ok(liveBelow[3] > liveHMid[3] && liveHMid[3] > liveHiEnd[3], `Height midpoint roughness must sit strictly between max (${liveBelow[3]}) and base (${liveHiEnd[3]}), got ${liveHMid[3]}`);
    assert.ok(liveBelow[3] > liveAoMid[3] && liveAoMid[3] > liveHiEnd[3], `AO midpoint roughness must sit strictly between max (${liveBelow[3]}) and base (${liveHiEnd[3]}), got ${liveAoMid[3]}`);
  } finally {
    liveOut?.destroy();
    liveIn.t0.destroy(); liveIn.t1.destroy();
    spotSingle.t0.destroy(); spotSingle.t1.destroy();
    spotMulti.t0.destroy(); spotMulti.t1.destroy();
    baker.dispose();
  }
});
