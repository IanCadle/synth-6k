#!/usr/bin/env node
// Synth-6K v6.6.0 Procedural Micro-Detail GPU Frame-Time Benchmark (tools/bench-micro-detail-gpu.mjs)
// Paired 1920x1080 fragment-pass timings reporting BOTH single-draw (K=1) AND amortized (K=16)
// draw time (median, p95, paired deltaMs vs compiled-out baseline) across:
//   - compiled_out_baseline (no micro-detail shader linked/called)
//   - enabled_inactive      (micro-detail linked, M=2 <= 4 fast-exit gate = 0)
//   - active_100pct         (100% active M=32 GRANULAR, 4-tap edge guard + 4-band noise)
//   - mixed_50pct           (~50% active M=32 / ~50% inactive M=2)
//   - active_100pct_fibrous (100% active M=32 FIBROUS anisoRatio=4)
//   - active_100pct_glaze   (100% active M=32 GLAZE)
// Uses WebGPU `timestamp-query` when available, gracefully reporting "unavailable" if absent.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDawnDevice } from '../src/dawn-device.js';
import { GpuResourceLedger, createGelatinSynth6k } from '../src/gelatin-synth6k.js';
import {
  S6K_MICRO_DETAIL_DEFAULTS,
  getMicroDetailWgsl,
  packMicroDetailUniform,
} from '../src/s6k-micro-detail.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const WIDTH = 1920;
const HEIGHT = 1080;
const WARMUP = 4;
const TRIALS = 21;

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function summarizeMs(values) {
  const s = [...values].sort((a, b) => a - b);
  const mean = s.reduce((acc, v) => acc + v, 0) / Math.max(s.length, 1);
  return {
    medianMs: +percentile(s, 0.5).toFixed(4),
    p95Ms: +percentile(s, 0.95).toFixed(4),
    meanMs: +mean.toFixed(4),
    minMs: +s[0].toFixed(4),
    maxMs: +s[s.length - 1].toFixed(4),
    samples: s.length,
  };
}

