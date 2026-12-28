// Synth-6K v6.6.0 Procedural Micro-Detail GPU Verification Suite (test/micro-detail-gpu.test.mjs)
// Dawn RTX 3060 + Linux Mesa Lavapipe CI safe (BC7 subtest guarded by supportsBC, 0 skips on core RGBA8).
// Verifies:
//  1. Compute (cs_micro_detail_test) & Fragment (fs_micro_detail_test) exact parity vs evalMicroDetailCpu
//     (incl. k=2 at 32x, negative cTex, wrapped seams, GLAZE/GRANULAR/FIBROUS, steep normal z=0.02).
//  2. Real createRenderPipelineAsync compiling getMicroDetailWgsl() + same-build 0-diff native parity
//     (Off, strength=0, M<=4, Source/raw surfaceMask=0, 0.025 wet puddle floor).
//  3. Non-POT subpixel + full-texel {0, 1/4, 1/2, 3/4} edge-mask phase sweep across {32,45,128,180,256,360,512}x
//     on baked danger_sign (RGBA8 + BC7 when supported) + synthetic H/V/diagonal/1-px strokes (contrast 0.4/0.6/0.8)
//     + cutout alpha & packed2Tex roughness-in-alpha check.
//  4. Normal sign U/V ramp test for BOTH normalYSign = +1.0 AND -1.0 (with flipped base normal).
//  5. Roughness detail (pebbles/pier_wood), zero clipping bias (red_brick), ornate_mosaic glaze < 15% rough stone,
//     curved FIBROUS longitude seam continuity, 8x->128x anchored GRANULAR pit persistence, supersampled aliasing check.
//  6. ALL 4 active negative controls (screen-locked noise, reseeded octave, unfiltered HF aliasing, dead/no-op shader).
//  7. Strict 0 B / 0-handle GPU VRAM leak check.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { S6K_WGSL } from '../src/compiled-wgsl.js';
import { createDawnDevice } from '../src/dawn-device.js';
import { GpuResourceLedger, createGelatinSynth6k } from '../src/gelatin-synth6k.js';
import {
  S6K_MICRO_DETAIL_DEFAULTS,
  S6K_MICRO_DETAIL_MODE,
  evalMicroDetailApplyCpu,
  evalMicroDetailEdgeMaskCpu,
  evalMicroDetailFootprintCpu,
  getMicroDetailWgsl,
  packMicroDetailUniform,
} from '../src/s6k-micro-detail.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const loadPreset = (rel) => new Uint8Array(readFileSync(path.join(ROOT, rel)));

const CASE_BYTES = 13 * 16; // MicroDetailTestCase = 13 x vec4 = 208 bytes
const RESULT_BYTES = 3 * 16; // MicroDetailTestResult = 3 x vec4 = 48 bytes

function packTestCase(tc) {
  const ab = new ArrayBuffer(CASE_BYTES);
  const f32 = new Float32Array(ab);
  const i32 = new Int32Array(ab);
  const u32 = new Uint32Array(ab);

  const p = packMicroDetailUniform(tc.params);
  f32.set(tc.ab, 0);
  f32.set(p.subarray(0, 4), 4);
  f32.set(p.subarray(4, 8), 8);
  f32.set(tc.c0 ?? [0.5, 0.5, 0.5, 0], 12);
  f32.set(tc.cE ?? [0.5, 0.5, 0.5, 0], 16);
  f32.set(tc.cW ?? [0.5, 0.5, 0.5, 0], 20);
  f32.set(tc.cS ?? [0.5, 0.5, 0.5, 0], 24);
  f32.set(tc.cN ?? [0.5, 0.5, 0.5, 0], 28);
  f32.set([...(tc.baseNrmTS ?? [0, 0, 1]), tc.baseRough ?? 0.55], 32);
  f32.set([
    tc.surfaceMask ?? 1.0,
    tc.edgeOverride !== undefined && tc.edgeOverride !== null ? tc.edgeOverride : -1.0,
    tc.normalYSign ?? 1.0,
    tc.outMode ?? 0.0,
  ], 36);
  i32.set([tc.cTex?.[0] ?? 0, tc.cTex?.[1] ?? 0, 0, 0], 40);
  f32.set([tc.fTex?.[0] ?? 0.25, tc.fTex?.[1] ?? 0.75, 0, 0], 44);
  u32.set([tc.bakedSize?.[0] ?? 1024, tc.bakedSize?.[1] ?? 1024, tc.isClamp ?? 0, tc.seed ?? 42], 48);
  return new Uint8Array(ab);
}

