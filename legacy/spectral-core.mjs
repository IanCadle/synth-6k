// Policy R1 Baseline WebGPU 1.0 Spectral & PBR Audit Core (Dawn Node + Worker JPEG Decode).
// Zero ML, zero optional WebGPU extensions, max storage binding 64 MiB <= 128 MiB, SRAM <= 2.2 KiB.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import jpeg from '../../.vite/gpu/node_modules/jpeg-js/index.js';

if (!isMainThread && workerData?.jpegPath) {
  const raw = readFileSync(workerData.jpegPath);
  const decoded = jpeg.decode(raw, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
  parentPort.postMessage(
    { width: decoded.width, height: decoded.height, data: decoded.data },
    [decoded.data.buffer]
  );
  process.exit(0);
}

export function decodeJpegWorker(jpegPath) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { jpegPath } });
    w.once('message', resolve);
    w.once('error', reject);
    w.once('exit', code => {
      if (code !== 0) reject(new Error(`JPEG worker exited with code ${code} for ${jpegPath}`));
    });
  });
}

export async function createDawnDevice() {
  const { create, globals } = await import('../../.vite/gpu/node_modules/webgpu/index.js');
  Object.assign(globalThis, globals);
  const gpu = create([]);
  const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
  assert.ok(adapter, 'No high-performance WebGPU adapter available');
  // Request strictly default Baseline WebGPU 1.0 limits & zero optional features (Policy R1).
  const device = await adapter.requestDevice();
  // Pin Dawn N-API handles on globalThis so V8 GC never finalizes gpu/adapter while device is active.
  globalThis.__dawnHandles = [gpu, adapter, device];
  return { gpu, adapter, device };
}

const FFT_WGSL = /* wgsl */ `
struct FftPassCfg {
  n: u32,
  p: u32,
  inv: u32,
  scale_flag: u32,
};

@group(0) @binding(0) var<uniform> cfg: FftPassCfg;
@group(0) @binding(1) var<storage, read> srcRe: array<f32>;
@group(0) @binding(2) var<storage, read> srcIm: array<f32>;
@group(0) @binding(3) var<storage, read_write> dstRe: array<f32>;
@group(0) @binding(4) var<storage, read_write> dstIm: array<f32>;

@compute @workgroup_size(256, 1, 1)
fn cs_fft_row(@builtin(global_invocation_id) gid: vec3<u32>) {
  let halfN = cfg.n >> 1u;
  let t = gid.x;
  let y = gid.y;
  if (t >= halfN || y >= cfg.n) { return; }
  let s = 1u << cfg.p;
  let q = t >> cfg.p;
  let r = t & (s - 1u);
  let base = y * cfg.n;
  let aRe = srcRe[base + t];
  let aIm = srcIm[base + t];
  let bRe = srcRe[base + t + halfN];
  let bIm = srcIm[base + t + halfN];
  let sign = select(-1.0, 1.0, cfg.inv != 0u);
  let ang = sign * 3.141592653589793 * f32(r) / f32(s);
  let wRe = cos(ang);
  let wIm = sin(ang);
  let bwRe = bRe * wRe - bIm * wIm;
  let bwIm = bRe * wIm + bIm * wRe;
  let j0 = base + (q << (cfg.p + 1u)) + r;
  let norm = select(1.0, 1.0 / f32(cfg.n), cfg.scale_flag != 0u);
  dstRe[j0] = (aRe + bwRe) * norm;
  dstIm[j0] = (aIm + bwIm) * norm;
  dstRe[j0 + s] = (aRe - bwRe) * norm;
  dstIm[j0 + s] = (aIm - bwIm) * norm;
}

var<workgroup> tileRe: array<f32, 272>;
var<workgroup> tileIm: array<f32, 272>;

@compute @workgroup_size(16, 16, 1)
fn cs_transpose(
  @builtin(workgroup_id) wid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>
) {
  let n = cfg.n;
  let gx = wid.x * 16u + lid.x;
  let gy = wid.y * 16u + lid.y;
  if (gx < n && gy < n) {
    let idx = gy * n + gx;
    let slot = lid.y * 17u + lid.x;
    tileRe[slot] = srcRe[idx];
    tileIm[slot] = srcIm[idx];
  }
  workgroupBarrier();
  let ox = wid.y * 16u + lid.x;
  let oy = wid.x * 16u + lid.y;
  if (ox < n && oy < n) {
    let slot = lid.x * 17u + lid.y;
    let outIdx = oy * n + ox;
    dstRe[outIdx] = tileRe[slot];
    dstIm[outIdx] = tileIm[slot];
  }
}

@compute @workgroup_size(256, 1, 1)
fn cs_psd_norm(@builtin(global_invocation_id) gid: vec3<u32>) {
  let n = cfg.n;
  if (gid.x >= n || gid.y >= n) { return; }
  let idx = gid.y * n + gid.x;
  let invN2 = 1.0 / (f32(n) * f32(n));
  let sr = srcRe[idx] * invN2;
  let si = srcIm[idx] * invN2;
  dstRe[idx] = sr * sr + si * si;
}
`;