function buildFragmentShaderWgsl(withMicroDetail) {
  const mdLib = withMicroDetail ? `${getMicroDetailWgsl()}\n` : '';
  const mdBlock = withMicroDetail
    ? `
  let mag = select(u.cfg.z, u.cfg.w, u.cfg.y > 0.5 && in.uv.x >= 0.5);
  let invM = 1.0 / max(mag, 1e-4);
  let dTexDx = vec2<f32>(invM, 0.0);
  let dTexDy = vec2<f32>(0.0, invM);
  let fp = s6k_micro_detail_footprint(dTexDx, dTexDy, u.md0, u.md1);
  if (fp.w > 0.0) {
    let invSz = 1.0 / u.cfg.x;
    let c0 = vec4<f32>(s0.rgb, 0.0);
    let cE = vec4<f32>(textureSampleLevel(t0, samp, uv + vec2<f32>(invSz, 0.0), 0.0).rgb, 0.0);
    let cW = vec4<f32>(textureSampleLevel(t0, samp, uv - vec2<f32>(invSz, 0.0), 0.0).rgb, 0.0);
    let cS = vec4<f32>(textureSampleLevel(t0, samp, uv + vec2<f32>(0.0, invSz), 0.0).rgb, 0.0);
    let cN = vec4<f32>(textureSampleLevel(t0, samp, uv - vec2<f32>(0.0, invSz), 0.0).rgb, 0.0);
    let em = s6k_micro_detail_edge_mask(c0, cE, cW, cS, cN);
    let texCoord = uv * u.cfg.x;
    let cTex = vec2<i32>(floor(texCoord));
    let fTex = fract(texCoord);
    let szU = vec2<u32>(u32(u.cfg.x), u32(u.cfg.x));
    let res = s6k_micro_detail_apply(
      cTex, fTex, szU, 0u, 1337u,
      fp, n_ts, rgh, 1.0, em, 1.0,
      u.md0, u.md1
    );
    n_ts = res.xyz;
    rgh = res.w;
  }
`
    : '';

  return /* wgsl */ `
struct BenchU {
  cfg : vec4<f32>, // (bakedSize, mixedFlag, magLeft, magRight)
  md0 : vec4<f32>,
  md1 : vec4<f32>,
  lightDir : vec4<f32>,
};

@group(0) @binding(0) var<uniform> u : BenchU;
@group(0) @binding(1) var samp : sampler;
@group(0) @binding(2) var t0 : texture_2d<f32>;
@group(0) @binding(3) var t1 : texture_2d<f32>;

struct VSOut {
  @builtin(position) pos : vec4<f32>,
  @location(0) uv : vec2<f32>,
};

@vertex fn vs_main(@builtin(vertex_index) vi : u32) -> VSOut {
  let pts = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  var o : VSOut;
  o.pos = vec4<f32>(pts[vi], 0.0, 1.0);
  o.uv = pts[vi] * 0.5 + 0.5;
  return o;
}

${mdLib}
fn s2l(c : vec3<f32>) -> vec3<f32> {
  return pow(max(c, vec3<f32>(1e-5)), vec3<f32>(2.2));
}
fn l2s(c : vec3<f32>) -> vec3<f32> {
  return pow(clamp(c, vec3<f32>(0.0), vec3<f32>(1.0)), vec3<f32>(1.0 / 2.2));
}

@fragment fn fs_main(in : VSOut) -> @location(0) vec4<f32> {
  let uv = in.uv * 0.0625 + vec2<f32>(0.25, 0.25);
  let s0 = textureSampleLevel(t0, samp, uv, 0.0);
  let s1 = textureSampleLevel(t1, samp, uv, 0.0);
  let alb = s2l(s0.rgb);
  var rgh = clamp(s0.a, 0.045, 0.98);
  let nxy = s1.rg * 2.0 - 1.0;
  var n_ts = normalize(vec3<f32>(nxy, sqrt(max(1.0 - dot(nxy, nxy), 0.01))));
  let ao = clamp(s1.b, 0.0, 1.0);
${mdBlock}
  let L = normalize(u.lightDir.xyz);
  let V = vec3<f32>(0.0, 0.0, 1.0);
  let H = normalize(L + V);
  let ndl = max(dot(n_ts, L), 0.0);
  let ndv = max(dot(n_ts, V), 1e-3);
  let ndh = max(dot(n_ts, H), 0.0);
  let a = rgh * rgh;
  let a2 = a * a;
  let den = ndh * ndh * (a2 - 1.0) + 1.0;
  let D = a2 / max(3.14159265 * den * den, 1e-5);
  let k = ((rgh + 1.0) * (rgh + 1.0)) * 0.125;
  let G = (ndl / (ndl * (1.0 - k) + k + 1e-4)) * (ndv / (ndv * (1.0 - k) + k + 1e-4));
  let F = 0.04 + 0.96 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  let spec = min((D * G * F) / max(4.0 * ndl * ndv, 1e-3), 5.0);
  let col = ((1.0 - F) * alb / 3.14159265 + vec3<f32>(spec)) * ndl * 2.8 + alb * vec3<f32>(0.24 * ao);
  return vec4<f32>(l2s(col / (col + vec3<f32>(1.0))), 1.0);
}
`;
}