async function readRgba32fTex(device, tex, w, h) {
  const bytesPerRow = Math.ceil((w * 16) / 256) * 256;
  const byteLen = bytesPerRow * h;
  const stage = device.createBuffer({
    size: byteLen,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  try {
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer(
      { texture: tex, mipLevel: 0, origin: [0, 0, 0] },
      { buffer: stage, offset: 0, bytesPerRow, rowsPerImage: h },
      [w, h, 1],
    );
    device.queue.submit([enc.finish()]);
    await stage.mapAsync(GPUMapMode.READ, 0, byteLen);
    const raw = new Uint8Array(stage.getMappedRange(0, byteLen));
    const out = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      const rowF32 = new Float32Array(raw.buffer, raw.byteOffset + y * bytesPerRow, w * 4);
      out.set(rowF32, y * w * 4);
    }
    stage.unmap();
    return out;
  } finally {
    stage.destroy();
  }
}

async function readBufferF32(device, srcBuf, byteLen) {
  const stage = device.createBuffer({
    size: byteLen,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  try {
    const enc = device.createCommandEncoder();
    enc.copyBufferToBuffer(srcBuf, 0, stage, 0, byteLen);
    device.queue.submit([enc.finish()]);
    await stage.mapAsync(GPUMapMode.READ, 0, byteLen);
    const out = new Float32Array(stage.getMappedRange(0, byteLen).slice(0));
    stage.unmap();
    return out;
  } finally {
    stage.destroy();
  }
}

function pearsonCorr(a, b) {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma;
    const xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  const den = Math.sqrt(da * db);
  return den > 1e-12 ? num / den : 0;
}

function makeTex2dRgba8(device, w, h, data, label = 'md-test-tex') {
  const tex = device.createTexture({
    label,
    size: [w, h, 1],
    mipLevelCount: 1,
    format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
  });
  device.queue.writeTexture(
    { texture: tex, mipLevel: 0, origin: [0, 0, 0] },
    data,
    { bytesPerRow: w * 4, rowsPerImage: h },
    [w, h, 1],
  );
  return tex;
}

const FULLSCREEN_VS_WGSL = /* wgsl */ `
struct VSOut {
  @builtin(position) pos : vec4<f32>,
  @location(0) uv : vec2<f32>,
};
@vertex fn vs_tri(@builtin(vertex_index) vi : u32) -> VSOut {
  let pts = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  var o : VSOut;
  o.pos = vec4<f32>(pts[vi], 0.0, 1.0);
  o.uv = pts[vi] * 0.5 + 0.5;
  return o;
}
`;

// Reusable GPU probe shader embedding getMicroDetailWgsl() in a real fragment pipeline.
// Outputs two rgba32float targets:
//   loc0 = (outNrmTS.x, outNrmTS.y, outNrmTS.z, outRough)
//   loc1 = (edgeMask, baseRough, baseNrmTS.x, baseNrmTS.y)
function buildTextureProbeWgsl(variant = 'real') {
  const mdLib = getMicroDetailWgsl();
  let applyExpr;
  if (variant === 'real') {
    applyExpr = `
  let fp = s6k_micro_detail_footprint(dTexDx, dTexDy, u.md0, u.md1);
  let res = s6k_micro_detail_apply(
    cTex, fTex, szU, isClamp, seedU,
    fp, baseNrm, baseRgh, surfMask, em, nrmYSign,
    u.md0, u.md1
  );`;
  } else if (variant === 'neg_screen_locked') {
    // Negative Control 1: noise locked to screen fragPos instead of surface texel coords
    applyExpr = `
  let fp = s6k_micro_detail_footprint(dTexDx, dTexDy, u.md0, u.md1);
  let scrCoord = in.pos.xy * 0.125;
  let res = s6k_micro_detail_apply(
    vec2<i32>(floor(scrCoord)), fract(scrCoord), szU, isClamp, seedU,
    fp, baseNrm, baseRgh, surfMask, em, nrmYSign,
    u.md0, u.md1
  );`;
  } else if (variant === 'neg_reseeded_octave') {
    // Negative Control 2: discontinuous octave seed pop at M=16
    applyExpr = `
  let fp = s6k_micro_detail_footprint(dTexDx, dTexDy, u.md0, u.md1);
  let badSeed = seedU ^ (u32(floor(log2(max(fp.x, 1.0)))) * 1597334677u);
  let res = s6k_micro_detail_apply(
    cTex, fTex, szU, isClamp, badSeed,
    fp, baseNrm, baseRgh, surfMask, em, nrmYSign,
    u.md0, u.md1
  );`;
  } else if (variant === 'neg_unfiltered_hf') {
    // Negative Control 3: unfiltered fixed high-frequency band (ignores actual footprint -> aliases under 4x4 SS)
    applyExpr = `
  let fpReal = s6k_micro_detail_footprint(dTexDx, dTexDy, u.md0, u.md1);
  let fpAliased = vec4<f32>(fpReal.x, fpReal.y, 0.0005, fpReal.w); // forces j=8 regardless of M=16
  let res = s6k_micro_detail_apply(
    cTex, fTex, szU, isClamp, seedU,
    fpAliased, baseNrm, baseRgh, surfMask, em, nrmYSign,
    u.md0, u.md1
  );`;
  } else if (variant === 'neg_dead_noop') {
    // Negative Control 4: dead / no-op shader
    applyExpr = `
  let res = vec4<f32>(baseNrm, baseRgh);`;
  } else {
    throw new Error(`Unknown probe variant: ${variant}`);
  }

  return /* wgsl */ `
${FULLSCREEN_VS_WGSL}
${mdLib}

struct ProbeU {
  // grid0: (originTexX, originTexY, stepTexX, stepTexY)
  grid0 : vec4<f32>,
  // grid1: (bakedW, bakedH, magM, isClamp)
  grid1 : vec4<f32>,
  // flags: (seed, surfaceMask, normalYSign, packed2AlphaZero)
  flags : vec4<f32>,
  // overrideBase: (useConstBase (>0.5), baseNx, baseNy, baseRough)
  overrideBase : vec4<f32>,
  // jacobian: (a.x, a.y, b.x, b.y) — if all zero, uses isotropic 1/magM
  jacobian : vec4<f32>,
  md0 : vec4<f32>,
  md1 : vec4<f32>,
};

@group(0) @binding(0) var<uniform> u : ProbeU;
@group(0) @binding(1) var samp : sampler;
@group(0) @binding(2) var t0 : texture_2d<f32>;
@group(0) @binding(3) var t1 : texture_2d<f32>;

struct FSOut {
  @location(0) nrmRgh : vec4<f32>,
  @location(1) diag : vec4<f32>,
};

@fragment fn fs_probe(in : VSOut) -> FSOut {
  let pix = floor(in.pos.xy);
  let texCoord = u.grid0.xy + pix * u.grid0.zw;
  let bakedDim = max(u.grid1.xy, vec2<f32>(1.0));
  let uv = texCoord / bakedDim;
  let invDim = 1.0 / bakedDim;

  let s0 = textureSampleLevel(t0, samp, uv, 0.0);
  let s1 = textureSampleLevel(t1, samp, uv, 0.0);
  let sE = textureSampleLevel(t0, samp, uv + vec2<f32>(invDim.x, 0.0), 0.0);
  let sW = textureSampleLevel(t0, samp, uv - vec2<f32>(invDim.x, 0.0), 0.0);
  let sS = textureSampleLevel(t0, samp, uv + vec2<f32>(0.0, invDim.y), 0.0);
  let sN = textureSampleLevel(t0, samp, uv - vec2<f32>(0.0, invDim.y), 0.0);

  let maskAlpha = u.flags.w > 0.5;
  let c0 = vec4<f32>(s0.rgb, select(s0.a, 0.0, maskAlpha));
  let cE = vec4<f32>(sE.rgb, select(sE.a, 0.0, maskAlpha));
  let cW = vec4<f32>(sW.rgb, select(sW.a, 0.0, maskAlpha));
  let cS = vec4<f32>(sS.rgb, select(sS.a, 0.0, maskAlpha));
  let cN = vec4<f32>(sN.rgb, select(sN.a, 0.0, maskAlpha));
  let em = s6k_micro_detail_edge_mask(c0, cE, cW, cS, cN);

  var baseNrm : vec3<f32>;
  var baseRgh : f32;
  if (u.overrideBase.x > 0.5) {
    let bxy = u.overrideBase.yz;
    baseNrm = normalize(vec3<f32>(bxy, sqrt(max(1.0 - dot(bxy, bxy), 0.0004))));
    baseRgh = u.overrideBase.w;
  } else {
    let nxy = s1.rg * 2.0 - 1.0;
    baseNrm = normalize(vec3<f32>(nxy, sqrt(max(1.0 - dot(nxy, nxy), 0.01))));
    baseRgh = clamp(s0.a, 0.025, 0.98);
  }

  let hasCustomJ = dot(u.jacobian, u.jacobian) > 0.0;
  let invM = 1.0 / max(u.grid1.z, 1e-4);
  let dTexDx = select(vec2<f32>(invM, 0.0), u.jacobian.xy, hasCustomJ);
  let dTexDy = select(vec2<f32>(0.0, invM), u.jacobian.zw, hasCustomJ);

  let cTex = vec2<i32>(floor(texCoord));
  let fTex = fract(texCoord);
  let szU = vec2<u32>(u32(bakedDim.x), u32(bakedDim.y));
  let isClamp = select(0u, 1u, u.grid1.w > 0.5);
  let seedU = u32(max(u.flags.x, 0.0));
  let surfMask = u.flags.y;
  let nrmYSign = u.flags.z;
${applyExpr}
  var o : FSOut;
  o.nrmRgh = res;
  o.diag = vec4<f32>(em, baseRgh, baseNrm.x, baseNrm.y);
  return o;
}
`;
}

async function createProbeRunner(device, variant = 'real') {
  const mod = device.createShaderModule({ code: buildTextureProbeWgsl(variant) });
  const info = await mod.getCompilationInfo?.();
  if (info?.messages) {
    const errs = info.messages.filter((m) => m.type === 'error');
    assert.equal(errs.length, 0, `WGSL compile errors (${variant}): ${errs.map((e) => e.message).join('; ')}`);
  }
  const pipe = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: { module: mod, entryPoint: 'vs_tri' },
    fragment: {
      module: mod,
      entryPoint: 'fs_probe',
      targets: [{ format: 'rgba32float' }, { format: 'rgba32float' }],
    },
    primitive: { topology: 'triangle-list' },
  });
  const samplerRepeat = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
  const samplerClamp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });

  return async function runProbe(tex0, tex1, {
    w = 64,
    h = 64,
    origin = [0.5, 0.5],
    step = [1.0, 1.0],
    magM = 32,
    isClamp = 0,
    seed = 1337,
    surfaceMask = 1.0,
    normalYSign = 1.0,
    packed2AlphaZero = true,
    constBase = null, // { nx, ny, rough }
    jacobian = [0, 0, 0, 0],
    params = S6K_MICRO_DETAIL_DEFAULTS.GRANULAR,
  } = {}) {
    const out0 = device.createTexture({
      size: [w, h, 1],
      format: 'rgba32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    const out1 = device.createTexture({
      size: [w, h, 1],
      format: 'rgba32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    const uBuf = device.createBuffer({
      size: 7 * 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    try {
      const md = packMicroDetailUniform(params);
      const u = new Float32Array(28);
      u.set([origin[0], origin[1], step[0], step[1]], 0);
      u.set([tex0.width, tex0.height, magM, isClamp ? 1.0 : 0.0], 4);
      u.set([seed, surfaceMask, normalYSign, packed2AlphaZero ? 1.0 : 0.0], 8);
      u.set(constBase ? [1.0, constBase.nx, constBase.ny, constBase.rough] : [0.0, 0.0, 0.0, 0.5], 12);
      u.set(jacobian, 16);
      u.set(md.subarray(0, 4), 20);
      u.set(md.subarray(4, 8), 24);
      device.queue.writeBuffer(uBuf, 0, u);

      const bg = device.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uBuf } },
          { binding: 1, resource: isClamp ? samplerClamp : samplerRepeat },
          { binding: 2, resource: tex0.createView({ dimension: '2d', baseArrayLayer: 0, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 }) },
          { binding: 3, resource: tex1.createView({ dimension: '2d', baseArrayLayer: 0, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 }) },
        ],
      });
      const enc = device.createCommandEncoder();
      const pass = enc.beginRenderPass({
        colorAttachments: [
          { view: out0.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } },
          { view: out1.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } },
        ],
      });
      pass.setPipeline(pipe);
      pass.setBindGroup(0, bg);
      pass.draw(3, 1, 0, 0);
      pass.end();
      device.queue.submit([enc.finish()]);

      const [nrmRgh, diag] = await Promise.all([
        readRgba32fTex(device, out0, w, h),
        readRgba32fTex(device, out1, w, h),
      ]);
      return { nrmRgh, diag, w, h };
    } finally {
      uBuf.destroy();
      out0.destroy();
      out1.destroy();
    }
  };
}