export class GpuFft2D {
  constructor(device, size = 4096) {
    assert.equal(size & (size - 1), 0, 'FFT size must be a power of 2');
    this.device = device;
    this.size = size;
    this.log2N = Math.round(Math.log2(size));
    this.byteSize = size * size * 4; // 64 MiB at 4096^2 (<= 128 MiB Policy R1)

    const mod = device.createShaderModule({ label: 'synth6k-fft2d', code: FFT_WGSL });
    this.bgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [this.bgl] });
    this.pipeRow = device.createComputePipeline({ layout, compute: { module: mod, entryPoint: 'cs_fft_row' } });
    this.pipeTr  = device.createComputePipeline({ layout, compute: { module: mod, entryPoint: 'cs_transpose' } });
    this.pipePsd = device.createComputePipeline({ layout, compute: { module: mod, entryPoint: 'cs_psd_norm' } });

    const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    this.reA = device.createBuffer({ size: this.byteSize, usage });
    this.imA = device.createBuffer({ size: this.byteSize, usage });
    this.reB = device.createBuffer({ size: this.byteSize, usage });
    this.imB = device.createBuffer({ size: this.byteSize, usage });
    this.staging = device.createBuffer({
      size: this.byteSize,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    this._zeroIm = new Float32Array(size * size);

    // Pre-build uniform buffers for forward and inverse passes
    this.cfgsFwd = [];
    this.cfgsInv = [];
    for (let p = 0; p < this.log2N; p++) {
      this.cfgsFwd.push(this._mkCfg(size, p, 0, 0));
      this.cfgsInv.push(this._mkCfg(size, p, 1, p === this.log2N - 1 ? 1 : 0));
    }
    this.cfgTr = this._mkCfg(size, 0, 0, 0);
  }

  _mkCfg(n, p, inv, scaleFlag) {
    const b = this.device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(b, 0, new Uint32Array([n, p, inv, scaleFlag]));
    return b;
  }

  _bg(cfg, fromIdx) {
    const srcRe = fromIdx === 0 ? this.reA : this.reB;
    const srcIm = fromIdx === 0 ? this.imA : this.imB;
    const dstRe = fromIdx === 0 ? this.reB : this.reA;
    const dstIm = fromIdx === 0 ? this.imB : this.imA;
    return this.device.createBindGroup({
      layout: this.bgl,
      entries: [
        { binding: 0, resource: { buffer: cfg } },
        { binding: 1, resource: { buffer: srcRe } },
        { binding: 2, resource: { buffer: srcIm } },
        { binding: 3, resource: { buffer: dstRe } },
        { binding: 4, resource: { buffer: dstIm } },
      ],
    });
  }

  async _readBuf(buf) {
    const enc = this.device.createCommandEncoder();
    enc.copyBufferToBuffer(buf, 0, this.staging, 0, this.byteSize);
    this.device.queue.submit([enc.finish()]);
    await this.staging.mapAsync(GPUMapMode.READ);
    const out = new Float32Array(this.staging.getMappedRange().slice(0));
    this.staging.unmap();
    return out;
  }

  _encodeTransform(pass, cur, inverse) {
    const cfgs = inverse ? this.cfgsInv : this.cfgsFwd;
    const wgRowX = Math.ceil((this.size >> 1) / 256);
    const wgTr = Math.ceil(this.size / 16);

    pass.setPipeline(this.pipeRow);
    for (let p = 0; p < this.log2N; p++) {
      pass.setBindGroup(0, this._bg(cfgs[p], cur));
      pass.dispatchWorkgroups(wgRowX, this.size, 1);
      cur = 1 - cur;
    }
    pass.setPipeline(this.pipeTr);
    pass.setBindGroup(0, this._bg(this.cfgTr, cur));
    pass.dispatchWorkgroups(wgTr, wgTr, 1);
    cur = 1 - cur;

    pass.setPipeline(this.pipeRow);
    for (let p = 0; p < this.log2N; p++) {
      pass.setBindGroup(0, this._bg(cfgs[p], cur));
      pass.dispatchWorkgroups(wgRowX, this.size, 1);
      cur = 1 - cur;
    }
    pass.setPipeline(this.pipeTr);
    pass.setBindGroup(0, this._bg(this.cfgTr, cur));
    pass.dispatchWorkgroups(wgTr, wgTr, 1);
    cur = 1 - cur;
    return cur;
  }

  /** Compute normalized 2D power spectrum |F(kx, ky)|^2 / N^4 on GPU and read back Float32Array. */
  async powerSpectrum2D(realField) {
    assert.equal(realField.length, this.size * this.size);
    this.device.queue.writeBuffer(this.reA, 0, realField);
    this.device.queue.writeBuffer(this.imA, 0, this._zeroIm);

    const enc = this.device.createCommandEncoder({ label: 'fft2d-psd' });
    const pass = enc.beginComputePass();
    let cur = this._encodeTransform(pass, 0, false);
    pass.setPipeline(this.pipePsd);
    pass.setBindGroup(0, this._bg(this.cfgTr, cur));
    pass.dispatchWorkgroups(Math.ceil(this.size / 256), this.size, 1);
    cur = 1 - cur;
    pass.end();
    const outBuf = cur === 0 ? this.reA : this.reB;
    enc.copyBufferToBuffer(outBuf, 0, this.staging, 0, this.byteSize);
    this.device.queue.submit([enc.finish()]);

    await this.staging.mapAsync(GPUMapMode.READ);
    const psd = new Float32Array(this.staging.getMappedRange().slice(0));
    this.staging.unmap();
    return psd;
  }

  /** Full complex forward or inverse 2D FFT returning { re, im }. */
  async fft2D(reIn, imIn = null, inverse = false) {
    this.device.queue.writeBuffer(this.reA, 0, reIn);
    this.device.queue.writeBuffer(this.imA, 0, imIn ?? this._zeroIm);
    const enc = this.device.createCommandEncoder({ label: 'fft2d-complex' });
    const pass = enc.beginComputePass();
    const cur = this._encodeTransform(pass, 0, inverse);
    pass.end();
    this.device.queue.submit([enc.finish()]);
    const re = await this._readBuf(cur === 0 ? this.reA : this.reB);
    const im = await this._readBuf(cur === 0 ? this.imA : this.imB);
    return { re, im };
  }

  destroy() {
    for (const b of [this.reA, this.imA, this.reB, this.imB, this.staging, this.cfgTr, ...this.cfgsFwd, ...this.cfgsInv]) {
      b.destroy();
    }
  }
}