async function runBench() {
  const { adapter, device, supportsBC, supportsTimestampQuery, isSoftwareFallback } = await createDawnDevice();
  const ledger = new GpuResourceLedger(device, { label: 'bench-micro-detail' });
  const s6k = createGelatinSynth6k(device, { ledger });

  const outPath = path.join(ROOT, 'evidence', 'benchmark-v66-micro-detail-gpu.json');
  const adapterInfo = adapter.info
    ? {
        vendor: adapter.info.vendor || '',
        architecture: adapter.info.architecture || '',
        device: adapter.info.device || '',
        description: adapter.info.description || '',
      }
    : {};

  const conditions = [
    {
      id: 'compiled_out_baseline',
      label: 'Compiled-out baseline (no micro-detail linked)',
      withMicroDetail: false,
      mixed: false,
      magLeft: 32.0,
      magRight: 32.0,
      md: S6K_MICRO_DETAIL_DEFAULTS.OFF,
    },
    {
      id: 'enabled_inactive',
      label: 'Enabled, inactive (M=2 <= 4 fast-exit gate=0)',
      withMicroDetail: true,
      mixed: false,
      magLeft: 2.0,
      magRight: 2.0,
      md: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR,
    },
    {
      id: 'active_100pct',
      label: '100% active (M=32 GRANULAR, 4-tap edge + bands)',
      withMicroDetail: true,
      mixed: false,
      magLeft: 32.0,
      magRight: 32.0,
      md: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR,
    },
    {
      id: 'mixed_50pct',
      label: 'Mixed ~50% active (left M=32 GRANULAR / right M=2)',
      withMicroDetail: true,
      mixed: true,
      magLeft: 32.0,
      magRight: 2.0,
      md: S6K_MICRO_DETAIL_DEFAULTS.GRANULAR,
    },
    {
      id: 'active_100pct_fibrous',
      label: '100% active (M=32 FIBROUS anisoRatio=4)',
      withMicroDetail: true,
      mixed: false,
      magLeft: 32.0,
      magRight: 32.0,
      md: S6K_MICRO_DETAIL_DEFAULTS.FIBROUS,
    },
    {
      id: 'active_100pct_glaze',
      label: '100% active (M=32 GLAZE)',
      withMicroDetail: true,
      mixed: false,
      magLeft: 32.0,
      magRight: 32.0,
      md: S6K_MICRO_DETAIL_DEFAULTS.GLAZE,
    },
  ];

  let baked = null;
  let colorTex = null;
  let querySet = null;
  let queryResolveBuf = null;
  let queryReadBuf = null;
  const uBufs = [];

  try {
    const presetBin = new Uint8Array(readFileSync(path.join(ROOT, 'presets', 'ntc', 'red_brick.s6k')));
    const bakeSize = 1024;
    const bakeFmt = supportsBC ? 'bc7' : 'rgba8';
    baked = await s6k.bakeMaterial(presetBin, { size: bakeSize, format: bakeFmt, generateMips: false });

    colorTex = device.createTexture({
      label: 'bench-md-rt-1080p',
      size: [WIDTH, HEIGHT, 1],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    const colorView = colorTex.createView();

    const sampler = device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'repeat',
      addressModeV: 'repeat',
    });

    const pipeBase = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module: device.createShaderModule({ code: buildFragmentShaderWgsl(false) }), entryPoint: 'vs_main' },
      fragment: {
        module: device.createShaderModule({ code: buildFragmentShaderWgsl(false) }),
        entryPoint: 'fs_main',
        targets: [{ format: 'rgba8unorm' }],
      },
      primitive: { topology: 'triangle-list' },
    });
    const pipeMd = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module: device.createShaderModule({ code: buildFragmentShaderWgsl(true) }), entryPoint: 'vs_main' },
      fragment: {
        module: device.createShaderModule({ code: buildFragmentShaderWgsl(true) }),
        entryPoint: 'fs_main',
        targets: [{ format: 'rgba8unorm' }],
      },
      primitive: { topology: 'triangle-list' },
    });

    const bgs = new Map();
    for (const cond of conditions) {
      const uData = new Float32Array(16);
      uData.set([bakeSize, cond.mixed ? 1.0 : 0.0, cond.magLeft, cond.magRight], 0);
      const mdPacked = packMicroDetailUniform(cond.md);
      uData.set(mdPacked.subarray(0, 4), 4);
      uData.set(mdPacked.subarray(4, 8), 8);
      uData.set([0.45, 0.55, 0.70, 0.0], 12);

      const uBuf = device.createBuffer({
        label: `bench-md-u-${cond.id}`,
        size: 64,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(uBuf, 0, uData);
      uBufs.push(uBuf);

      const pipe = cond.withMicroDetail ? pipeMd : pipeBase;
      const bg = device.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uBuf } },
          { binding: 1, resource: sampler },
          { binding: 2, resource: baked.tex0.createView({ dimension: '2d', baseArrayLayer: 0, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 }) },
          { binding: 3, resource: baked.tex1.createView({ dimension: '2d', baseArrayLayer: 0, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 }) },
        ],
      });
      bgs.set(cond.id, { pipe, bg });
    }

    if (supportsTimestampQuery) {
      querySet = device.createQuerySet({
        type: 'timestamp',
        count: conditions.length * 2,
      });
      const qBytes = conditions.length * 2 * 8;
      queryResolveBuf = device.createBuffer({
        size: qBytes,
        usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
      });
      queryReadBuf = device.createBuffer({
        size: qBytes,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
    }

    const measurePassK = async (drawCount) => {
      const gpuSamples = new Map(conditions.map((c) => [c.id, []]));
      const cpuSamples = new Map(conditions.map((c) => [c.id, []]));

      for (let t = 0; t < WARMUP + TRIALS; t++) {
        // Rotate order per trial to cancel thermal/boost drift across paired passes
        const order = t % 2 === 0 ? conditions : [...conditions].reverse();

        if (supportsTimestampQuery) {
          const enc = device.createCommandEncoder();
          for (let ci = 0; ci < order.length; ci++) {
            const cond = order[ci];
            const { pipe, bg } = bgs.get(cond.id);
            const pass = enc.beginRenderPass({
              colorAttachments: [{
                view: colorView,
                loadOp: 'clear',
                storeOp: 'store',
                clearValue: { r: 0, g: 0, b: 0, a: 1 },
              }],
              timestampWrites: {
                querySet,
                beginningOfPassWriteIndex: ci * 2,
                endOfPassWriteIndex: ci * 2 + 1,
              },
            });
            pass.setPipeline(pipe);
            pass.setBindGroup(0, bg);
            for (let k = 0; k < drawCount; k++) {
              pass.draw(3, 1, 0, 0);
            }
            pass.end();
          }
          enc.resolveQuerySet(querySet, 0, order.length * 2, queryResolveBuf, 0);
          enc.copyBufferToBuffer(queryResolveBuf, 0, queryReadBuf, 0, order.length * 2 * 8);
          device.queue.submit([enc.finish()]);
          await device.queue.onSubmittedWorkDone();
          await queryReadBuf.mapAsync(GPUMapMode.READ);
          const ts = new BigUint64Array(queryReadBuf.getMappedRange().slice(0));
          queryReadBuf.unmap();

          if (t >= WARMUP) {
            for (let ci = 0; ci < order.length; ci++) {
              const dtNs = Number(ts[ci * 2 + 1] - ts[ci * 2]);
              gpuSamples.get(order[ci].id).push((dtNs / 1e6) / drawCount);
            }
          }
        } else {
          // Fallback wall-clock per condition when adapter lacks timestamp-query
          for (const cond of order) {
            const { pipe, bg } = bgs.get(cond.id);
            const tStart = performance.now();
            const enc = device.createCommandEncoder();
            const pass = enc.beginRenderPass({
              colorAttachments: [{
                view: colorView,
                loadOp: 'clear',
                storeOp: 'store',
                clearValue: { r: 0, g: 0, b: 0, a: 1 },
              }],
            });
            pass.setPipeline(pipe);
            pass.setBindGroup(0, bg);
            for (let k = 0; k < drawCount; k++) {
              pass.draw(3, 1, 0, 0);
            }
            pass.end();
            device.queue.submit([enc.finish()]);
            await device.queue.onSubmittedWorkDone();
            const elapsedMs = (performance.now() - tStart) / drawCount;
            if (t >= WARMUP) {
              cpuSamples.get(cond.id).push(elapsedMs);
            }
          }
        }
      }

      const out = {};
      if (supportsTimestampQuery) {
        const baseArr = gpuSamples.get('compiled_out_baseline');
        for (const cond of conditions) {
          const arr = gpuSamples.get(cond.id);
          const deltas = arr.map((v, idx) => v - baseArr[idx]);
          const stats = summarizeMs(arr);
          const deltaStats = summarizeMs(deltas);
          out[cond.id] = {
            label: cond.label,
            ...stats,
            pairedDeltaMedianMs: deltaStats.medianMs,
            pairedDeltaP95Ms: deltaStats.p95Ms,
            pairedDeltaMeanMs: deltaStats.meanMs,
          };
        }
      } else {
        const baseCpu = cpuSamples.get('compiled_out_baseline');
        for (const cond of conditions) {
          const arr = cpuSamples.get(cond.id);
          const deltas = arr.map((v, idx) => v - baseCpu[idx]);
          out[cond.id] = {
            label: cond.label,
            gpuTimestampMs: 'unavailable',
            pairedDeltaMedianMs: 'unavailable',
            pairedDeltaP95Ms: 'unavailable',
            cpuWallFallback: {
              ...summarizeMs(arr),
              pairedDeltaMedianMs: summarizeMs(deltas).medianMs,
            },
          };
        }
      }
      return out;
    };

    const singleDrawK1 = await measurePassK(1);
    const amortizedK16 = await measurePassK(16);

    const report = {
      schemaVersion: '1.0',
      generatedAt: new Date().toISOString(),
      resolution: { width: WIDTH, height: HEIGHT, pixels: WIDTH * HEIGHT },
      materialTexture: { preset: 'presets/ntc/red_brick.s6k', size: bakeSize, format: baked.format0 },
      adapter: {
        ...adapterInfo,
        isSoftwareFallback,
        supportsBC,
        supportsTimestampQuery,
      },
      timingMethod: supportsTimestampQuery ? 'webgpu_timestamp_query_pass_ns' : 'unavailable',
      warmupTrials: WARMUP,
      measuredTrials: TRIALS,
      singleDrawK1,
      amortizedK16,
    };

    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

    console.log(`[bench-micro-detail-gpu] Wrote ${path.relative(ROOT, outPath)} (${WIDTH}x${HEIGHT}, timestampQuery=${supportsTimestampQuery})`);
    if (supportsTimestampQuery) {
      console.log('--- Single Draw (K=1) per-draw GPU timestamp ms ---');
      for (const cond of conditions) {
        const r = singleDrawK1[cond.id];
        console.log(`  ${cond.id.padEnd(24)} median=${r.medianMs.toFixed(4)}ms  p95=${r.p95Ms.toFixed(4)}ms  pairedDelta=${r.pairedDeltaMedianMs >= 0 ? '+' : ''}${r.pairedDeltaMedianMs.toFixed(4)}ms`);
      }
      console.log('--- Amortized (K=16) per-draw GPU timestamp ms ---');
      for (const cond of conditions) {
        const r = amortizedK16[cond.id];
        console.log(`  ${cond.id.padEnd(24)} median=${r.medianMs.toFixed(4)}ms  p95=${r.p95Ms.toFixed(4)}ms  pairedDelta=${r.pairedDeltaMedianMs >= 0 ? '+' : ''}${r.pairedDeltaMedianMs.toFixed(4)}ms`);
      }
    } else {
      console.log('GPU timestamp-query unavailable on this adapter; recorded "unavailable" gracefully.');
    }
  } finally {
    for (const b of uBufs) b.destroy();
    queryReadBuf?.destroy();
    queryResolveBuf?.destroy();
    querySet?.destroy();
    colorTex?.destroy();
    baked?.destroy();
    s6k.releaseScratch();
    s6k.dispose();
    const snap = ledger.snapshot();
    if (snap.liveBytes !== 0 || snap.activeHandles !== 0) {
      console.error(`[bench-micro-detail-gpu] VRAM LEAK: liveBytes=${snap.liveBytes}, activeHandles=${snap.activeHandles}`);
      process.exitCode = 1;
    }
    device.destroy();
  }
}

await runBench();