test('Micro-Detail GPU Suite (CPU parity, 0-diff native, edge phase sweep, normal signs, materials, 4 negative controls & 0 B leak)', async (t) => {
  const { device, supportsBC, supportsTimestampQuery } = await createDawnDevice();
  const ledger = new GpuResourceLedger(device, { label: 'test-micro-detail-gpu' });
  const s6k = createGelatinSynth6k(device, { ledger });
  let disposed = false;

  try {
    await s6k.ensureReady();
    assert.equal(typeof supportsTimestampQuery, 'boolean', 'createDawnDevice must expose boolean supportsTimestampQuery');

    const runReal = await createProbeRunner(device, 'real');

    // Neutral flat 64x64 RGBA8 texture pair for analytical tests
    const neutral0Data = new Uint8Array(64 * 64 * 4);
    const neutral1Data = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < 64 * 64 * 4; i += 4) {
      neutral0Data[i] = 128; neutral0Data[i + 1] = 128; neutral0Data[i + 2] = 128; neutral0Data[i + 3] = 160;
      neutral1Data[i] = 128; neutral1Data[i + 1] = 128; neutral1Data[i + 2] = 255; neutral1Data[i + 3] = 128;
    }
    const neutralTex0 = makeTex2dRgba8(device, 64, 64, neutral0Data, 'md-neutral-0');
    const neutralTex1 = makeTex2dRgba8(device, 64, 64, neutral1Data, 'md-neutral-1');

    try {
      // =====================================================================
      // 1. Compute (cs_micro_detail_test) & Fragment (fs_micro_detail_test) vs CPU Parity
      // =====================================================================
      await t.test('1. Compute & Fragment Slang entry points match evalMicroDetailCpu across modes, k=2 @ 32x, negative cTex, seams & steep z=0.02', async () => {
        const steepLen = Math.hypot(0.9998, 0.02);
        const steepNrm = [0.9998 / steepLen, 0.0, 0.02 / steepLen];
        const cases = [
          // Mode OFF & M<=4 pass-through
          { label: 'OFF', ab: [1 / 32, 0, 0, 1 / 32], params: S6K_MICRO_DETAIL_DEFAULTS.OFF, cTex: [10, 20], fTex: [0.3, 0.7] },
          { label: 'M=4 gate=0', ab: [1 / 4, 0, 0, 1 / 4], params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, cTex: [10, 20], fTex: [0.3, 0.7] },
          // GRANULAR zoom ladder incl. k=2 exact handoff at 32x and anchor fade at 128..256x
          { label: 'GRANULAR M=8', ab: [1 / 8, 0, 0, 1 / 8], params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, cTex: [17, 29], fTex: [0.42, 0.63] },
          { label: 'GRANULAR M=12', ab: [1 / 12, 0, 0, 1 / 12], params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, cTex: [17, 29], fTex: [0.42, 0.63] },
          { label: 'GRANULAR M=16', ab: [1 / 16, 0, 0, 1 / 16], params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, cTex: [17, 29], fTex: [0.42, 0.63] },
          { label: 'GRANULAR M=32 (k=2)', ab: [1 / 32, 0, 0, 1 / 32], params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, cTex: [17, 29], fTex: [0.42, 0.63] },
          { label: 'GRANULAR M=64', ab: [1 / 64, 0, 0, 1 / 64], params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, cTex: [17, 29], fTex: [0.42, 0.63] },
          { label: 'GRANULAR M=128', ab: [1 / 128, 0, 0, 1 / 128], params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, cTex: [17, 29], fTex: [0.42, 0.63] },
          { label: 'GRANULAR M=192', ab: [1 / 192, 0, 0, 1 / 192], params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, cTex: [17, 29], fTex: [0.42, 0.63] },
          { label: 'GRANULAR M=512', ab: [1 / 512, 0, 0, 1 / 512], params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, cTex: [17, 29], fTex: [0.42, 0.63] },
          // FIBROUS horizontal & vertical + oblique Jacobian
          { label: 'FIBROUS horiz r=4 M=32', ab: [1 / 32, 0, 0, 1 / 32], params: S6K_MICRO_DETAIL_DEFAULTS.FIBROUS, cTex: [51, 88], fTex: [0.15, 0.85] },
          { label: 'FIBROUS vert r=8 oblique', ab: [1 / 24, 1 / 80, -1 / 96, 1 / 48], params: { ...S6K_MICRO_DETAIL_DEFAULTS.FIBROUS, anisoRatio: 8, anisoAngleRad: Math.PI * 0.5 }, cTex: [51, 88], fTex: [0.15, 0.85] },
          // GLAZE low roughness & wet floor
          { label: 'GLAZE low rough 0.08', ab: [1 / 32, 0, 0, 1 / 32], params: S6K_MICRO_DETAIL_DEFAULTS.GLAZE, cTex: [73, 19], fTex: [0.6, 0.2], baseRough: 0.08 },
          { label: 'GLAZE wet floor 0.025', ab: [1 / 32, 0, 0, 1 / 32], params: S6K_MICRO_DETAIL_DEFAULTS.GLAZE, cTex: [73, 19], fTex: [0.6, 0.2], baseRough: 0.025 },
          // Negative cTex (wrapped AND clamped, incl. sh < 0 via FIBROUS r=8 at M=8 -> j=0, sh=-3!)
          { label: 'Neg cTex wrap sh<0', ab: [1 / 8, 0, 0, 1 / 8], params: { ...S6K_MICRO_DETAIL_DEFAULTS.FIBROUS, anisoRatio: 8 }, cTex: [-5, -13], fTex: [0.37, 0.81], bakedSize: [1024, 1024], isClamp: 0 },
          { label: 'Neg cTex clamp sh<0', ab: [1 / 8, 0, 0, 1 / 8], params: { ...S6K_MICRO_DETAIL_DEFAULTS.FIBROUS, anisoRatio: 8 }, cTex: [-5, -13], fTex: [0.37, 0.81], bakedSize: [1024, 1024], isClamp: 1 },
          { label: 'Neg cTex huge wrap', ab: [1 / 64, 0, 0, 1 / 64], params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, cTex: [-528385, -4097], fTex: [0.99, 0.01], bakedSize: [4096, 4096], isClamp: 0 },
          // Wrapped seam equivalence pair (4095 vs -1 vs 128*4096+4095)
          { label: 'Seam 4095', ab: [1 / 32, 0, 0, 1 / 32], params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, cTex: [4095, 2048], fTex: [0.95, 0.5], bakedSize: [4096, 4096], isClamp: 0 },
          { label: 'Seam -1', ab: [1 / 32, 0, 0, 1 / 32], params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, cTex: [-1, 2048], fTex: [0.95, 0.5], bakedSize: [4096, 4096], isClamp: 0 },
          { label: 'Seam tile128+4095', ab: [1 / 32, 0, 0, 1 / 32], params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, cTex: [128 * 4096 + 4095, 2048], fTex: [0.95, 0.5], bakedSize: [4096, 4096], isClamp: 0 },
          // Steep normal z = 0.02 zero-rotation check + non-trivial edge mask
          { label: 'Steep z=0.02', ab: [1 / 32, 0, 0, 1 / 32], params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, cTex: [33, 44], fTex: [0.5, 0.5], baseNrmTS: steepNrm, baseRough: 0.65 },
          { label: 'Edge mask active', ab: [1 / 32, 0, 0, 1 / 32], params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, cTex: [33, 44], fTex: [0.5, 0.5], c0: [0.2, 0.2, 0.2, 0], cE: [0.4, 0.2, 0.2, 0], cW: [0.2, 0.2, 0.2, 0], cS: [0.2, 0.3, 0.2, 0], cN: [0.2, 0.2, 0.2, 0] },
          // Degenerate collapsed footprint (det = 0)
          { label: 'Collapsed det=0', ab: [1 / 32, 0, 1 / 32, 0], params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, cTex: [12, 12], fTex: [0.5, 0.5] },
          // normalYSign = -1.0
          { label: 'normalYSign=-1', ab: [1 / 32, 0, 0, 1 / 32], params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, cTex: [21, 34], fTex: [0.25, 0.75], baseNrmTS: [0.1, -0.2, Math.sqrt(1 - 0.05)], normalYSign: -1.0 },
        ];

        const modMd = device.createShaderModule({ code: S6K_WGSL.MICRO_DETAIL });
        const csPipe = await device.createComputePipelineAsync({
          layout: 'auto',
          compute: { module: modMd, entryPoint: 'cs_micro_detail_test' },
        });

        const metaBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        const inBuf = device.createBuffer({ size: cases.length * CASE_BYTES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
        const outBuf = device.createBuffer({ size: cases.length * RESULT_BYTES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });

        // Also build fragment pipeline using fs_micro_detail_test from S6K_WGSL.MICRO_DETAIL
        const fsPipe = await device.createRenderPipelineAsync({
          layout: 'auto',
          vertex: { module: device.createShaderModule({ code: FULLSCREEN_VS_WGSL }), entryPoint: 'vs_tri' },
          fragment: { module: modMd, entryPoint: 'fs_micro_detail_test', targets: [{ format: 'rgba32float' }] },
          primitive: { topology: 'triangle-list' },
        });
        const fsUBuf = device.createBuffer({ size: CASE_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        const fsTarget = device.createTexture({
          size: [1, 1, 1],
          format: 'rgba32float',
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
        });

        try {
          device.queue.writeBuffer(metaBuf, 0, new Uint32Array([cases.length, 0, 0, 0]));
          const packedAll = new Uint8Array(cases.length * CASE_BYTES);
          for (let i = 0; i < cases.length; i++) {
            packedAll.set(packTestCase(cases[i]), i * CASE_BYTES);
          }
          device.queue.writeBuffer(inBuf, 0, packedAll);

          const csBg = device.createBindGroup({
            layout: csPipe.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: { buffer: metaBuf } },
              { binding: 1, resource: { buffer: inBuf } },
              { binding: 2, resource: { buffer: outBuf } },
            ],
          });
          const enc = device.createCommandEncoder();
          const pass = enc.beginComputePass();
          pass.setPipeline(csPipe);
          pass.setBindGroup(0, csBg);
          pass.dispatchWorkgroups(Math.ceil(cases.length / 64), 1, 1);
          pass.end();
          device.queue.submit([enc.finish()]);
          const gpuOut = await readBufferF32(device, outBuf, cases.length * RESULT_BYTES);

          const seamResults = [];
          for (let i = 0; i < cases.length; i++) {
            const tc = cases[i];
            const packedP = packMicroDetailUniform(tc.params);
            const p0 = packedP.subarray(0, 4);
            const p1 = packedP.subarray(4, 8);
            const cpuFp = evalMicroDetailFootprintCpu([tc.ab[0], tc.ab[1]], [tc.ab[2], tc.ab[3]], p0, p1);
            const cpuEm = evalMicroDetailEdgeMaskCpu(
              tc.c0 ?? [0.5, 0.5, 0.5, 0],
              tc.cE ?? [0.5, 0.5, 0.5, 0],
              tc.cW ?? [0.5, 0.5, 0.5, 0],
              tc.cS ?? [0.5, 0.5, 0.5, 0],
              tc.cN ?? [0.5, 0.5, 0.5, 0],
            );
            const effEm = tc.edgeOverride !== undefined && tc.edgeOverride !== null ? tc.edgeOverride : cpuEm;
            const cpuApp = evalMicroDetailApplyCpu(
              tc.cTex ?? [0, 0],
              tc.fTex ?? [0.25, 0.75],
              tc.bakedSize ?? [1024, 1024],
              tc.isClamp ?? 0,
              tc.seed ?? 42,
              cpuFp.vec4,
              tc.baseNrmTS ?? [0, 0, 1],
              tc.baseRough ?? 0.55,
              tc.surfaceMask ?? 1.0,
              effEm,
              tc.normalYSign ?? 1.0,
              p0,
              p1,
            );

            const base = i * 12;
            const gFp = gpuOut.subarray(base, base + 4);
            const gNr = gpuOut.subarray(base + 4, base + 8);
            const gEm = gpuOut[base + 8];

            for (let k = 0; k < 4; k++) {
              const tolFp = k === 0 ? 1e-3 : 1e-5;
              assert.ok(Math.abs(gFp[k] - cpuFp.vec4[k]) <= tolFp, `[CS ${tc.label}] fp[${k}] gpu=${gFp[k]} vs cpu=${cpuFp.vec4[k]}`);
              assert.ok(Math.abs(gNr[k] - cpuApp.vec4[k]) <= 2e-4, `[CS ${tc.label}] nrmRgh[${k}] gpu=${gNr[k]} vs cpu=${cpuApp.vec4[k]}`);
            }
            assert.ok(Math.abs(gEm - cpuEm) <= 1e-5, `[CS ${tc.label}] edgeMask gpu=${gEm} vs cpu=${cpuEm}`);

            if (tc.label.startsWith('Seam ')) seamResults.push(Array.from(gNr));
            if (tc.label === 'Steep z=0.02') {
              // Steep normal z=0.02 must preserve z > 0.015 and near-zero angular rotation (< 1.5 deg)
              assert.ok(gNr[2] > 0.015, `Steep normal z collapsed: ${gNr[2]}`);
              const dotN = gNr[0] * steepNrm[0] + gNr[1] * steepNrm[1] + gNr[2] * steepNrm[2];
              assert.ok(dotN > 0.9995, `Steep normal rotated excessively: dot=${dotN}`);
            }
            if (tc.label === 'GLAZE wet floor 0.025') {
              assert.ok(Math.abs(gNr[3] - 0.025) <= 1e-6, `GLAZE must preserve exact 0.025 wet floor, got ${gNr[3]}`);
            }
          }

          // Wrapped seam equivalence: 4095, -1, and 128*4096+4095 must be identical!
          for (let s = 1; s < seamResults.length; s++) {
            for (let k = 0; k < 4; k++) {
              assert.ok(Math.abs(seamResults[s][k] - seamResults[0][k]) <= 1e-6, `Seam wrap mismatch [${s}][${k}]: ${seamResults[s][k]} vs ${seamResults[0][k]}`);
            }
          }

          // Verify fragment entry point fs_micro_detail_test across key vectors (nrmRgh, fp, edgeMask)
          const fsBg = device.createBindGroup({
            layout: fsPipe.getBindGroupLayout(0),
            entries: [{ binding: 3, resource: { buffer: fsUBuf } }],
          });
          const fsSubset = [cases[5], cases[11], cases[14], cases[20], cases[21]]; // k=2 @ 32x, FIBROUS vert, neg cTex, steep z=0.02, edge mask
          for (const tc of fsSubset) {
            const idx = cases.indexOf(tc);
            const base = idx * 12;
            for (const outMode of [0, 1, 2]) {
              device.queue.writeBuffer(fsUBuf, 0, packTestCase({ ...tc, outMode }));
              const enc = device.createCommandEncoder();
              const pass = enc.beginRenderPass({
                colorAttachments: [{ view: fsTarget.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }],
              });
              pass.setPipeline(fsPipe);
              pass.setBindGroup(0, fsBg);
              pass.draw(3, 1, 0, 0);
              pass.end();
              device.queue.submit([enc.finish()]);
              const px = await readRgba32fTex(device, fsTarget, 1, 1);
              if (outMode === 0) {
                for (let k = 0; k < 4; k++) {
                  assert.ok(Math.abs(px[k] - gpuOut[base + 4 + k]) <= 1e-5, `[FS vs CS ${tc.label}] nrmRgh[${k}] fs=${px[k]} cs=${gpuOut[base + 4 + k]}`);
                }
              } else if (outMode === 1) {
                for (let k = 0; k < 4; k++) {
                  assert.ok(Math.abs(px[k] - gpuOut[base + k]) <= 1e-5, `[FS vs CS ${tc.label}] fp[${k}] fs=${px[k]} cs=${gpuOut[base + k]}`);
                }
              } else {
                assert.ok(Math.abs(px[0] - gpuOut[base + 8]) <= 1e-5, `[FS vs CS ${tc.label}] edgeMask fs=${px[0]} cs=${gpuOut[base + 8]}`);
              }
            }
          }
        } finally {
          fsTarget.destroy();
          fsUBuf.destroy();
          metaBuf.destroy();
          inBuf.destroy();
          outBuf.destroy();
        }
      });

      // =====================================================================
      // 2. Same-Build 0-Diff Native Parity (Off, strength=0, M<=4, Source/raw, 0.025 wet floor)
      // =====================================================================
      await t.test('2. Real getMicroDetailWgsl() fragment pipeline produces exact 0-diff native parity on Off/strength=0/M<=4/Source/wet-0.025', async () => {
        const base = { nx: 0.18, ny: -0.22, rough: 0.62 };
        const nz = Math.sqrt(1 - base.nx * base.nx - base.ny * base.ny);
        const ref = await runReal(neutralTex0, neutralTex1, {
          w: 32, h: 32, magM: 32, constBase: base, params: S6K_MICRO_DETAIL_DEFAULTS.OFF,
        });
        // Check reference matches exact normalized base normal & base roughness
        for (let i = 0; i < ref.nrmRgh.length; i += 4) {
          assert.ok(Math.abs(ref.nrmRgh[i] - base.nx) <= 1e-6);
          assert.ok(Math.abs(ref.nrmRgh[i + 1] - base.ny) <= 1e-6);
          assert.ok(Math.abs(ref.nrmRgh[i + 2] - nz) <= 1e-6);
          assert.ok(Math.abs(ref.nrmRgh[i + 3] - base.rough) <= 1e-6);
        }

        const zeroDiffConfigs = [
          { label: 'strength=0', magM: 64, surfaceMask: 1.0, params: { ...S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, strength: 0.0 } },
          { label: 'M=1.0 <= 4', magM: 1.0, surfaceMask: 1.0, params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR },
          { label: 'M=4.0 <= 4', magM: 4.0, surfaceMask: 1.0, params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR },
          { label: 'Source/raw surfaceMask=0', magM: 64, surfaceMask: 0.0, params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR },
        ];
        for (const cfg of zeroDiffConfigs) {
          const out = await runReal(neutralTex0, neutralTex1, {
            w: 32, h: 32, magM: cfg.magM, surfaceMask: cfg.surfaceMask, constBase: base, params: cfg.params,
          });
          let diffCount = 0;
          for (let i = 0; i < out.nrmRgh.length; i++) {
            if (out.nrmRgh[i] !== ref.nrmRgh[i]) diffCount++;
          }
          assert.equal(diffCount, 0, `[${cfg.label}] Expected exact 0 differing floats vs OFF baseline, got ${diffCount}`);
        }

        // Wet puddle floor 0.025: GRANULAR/FIBROUS fast-exit (0-diff normal & rough) + GLAZE preserves exact 0.025 roughness
        const wetBase = { nx: 0.0, ny: 0.0, rough: 0.025 };
        const wetRef = await runReal(neutralTex0, neutralTex1, {
          w: 16, h: 16, magM: 32, constBase: wetBase, params: S6K_MICRO_DETAIL_DEFAULTS.OFF,
        });
        for (const modeObj of [S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, S6K_MICRO_DETAIL_DEFAULTS.FIBROUS]) {
          const out = await runReal(neutralTex0, neutralTex1, {
            w: 16, h: 16, magM: 32, constBase: wetBase, params: modeObj,
          });
          for (let i = 0; i < out.nrmRgh.length; i++) {
            assert.equal(out.nrmRgh[i], wetRef.nrmRgh[i], `Wet 0.025 floor mode=${modeObj.mode} must be bit-identical`);
          }
        }
        const wetGlaze = await runReal(neutralTex0, neutralTex1, {
          w: 16, h: 16, magM: 32, constBase: wetBase, params: S6K_MICRO_DETAIL_DEFAULTS.GLAZE,
        });
        for (let i = 0; i < wetGlaze.nrmRgh.length; i += 4) {
          assert.equal(wetGlaze.nrmRgh[i + 3], wetRef.nrmRgh[i + 3], 'GLAZE must preserve exact 0.025 wet roughness floor');
        }
      });

      // =====================================================================
      // 3. Edge-Mask Non-POT Subpixel & Full-Texel Phase Sweep (danger_sign + synthetic strokes + cutout/packed2Tex)
      // =====================================================================
      await t.test('3. Non-POT subpixel + full-texel {0,1/4,1/2,3/4} edge-mask sweep across {32,45,128,180,256,360,512}x (danger_sign RGBA8/BC7 + strokes + alpha)', async () => {
        const MAGS = [32, 45, 128, 180, 256, 360, 512];
        const PHASES = [0.0, 0.25, 0.5, 0.75];

        // 3a. Non-POT subpixel phase sweep {0, 1/4, 1/2, 3/4} / M across ALL 7 magnifications {32,45,128,180,256,360,512}x
        //     + full-texel {0, 1/4, 1/2, 3/4} sweep across every strong-edge texel!
        const auditTextureEdgeSweep = async (tex0, tex1, {
          label,
          gridW = 64,
          gridH = 64,
          originX = 0,
          originY = 0,
          isClamp = 0,
          rgbaPixels = null, // optional Uint8Array(texW*texH*4) for exact strong-edge texel identification
        }) => {
          let totalSubpixelFlips = 0;
          let worstEdgeToFlatRms = 0;
          let worstFlatPassThrough = 1.0;

          for (const M of MAGS) {
            const phaseEms = [];
            const phaseSlopes = [];
            for (const ph of PHASES) {
              const subOff = ph / M;
              const res = await runReal(tex0, tex1, {
                w: gridW,
                h: gridH,
                origin: [originX + 0.5 + subOff, originY + 0.5 + subOff],
                step: [1.0, 1.0],
                magM: M,
                isClamp,
                packed2AlphaZero: true,
                constBase: { nx: 0, ny: 0, rough: 0.65 },
                params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR,
              });
              const ems = new Float32Array(gridW * gridH);
              const slopes = new Float32Array(gridW * gridH);
              for (let p = 0; p < gridW * gridH; p++) {
                ems[p] = res.diag[p * 4];
                slopes[p] = Math.hypot(res.nrmRgh[p * 4], res.nrmRgh[p * 4 + 1]);
              }
              phaseEms.push(ems);
              phaseSlopes.push(slopes);
            }

            let edgeSlopeSq = 0;
            let edgeCount = 0;
            let flatSlopeSq = 0;
            let flatEmSum = 0;
            let flatCount = 0;
            for (let p = 0; p < gridW * gridH; p++) {
              let lo = 1.0;
              let hi = 0.0;
              for (let k = 0; k < 4; k++) {
                const v = phaseEms[k][p];
                if (v < lo) lo = v;
                if (v > hi) hi = v;
              }
              if (lo < 0.1 && hi > 0.5) {
                totalSubpixelFlips++;
              }
              if (lo < 0.1) {
                for (let k = 0; k < 4; k++) {
                  const s = phaseSlopes[k][p];
                  edgeSlopeSq += s * s;
                  edgeCount++;
                }
              } else if (lo > 0.85) {
                for (let k = 0; k < 4; k++) {
                  const s = phaseSlopes[k][p];
                  flatSlopeSq += s * s;
                  flatEmSum += phaseEms[k][p];
                  flatCount++;
                }
              }
            }
            assert.ok(edgeCount > 0, `[${label} M=${M}] Expected strong edges in sweep patch`);
            assert.ok(flatCount > 0, `[${label} M=${M}] Expected flat interior pixels in sweep patch`);
            const edgeRms = Math.sqrt(edgeSlopeSq / edgeCount);
            const flatRms = Math.sqrt(flatSlopeSq / flatCount);
            const ratio = flatRms > 1e-6 ? edgeRms / flatRms : 0;
            const flatPass = flatEmSum / flatCount;
            if (ratio > worstEdgeToFlatRms) worstEdgeToFlatRms = ratio;
            if (flatPass < worstFlatPassThrough) worstFlatPassThrough = flatPass;
          }

          // Full-texel {0, 1/4, 1/2, 3/4} phase sweep across true strong-edge texel boundaries (|T(x+1)-T(x)| >= 0.60 or |T(y+1)-T(y)| >= 0.60)
          let fullTexelStrongFlips = 0;
          let fullTexelStrongCount = 0;
          if (rgbaPixels) {
            const texW = tex0.width;
            const texH = tex0.height;
            const pxRgbDist = (x0, y0, x1, y1) => {
              const ax = Math.max(0, Math.min(texW - 1, x0));
              const ay = Math.max(0, Math.min(texH - 1, y0));
              const bx = Math.max(0, Math.min(texW - 1, x1));
              const by = Math.max(0, Math.min(texH - 1, y1));
              const ia = (ay * texW + ax) * 4;
              const ib = (by * texW + bx) * 4;
              const dr = (rgbaPixels[ia] - rgbaPixels[ib]) / 255;
              const dg = (rgbaPixels[ia + 1] - rgbaPixels[ib + 1]) / 255;
              const db = (rgbaPixels[ia + 2] - rgbaPixels[ib + 2]) / 255;
              return Math.hypot(dr, dg, db);
            };
            const fullX = [];
            const fullY = [];
            for (const ph of PHASES) {
              const rx = await runReal(tex0, tex1, {
                w: gridW, h: gridH, origin: [originX + 0.5 + ph, originY + 0.5], step: [1.0, 1.0],
                magM: 180, isClamp, packed2AlphaZero: true, constBase: { nx: 0, ny: 0, rough: 0.65 },
                params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR,
              });
              const ry = await runReal(tex0, tex1, {
                w: gridW, h: gridH, origin: [originX + 0.5, originY + 0.5 + ph], step: [1.0, 1.0],
                magM: 180, isClamp, packed2AlphaZero: true, constBase: { nx: 0, ny: 0, rough: 0.65 },
                params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR,
              });
              fullX.push(rx.diag);
              fullY.push(ry.diag);
            }
            for (let y = 0; y < gridH; y++) {
              for (let x = 0; x < gridW; x++) {
                const p = y * gridW + x;
                const tx = originX + x;
                const ty = originY + y;
                if (pxRgbDist(tx, ty, tx + 1, ty) >= 0.60) {
                  fullTexelStrongCount++;
                  let lo = 1.0;
                  let hi = 0.0;
                  for (let k = 0; k < 4; k++) {
                    const v = fullX[k][p * 4];
                    if (v < lo) lo = v;
                    if (v > hi) hi = v;
                  }
                  if (lo < 0.1 && hi > 0.5) fullTexelStrongFlips++;
                }
                if (pxRgbDist(tx, ty, tx, ty + 1) >= 0.60) {
                  fullTexelStrongCount++;
                  let lo = 1.0;
                  let hi = 0.0;
                  for (let k = 0; k < 4; k++) {
                    const v = fullY[k][p * 4];
                    if (v < lo) lo = v;
                    if (v > hi) hi = v;
                  }
                  if (lo < 0.1 && hi > 0.5) fullTexelStrongFlips++;
                }
              }
            }
            assert.ok(fullTexelStrongCount > 0, `[${label}] Expected strong-edge texel boundaries for full-texel sweep`);
          }

          assert.equal(totalSubpixelFlips, 0, `[${label}] Subpixel strong-edge flips (lo<0.1 && hi>0.5): ${totalSubpixelFlips}`);
          assert.equal(fullTexelStrongFlips, 0, `[${label}] Full-texel {0,1/4,1/2,3/4} strong-edge flips: ${fullTexelStrongFlips}/${fullTexelStrongCount}`);
          assert.ok(worstEdgeToFlatRms < 0.30, `[${label}] Edge-to-flat slope RMS ratio ${(worstEdgeToFlatRms * 100).toFixed(1)}% >= 30%`);
          assert.ok(worstFlatPassThrough > 0.80, `[${label}] Flat-interior pass-through ${(worstFlatPassThrough * 100).toFixed(1)}% <= 80%`);
          return { worstEdgeToFlatRms, worstFlatPassThrough, fullTexelStrongCount };
        };

        // 3a. Real baked danger_sign (Tier3-NTC, 512x512, RGBA8 + BC7 when supported)
        const dangerBin = loadPreset('presets/ntc/danger_sign.s6k');
        const dangerRgbaMat = await s6k.bakeMaterial(dangerBin, { size: 512, format: 'rgba8', generateMips: false });
        let dangerPixels;
        try {
          dangerPixels = await dangerRgbaMat.readMipRGBA8(0, 0);
          const statsRgba = await auditTextureEdgeSweep(dangerRgbaMat.tex0, dangerRgbaMat.tex1, {
            label: 'danger_sign Tier3-NTC 512x512 RGBA8',
            gridW: 64,
            gridH: 64,
            originX: 192,
            originY: 192,
            isClamp: 1,
            rgbaPixels: dangerPixels,
          });
          console.log(
            `[md-edge] danger_sign (Tier3-NTC, bakeSize=512x512, fmt=RGBA8): `
            + `subpixelFlips=0, fullTexelStrongFlips=0/${statsRgba.fullTexelStrongCount}, `
            + `worstEdgeToFlatRMS=${(statsRgba.worstEdgeToFlatRms * 100).toFixed(1)}%, `
            + `minFlatPass=${(statsRgba.worstFlatPassThrough * 100).toFixed(1)}%`,
          );
        } finally {
          dangerRgbaMat.destroy();
        }
        if (supportsBC) {
          const dangerBcMat = await s6k.bakeMaterial(dangerBin, { size: 512, format: 'bc7', generateMips: false });
          try {
            const statsBc = await auditTextureEdgeSweep(dangerBcMat.tex0, dangerBcMat.tex1, {
              label: 'danger_sign Tier3-NTC 512x512 BC7',
              gridW: 64,
              gridH: 64,
              originX: 192,
              originY: 192,
              isClamp: 1,
              rgbaPixels: dangerPixels,
            });
            console.log(
              `[md-edge] danger_sign (Tier3-NTC, bakeSize=512x512, fmt=BC7): `
              + `subpixelFlips=0, fullTexelStrongFlips=0/${statsBc.fullTexelStrongCount}, `
              + `worstEdgeToFlatRMS=${(statsBc.worstEdgeToFlatRms * 100).toFixed(1)}%, `
              + `minFlatPass=${(statsBc.worstFlatPassThrough * 100).toFixed(1)}%`,
            );
          } finally {
            dangerBcMat.destroy();
          }
        }

        // 3b. Synthetic horizontal, vertical, diagonal, and 1-px thin strokes of Euclidean RGB contrast {0.4, 0.6, 0.8}
        for (const contrast of [0.4, 0.6, 0.8]) {
          const W = 64;
          const H = 64;
          const deltaCh = contrast / Math.sqrt(3);
          const bg = Math.round((0.5 - deltaCh * 0.5) * 255);
          const fg = Math.round((0.5 + deltaCh * 0.5) * 255);
          const px0 = new Uint8Array(W * H * 4);
          const px1 = new Uint8Array(W * H * 4);
          for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
              const i = (y * W + x) * 4;
              // 1-px horizontal stroke at y=16, 1-px vertical stroke at x=16, 1-px diagonal x===y in [32..56]
              const onStroke = (y === 16) || (x === 16) || (x >= 32 && x <= 56 && x === y);
              const v = onStroke ? fg : bg;
              px0[i] = v; px0[i + 1] = v; px0[i + 2] = v; px0[i + 3] = 180;
              px1[i] = 128; px1[i + 1] = 128; px1[i + 2] = 255; px1[i + 3] = 128;
            }
          }
          const t0 = makeTex2dRgba8(device, W, H, px0, `md-stroke-${contrast}-0`);
          const t1 = makeTex2dRgba8(device, W, H, px1, `md-stroke-${contrast}-1`);
          try {
            await auditTextureEdgeSweep(t0, t1, {
              label: `synthetic 1px strokes contrast=${contrast}`,
              gridW: W,
              gridH: H,
              originX: 0,
              originY: 0,
              isClamp: 0,
              rgbaPixels: contrast >= 0.6 ? px0 : null,
            });

            // Explicit full-texel {0, 1/4, 1/2, 3/4} phase check ON and BESIDE 1-px H/V/diagonal strokes!
            for (const ph of PHASES) {
              // Horizontal 1-px stroke at y=16 (center 16.5): sample y = 16.5 + ph and beside y = 15.5 + ph
              const hStroke = await runReal(t0, t1, {
                w: 1, h: 2, origin: [40.5, 15.5 + ph], step: [0.0, 1.0], magM: 180,
                constBase: { nx: 0, ny: 0, rough: 0.65 }, params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR,
              });
              const emBeside = hStroke.diag[0];
              const emOn = hStroke.diag[4];
              if (contrast >= 0.6) {
                assert.ok(emOn < 0.05, `[contrast=${contrast} ph=${ph}] 1-px stroke opened on-stroke: ${emOn}`);
                assert.ok(emBeside < 0.10, `[contrast=${contrast} ph=${ph}] 1-px stroke reopened beside-stroke: ${emBeside}`);
              } else {
                // Contrast 0.4 at ph=0.5 gives exact 0.50 midpoint (never flips open > 0.52!)
                assert.ok(emOn <= 0.52, `[contrast=0.4 ph=${ph}] 1-px stroke flipped open: ${emOn}`);
              }
            }
          } finally {
            t0.destroy();
            t1.destroy();
          }
        }

        // 3c. Cutout alpha edge (hasOpacity && !packed2Tex) vs packed2Tex roughness-in-alpha check
        {
          const W = 32;
          const H = 32;
          const px0 = new Uint8Array(W * H * 4);
          const px1 = new Uint8Array(W * H * 4);
          for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
              const i = (y * W + x) * 4;
              px0[i] = 128; px0[i + 1] = 128; px0[i + 2] = 128;
              px0[i + 3] = x >= 16 ? 240 : 40; // sharp alpha step (opacity OR roughness)
              px1[i] = 128; px1[i + 1] = 128; px1[i + 2] = 255; px1[i + 3] = 128;
            }
          }
          const t0 = makeTex2dRgba8(device, W, H, px0, 'md-alpha-0');
          const t1 = makeTex2dRgba8(device, W, H, px1, 'md-alpha-1');
          try {
            // Cutout mode (packed2AlphaZero = false): alpha edge at x=15,16 MUST suppress edgeMask (< 0.05)
            const cutoutRes = await runReal(t0, t1, {
              w: W, h: H, origin: [0.5, 0.5], magM: 32, packed2AlphaZero: false,
            });
            const emCutoutEdge = cutoutRes.diag[(16 * W + 16) * 4];
            assert.ok(emCutoutEdge < 0.05, `Cutout alpha edge must suppress edgeMask < 0.05, got ${emCutoutEdge}`);

            // packed2Tex mode (packed2AlphaZero = true): roughness-in-alpha step MUST NOT trigger albedo edgeMask (=== 1.0)
            const packedRes = await runReal(t0, t1, {
              w: W, h: H, origin: [0.5, 0.5], magM: 32, packed2AlphaZero: true,
            });
            const emPackedEdge = packedRes.diag[(16 * W + 16) * 4];
            assert.equal(emPackedEdge, 1.0, `packed2Tex roughness-in-alpha step must NOT suppress edgeMask, got ${emPackedEdge}`);
          } finally {
            t0.destroy();
            t1.destroy();
          }
        }
      });

      // =====================================================================
      // 4. Normal Sign U/V Ramp Test for BOTH normalYSign = +1.0 AND -1.0
      // =====================================================================
      await t.test('4. Normal sign U/V finite-difference ramp test for BOTH normalYSign = +1.0 and -1.0 (with flipped base normal)', async () => {
        // At M = 8 (GRANULAR), ONLY band j = 0 is active, so microVal(u, v) = c0 * noise_0(u, v)
        // and its exact texel-space partial derivatives are (dH/du, dH/dv) = gradH!
        const eps = 1e-3;
        const basePos = { nx: 0.15, ny: 0.20, rough: 0.50 };
        const baseNeg = { nx: 0.15, ny: -0.20, rough: 0.50 };
        const W = 16;
        const H = 16;
        const common = { w: W, h: H, step: [0.37, 0.41], magM: 8.0, params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR };

        const [cPos, cNeg, uPlus, uMinus, vPlus, vMinus] = await Promise.all([
          runReal(neutralTex0, neutralTex1, { ...common, origin: [10.2, 20.3], constBase: basePos, normalYSign: 1.0 }),
          runReal(neutralTex0, neutralTex1, { ...common, origin: [10.2, 20.3], constBase: baseNeg, normalYSign: -1.0 }),
          runReal(neutralTex0, neutralTex1, { ...common, origin: [10.2 + eps, 20.3], constBase: { nx: 0, ny: 0, rough: 0.50 }, normalYSign: 1.0 }),
          runReal(neutralTex0, neutralTex1, { ...common, origin: [10.2 - eps, 20.3], constBase: { nx: 0, ny: 0, rough: 0.50 }, normalYSign: 1.0 }),
          runReal(neutralTex0, neutralTex1, { ...common, origin: [10.2, 20.3 + eps], constBase: { nx: 0, ny: 0, rough: 0.50 }, normalYSign: 1.0 }),
          runReal(neutralTex0, neutralTex1, { ...common, origin: [10.2, 20.3 - eps], constBase: { nx: 0, ny: 0, rough: 0.50 }, normalYSign: 1.0 }),
        ]);

        const dHdu = [];
        const dHdv = [];
        const dNxPos = [];
        const dNyPos = [];
        const dNyNeg = [];
        for (let p = 0; p < W * H; p++) {
          const i = p * 4;
          // Exact mirror symmetry between (basePos, normalYSign=+1) and (baseNeg, normalYSign=-1)
          assert.ok(Math.abs(cPos.nrmRgh[i] - cNeg.nrmRgh[i]) <= 1e-5, `normalYSign flip altered X at ${p}`);
          assert.ok(Math.abs(cPos.nrmRgh[i + 1] + cNeg.nrmRgh[i + 1]) <= 1e-5, `normalYSign flip did not mirror Y at ${p}: +1=${cPos.nrmRgh[i + 1]}, -1=${cNeg.nrmRgh[i + 1]}`);
          assert.ok(Math.abs(cPos.nrmRgh[i + 2] - cNeg.nrmRgh[i + 2]) <= 1e-5, `normalYSign flip altered Z at ${p}`);

          // Finite-difference height gradient from roughness perturbation (linear in microVal when unclamped!)
          const rU = (uPlus.nrmRgh[i + 3] - uMinus.nrmRgh[i + 3]) / (2 * eps);
          const rV = (vPlus.nrmRgh[i + 3] - vMinus.nrmRgh[i + 3]) / (2 * eps);
          const flatRes = uPlus.nrmRgh[i + 3];
          if (Math.abs(flatRes - 0.50) < 0.04) { // inside linear unclamped microVal range
            dHdu.push(rU);
            dHdv.push(rV);
            dNxPos.push(cPos.nrmRgh[i] - basePos.nx);
            dNyPos.push(cPos.nrmRgh[i + 1] - basePos.ny);
            dNyNeg.push(cNeg.nrmRgh[i + 1] - baseNeg.ny);
          }
        }
        assert.ok(dHdu.length >= 64, `Expected >= 64 unclamped samples, got ${dHdu.length}`);
        const corrU = pearsonCorr(dHdu, dNxPos);
        const corrVPos = pearsonCorr(dHdv, dNyPos);
        const corrVNeg = pearsonCorr(dHdv, dNyNeg);
        assert.ok(corrU < -0.98, `Expected U ramp normalX corr < -0.98, got ${corrU.toFixed(4)}`);
        assert.ok(corrVPos < -0.98, `Expected V ramp normalYSign=+1 corr < -0.98, got ${corrVPos.toFixed(4)}`);
        assert.ok(corrVNeg > 0.98, `Expected V ramp normalYSign=-1 corr > +0.98, got ${corrVNeg.toFixed(4)}`);
      });

      // Shared helper for fixed-footprint 4x4 supersampled aliasing check (used in Subtest 5 & Negative Control #3)
      const measureSsRetention = async (runner, M = 32) => {
        const grid = 24;
        const pixStep = 1.0 / M;
        const center = await runner(neutralTex0, neutralTex1, {
          w: grid, h: grid, origin: [12.0, 12.0], step: [pixStep, pixStep], magM: M,
          constBase: { nx: 0, ny: 0, rough: 0.65 }, params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR,
        });
        const avgNx = new Float32Array(grid * grid);
        const avgNy = new Float32Array(grid * grid);
        for (let sy = 0; sy < 4; sy++) {
          for (let sx = 0; sx < 4; sx++) {
            const ox = ((sx + 0.5) / 4 - 0.5) * pixStep;
            const oy = ((sy + 0.5) / 4 - 0.5) * pixStep;
            const sub = await runner(neutralTex0, neutralTex1, {
              w: grid, h: grid, origin: [12.0 + ox, 12.0 + oy], step: [pixStep, pixStep], magM: M,
              constBase: { nx: 0, ny: 0, rough: 0.65 }, params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR,
            });
            for (let p = 0; p < grid * grid; p++) {
              avgNx[p] += sub.nrmRgh[p * 4] / 16;
              avgNy[p] += sub.nrmRgh[p * 4 + 1] / 16;
            }
          }
        }
        let eCenter = 0;
        let eAvg = 0;
        for (let p = 0; p < grid * grid; p++) {
          eCenter += center.nrmRgh[p * 4] ** 2 + center.nrmRgh[p * 4 + 1] ** 2;
          eAvg += avgNx[p] ** 2 + avgNy[p] ** 2;
        }
        return Math.sqrt(eAvg / Math.max(eCenter, 1e-12));
      };

      // =====================================================================
      // 5. Real Materials, Seam Continuity, 8x->128x Persistence & Supersampled Aliasing
      // =====================================================================
      await t.test('5. Material detail (pebbles/pier_wood), zero bias (red_brick), glaze <15% stone (ornate_mosaic), curved FIBROUS seam, 8x->128x persistence & SS aliasing', async () => {
        const measureMaterial = async (relPath, mdParams, label) => {
          const mat = await s6k.bakeMaterial(loadPreset(relPath), { size: 512, format: 'rgba8', generateMips: false });
          try {
            const out = await runReal(mat.tex0, mat.tex1, {
              w: 64, h: 64, origin: [128.25, 128.25], step: [2.0, 2.0], magM: 32, params: mdParams,
            });
            let dRghSum = 0;
            let dRghSq = 0;
            let dNrmSq = 0;
            let flatSlopeSq = 0;
            let flatCount = 0;
            const n = out.w * out.h;
            for (let p = 0; p < n; p++) {
              const i = p * 4;
              const em = out.diag[i];
              const bnx = out.diag[i + 2];
              const bny = out.diag[i + 3];
              const bnz = Math.sqrt(Math.max(1 - bnx * bnx - bny * bny, 0.01));
              const onx = out.nrmRgh[i];
              const ony = out.nrmRgh[i + 1];
              const onz = Math.max(out.nrmRgh[i + 2], 1e-4);
              const dr = out.nrmRgh[i + 3] - out.diag[i + 1];
              const dnx = onx - bnx;
              const dny = ony - bny;
              dRghSum += dr;
              dRghSq += dr * dr;
              dNrmSq += dnx * dnx + dny * dny;
              if (em > 0.85) {
                // True tangent-space micro-slope delta (uncompressed by unit-normal normalize)
                const dsx = onx / onz - bnx / bnz;
                const dsy = ony / onz - bny / bnz;
                flatSlopeSq += dsx * dsx + dsy * dsy;
                flatCount++;
              }
            }
            return {
              label,
              meanDeltaRgh: dRghSum / n,
              rmsDeltaRgh: Math.sqrt(dRghSq / n),
              rmsDeltaNrm: Math.sqrt(dNrmSq / n),
              rmsFlatSlope: flatCount > 0 ? Math.sqrt(flatSlopeSq / flatCount) : 0,
            };
          } finally {
            mat.destroy();
          }
        };

        const pebbles = await measureMaterial('presets/ntc/pebbles.s6k', S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, 'pebbles');
        const pierWood = await measureMaterial('presets/uw-v6/pier_wood.s6k', S6K_MICRO_DETAIL_DEFAULTS.FIBROUS, 'pier_wood');
        const redBrick = await measureMaterial('presets/ntc/red_brick.s6k', S6K_MICRO_DETAIL_DEFAULTS.GRANULAR, 'red_brick');
        const mosaic = await measureMaterial('presets/ntc/ornate_mosaic.s6k', S6K_MICRO_DETAIL_DEFAULTS.GLAZE, 'ornate_mosaic');

        assert.ok(pebbles.rmsDeltaRgh > 0.005, `pebbles roughness detail too weak: ${pebbles.rmsDeltaRgh}`);
        assert.ok(pebbles.rmsDeltaNrm > 0.05, `pebbles normal detail too weak: ${pebbles.rmsDeltaNrm}`);
        assert.ok(pierWood.rmsDeltaRgh > 0.004, `pier_wood roughness detail too weak: ${pierWood.rmsDeltaRgh}`);
        assert.ok(pierWood.rmsDeltaNrm > 0.03, `pier_wood normal detail too weak: ${pierWood.rmsDeltaNrm}`);
        assert.ok(Math.abs(redBrick.meanDeltaRgh) < 0.004, `red_brick roughness clipping bias too large: ${redBrick.meanDeltaRgh}`);
        const glazeRatioBrick = mosaic.rmsFlatSlope / Math.max(redBrick.rmsFlatSlope, 1e-6);
        assert.ok(
          glazeRatioBrick < 0.15,
          `ornate_mosaic GLAZE slope RMS (${mosaic.rmsFlatSlope.toFixed(4)}) must be < 15% of rough stone/brick (${redBrick.rmsFlatSlope.toFixed(4)}), got ${(glazeRatioBrick * 100).toFixed(1)}%`,
        );

        // Curved FIBROUS longitude seam continuity (phi = +-pi -> u = W - eps vs u = +eps with isClamp=0)
        // Plus exact boundary identity at x=W vs x=0!
        for (const angle of [0.0, Math.PI * 0.5]) {
          const fibParams = { ...S6K_MICRO_DETAIL_DEFAULTS.FIBROUS, anisoAngleRad: angle };
          const atW = await runReal(neutralTex0, neutralTex1, {
            w: 1, h: 32, origin: [64.0, 4.5], step: [0, 1.0], magM: 32, isClamp: 0,
            constBase: { nx: 0, ny: 0, rough: 0.6 }, params: fibParams,
          });
          const at0 = await runReal(neutralTex0, neutralTex1, {
            w: 1, h: 32, origin: [0.0, 4.5], step: [0, 1.0], magM: 32, isClamp: 0,
            constBase: { nx: 0, ny: 0, rough: 0.6 }, params: fibParams,
          });
          let exactSeamDiff = 0;
          for (let i = 0; i < atW.nrmRgh.length; i++) {
            exactSeamDiff = Math.max(exactSeamDiff, Math.abs(atW.nrmRgh[i] - at0.nrmRgh[i]));
          }
          assert.ok(exactSeamDiff <= 1e-6, `Curved FIBROUS exact seam identity (angle=${angle.toFixed(2)}): diff=${exactSeamDiff}`);

          const epsTex = 0.002; // 0.004-texel step across seam vs same step in interior
          const left = await runReal(neutralTex0, neutralTex1, {
            w: 1, h: 32, origin: [64.0 - epsTex, 4.5], step: [0, 1.0], magM: 32, isClamp: 0,
            constBase: { nx: 0, ny: 0, rough: 0.6 }, params: fibParams,
          });
          const right = await runReal(neutralTex0, neutralTex1, {
            w: 1, h: 32, origin: [epsTex, 4.5], step: [0, 1.0], magM: 32, isClamp: 0,
            constBase: { nx: 0, ny: 0, rough: 0.6 }, params: fibParams,
          });
          let maxJump = 0;
          for (let i = 0; i < left.nrmRgh.length; i++) {
            maxJump = Math.max(maxJump, Math.abs(left.nrmRgh[i] - right.nrmRgh[i]));
          }
          assert.ok(maxJump < 0.02, `Curved FIBROUS seam discontinuity (angle=${angle.toFixed(2)}): maxJump=${maxJump}`);
        }

        // 8x -> 128x anchored GRANULAR pit persistence
        const sampleRghField = async (M) => {
          const out = await runReal(neutralTex0, neutralTex1, {
            w: 48, h: 48, origin: [5.0, 5.0], step: [0.15, 0.15], magM: M,
            constBase: { nx: 0, ny: 0, rough: 0.60 }, params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR,
          });
          const arr = new Float32Array(48 * 48);
          for (let p = 0; p < 48 * 48; p++) arr[p] = out.nrmRgh[p * 4 + 3] - 0.60;
          return arr;
        };
        const field8 = await sampleRghField(8);
        for (const M of [16, 32, 64, 128]) {
          const fieldM = await sampleRghField(M);
          const corr = pearsonCorr(field8, fieldM);
          assert.ok(corr > 0.20, `GRANULAR pit persistence 8x->${M}x correlation too weak: ${corr.toFixed(3)}`);
        }

        // Fixed-footprint 4x4 supersampled aliasing check at M=32
        const realRetention = await measureSsRetention(runReal, 32);
        assert.ok(realRetention > 0.70, `Real micro-detail 4x4 SS retention at M=32 too low (aliasing!): ${realRetention.toFixed(3)}`);

        console.log(
          `[md-mat] pebbles dN=${pebbles.rmsDeltaNrm.toFixed(3)} dR=${pebbles.rmsDeltaRgh.toFixed(4)} | `
          + `pier_wood dN=${pierWood.rmsDeltaNrm.toFixed(3)} | red_brick dN=${redBrick.rmsDeltaNrm.toFixed(3)} bias=${redBrick.meanDeltaRgh.toFixed(5)} | `
          + `mosaic/brick=${(glazeRatioBrick * 100).toFixed(1)}% | SS4x4_retention=${realRetention.toFixed(3)}`,
        );
      });

      // =====================================================================
      // 6. ALL 4 ACTIVE NEGATIVE CONTROLS (must actively detect & fail broken shaders!)
      // =====================================================================
      await t.test('6. ALL 4 active negative controls actively catch & fail (screen-locked, reseeded-octave, unfiltered-HF, dead/no-op)', async () => {
        // 6.1 Screen-locked noise detector
        const checkSurfaceLock = async (runner) => {
          const a = await runner(neutralTex0, neutralTex1, {
            w: 32, h: 32, origin: [10.0, 10.0], step: [0.125, 0.125], magM: 32,
            constBase: { nx: 0, ny: 0, rough: 0.65 }, params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR,
          });
          // Shift camera by +4 pixels = +0.5 texels; pixel (x,y) in b samples exact same surface coord as pixel (x+4,y) in a!
          const b = await runner(neutralTex0, neutralTex1, {
            w: 32, h: 32, origin: [10.5, 10.0], step: [0.125, 0.125], magM: 32,
            constBase: { nx: 0, ny: 0, rough: 0.65 }, params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR,
          });
          let sq = 0;
          let cnt = 0;
          for (let y = 0; y < 32; y++) {
            for (let x = 0; x < 28; x++) {
              const ia = (y * 32 + (x + 4)) * 4;
              const ib = (y * 32 + x) * 4;
              const dx = a.nrmRgh[ia] - b.nrmRgh[ib];
              const dy = a.nrmRgh[ia + 1] - b.nrmRgh[ib + 1];
              sq += dx * dx + dy * dy;
              cnt++;
            }
          }
          return Math.sqrt(sq / cnt);
        };
        const runNegScreen = await createProbeRunner(device, 'neg_screen_locked');
        const realLockDrift = await checkSurfaceLock(runReal);
        const badLockDrift = await checkSurfaceLock(runNegScreen);
        assert.ok(realLockDrift < 1e-4, `Real shader drifted under pan: ${realLockDrift}`);
        assert.ok(badLockDrift > 0.05, `Negative control #1 (screen-locked noise) was NOT caught! drift=${badLockDrift}`);

        // 6.2 Reseeded octave pop detector across M = 15.99 -> 16.01
        const checkZoomContinuity = async (runner) => {
          const lo = await runner(neutralTex0, neutralTex1, {
            w: 32, h: 32, origin: [10.0, 10.0], step: [0.25, 0.25], magM: 15.99,
            constBase: { nx: 0, ny: 0, rough: 0.65 }, params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR,
          });
          const hi = await runner(neutralTex0, neutralTex1, {
            w: 32, h: 32, origin: [10.0, 10.0], step: [0.25, 0.25], magM: 16.01,
            constBase: { nx: 0, ny: 0, rough: 0.65 }, params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR,
          });
          let sq = 0;
          for (let p = 0; p < 32 * 32; p++) {
            const i = p * 4;
            sq += (lo.nrmRgh[i] - hi.nrmRgh[i]) ** 2 + (lo.nrmRgh[i + 1] - hi.nrmRgh[i + 1]) ** 2;
          }
          return Math.sqrt(sq / (32 * 32));
        };
        const runNegReseed = await createProbeRunner(device, 'neg_reseeded_octave');
        const realPop = await checkZoomContinuity(runReal);
        const badPop = await checkZoomContinuity(runNegReseed);
        assert.ok(realPop < 0.005, `Real shader popped across M=16: ${realPop}`);
        assert.ok(badPop > 0.08, `Negative control #2 (reseeded octave) was NOT caught! pop=${badPop}`);

        // 6.3 Unfiltered HF aliasing detector (4x4 supersampled energy collapse at M=16)
        const runNegHf = await createProbeRunner(device, 'neg_unfiltered_hf');
        const realRet16 = await measureSsRetention(runReal, 16);
        const badRet16 = await measureSsRetention(runNegHf, 16);
        assert.ok(realRet16 > 0.70, `Real shader aliased at M=16: ${realRet16}`);
        assert.ok(badRet16 < 0.55, `Negative control #3 (unfiltered HF aliasing) was NOT caught! retention=${badRet16}`);

        // 6.4 Dead / no-op shader detector
        const checkActiveEnergy = async (runner) => {
          const out = await runner(neutralTex0, neutralTex1, {
            w: 32, h: 32, origin: [10.0, 10.0], step: [0.25, 0.25], magM: 32,
            constBase: { nx: 0, ny: 0, rough: 0.65 }, params: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR,
          });
          let sq = 0;
          for (let p = 0; p < 32 * 32; p++) {
            sq += out.nrmRgh[p * 4] ** 2 + out.nrmRgh[p * 4 + 1] ** 2;
          }
          return Math.sqrt(sq / (32 * 32));
        };
        const runNegDead = await createProbeRunner(device, 'neg_dead_noop');
        const realEnergy = await checkActiveEnergy(runReal);
        const badEnergy = await checkActiveEnergy(runNegDead);
        assert.ok(realEnergy > 0.10, `Real shader active energy too weak: ${realEnergy}`);
        assert.ok(badEnergy < 1e-6, `Negative control #4 (dead/no-op) was NOT caught! energy=${badEnergy}`);

        console.log(
          `[md-neg-controls] 4/4 caught: screenLock(real=${realLockDrift.toFixed(5)} vs bad=${badLockDrift.toFixed(3)}), `
          + `reseedPop(real=${realPop.toFixed(5)} vs bad=${badPop.toFixed(3)}), `
          + `hfAliasSS(real=${realRet16.toFixed(3)} vs bad=${badRet16.toFixed(3)}), `
          + `deadNoop(real=${realEnergy.toFixed(3)} vs bad=${badEnergy.toFixed(5)})`,
        );
      });
    } finally {
      neutralTex0.destroy();
      neutralTex1.destroy();
    }

    // =======================================================================
    // 7. Strict 0 B / 0-handle GPU VRAM leak check
    // =======================================================================
    await t.test('7. Strict 0 B / 0-handle GPU VRAM leak check after dispose()', () => {
      s6k.releaseScratch();
      s6k.dispose();
      disposed = true;
      const snap = ledger.snapshot();
      assert.equal(snap.liveBytes, 0, `Expected 0 B live VRAM after dispose, got ${snap.liveBytes}`);
      assert.equal(snap.activeHandles, 0, `Expected 0 active GPU handles after dispose, got ${snap.activeHandles}`);
    });
  } finally {
    if (!disposed) {
      s6k.releaseScratch();
      s6k.dispose();
    }
    device.destroy();
  }
});