export async function readRgba8Texture(device, tex, width, height) {
  const bytesPerRow = Math.ceil((width * 4) / 256) * 256;
  const buf = device.createBuffer({
    size: bytesPerRow * height,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  const enc = device.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow, rowsPerImage: height }, [width, height, 1]);
  device.queue.submit([enc.finish()]);
  await buf.mapAsync(GPUMapMode.READ);
  const mapped = new Uint8Array(buf.getMappedRange());
  let out;
  if (bytesPerRow === width * 4) {
    out = new Uint8Array(mapped);
  } else {
    out = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      out.set(mapped.subarray(y * bytesPerRow, y * bytesPerRow + width * 4), y * width * 4);
    }
  }
  buf.unmap();
  buf.destroy();
  return out;
}

// Fast lookup table for 8-bit sRGB -> linear float
const SRGB8_TO_LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255.0;
  SRGB8_TO_LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * Unpack paired 4K PBR atlas textures:
 *   dst0 = rgba8unorm(albedo_srgb.rgb, roughness)
 *   dst1 = rgba8unorm(0.5 + 0.5*nx, 0.5 + 0.5*ny, ao, height)
 * into 7 physical Float32Array channels: { L, a, b, Nx, Ny, Rough, AO }.
 */
export function unpack7ChannelPbr(dst0Bytes, dst1Bytes, pixelCount) {
  const L = new Float32Array(pixelCount);
  const a = new Float32Array(pixelCount);
  const b = new Float32Array(pixelCount);
  const Nx = new Float32Array(pixelCount);
  const Ny = new Float32Array(pixelCount);
  const Rough = new Float32Array(pixelCount);
  const AO = new Float32Array(pixelCount);
  const inv255 = 1.0 / 255.0;

  for (let i = 0; i < pixelCount; i++) {
    const j = i * 4;
    const rl = SRGB8_TO_LIN[dst0Bytes[j]];
    const gl = SRGB8_TO_LIN[dst0Bytes[j + 1]];
    const bl = SRGB8_TO_LIN[dst0Bytes[j + 2]];

    const l = Math.cbrt(Math.max(0.0, 0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl));
    const m = Math.cbrt(Math.max(0.0, 0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl));
    const s = Math.cbrt(Math.max(0.0, 0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl));

    L[i] = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
    a[i] = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
    b[i] = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;

    Rough[i] = dst0Bytes[j + 3] * inv255;
    Nx[i] = (dst1Bytes[j] * inv255) * 2.0 - 1.0;
    Ny[i] = (dst1Bytes[j + 1] * inv255) * 2.0 - 1.0;
    AO[i] = dst1Bytes[j + 2] * inv255;
  }
  return { L, a, b, Nx, Ny, Rough, AO };
}

/** Deterministic SplitMix64 PRNG -> Box-Muller standard normal & uniform [0,1). */
export function makePrng(seedBigInt = 0x9E3779B97F4A7C15n) {
  let state = BigInt.asUintN(64, seedBigInt);
  const nextU64 = () => {
    state = BigInt.asUintN(64, state + 0x9E3779B97F4A7C15n);
    let z = state;
    z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n);
    z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94D049BB133111EBn);
    return BigInt.asUintN(64, z ^ (z >> 31n));
  };
  const uniform = () => Number(nextU64() >> 11n) / 9007199254740992.0;
  const normal = () => {
    const u1 = Math.max(1e-12, uniform());
    const u2 = uniform();
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  };
  return { uniform, normal };
}
