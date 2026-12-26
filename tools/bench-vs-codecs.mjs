#!/usr/bin/env node
// Synth-6K A3 Head-to-Head Benchmark: Synth-6K v6.0 vs. AVIF vs. KTX2 / Basis Universal (ETC1S & UASTC+Zstd)
// Clean 3-phase architecture (supports --phase all|cpu|gpu --work-dir <dir>):
//   Phase 1 (CPU-only): Encodes AVIF (at Blueprint budget, NTC budget, q=80) & KTX2 (ETC1S q=24, q=160, UASTC+Zstd rdo=2.0)
//                       across ALL 11 materials + measures warm libdav1d CPU decode time. Zero GPU touched!
//   Phase 2 (Dawn GPU): Times Synth-6K warm pure-JS decode + Dawn BC7 bake, AVIF RGBA8 upload / GPU BC7 encode,
//                       and real in-memory basis_transcoder.wasm KTX2->BC7 (all 11 mips) + full-mip BC7 GPU upload.
//                       Destroys Dawn device BEFORE Phase 3 so CUDA<->Vulkan WDDM context switching is ZERO!
//   Phase 3 (Scoring):  Scores ALL 9 operating points (both raw RGBA8 & post-BC7) on Colour PSNR, Normal Angular Error,
//                       Roughness MAE, Wang MS-SSIM, VGG-19 LPIPS, and OKLab DeltaE, writing evidence/benchmark-vs-codecs.json.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createDawnDevice } from '../src/dawn-device.js';
import { createGelatinSynth6k } from '../src/gelatin-synth6k.js';
import { decodeS6k } from '../src/s6k-codec.js';
import { mipChainBytesBC, mipChainBytesRGBA8 } from '../src/s6k-schema.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BENCH_DIR = path.join(ROOT, 'datasets', 'pbr-bench');
const EVIDENCE_DIR = path.join(ROOT, 'evidence');

const PY_EXE = process.env.S6K_PYTHON || process.env.PYTHON || 'python';
const DEFAULT_BASISU = process.env.BASISU_EXE || 'basisu';
const DEFAULT_BASIS_WASM_DIR = process.env.BASIS_WASM_DIR || '';

const V6_11_IDS = [
  'ornate_mosaic', 'tartan_plaid', 'chainlink_fence', 'molten_lava', 'brushed_steel',
  'red_brick', 'veined_marble', 'metal_plate', 'pebbles', 'palm_bark', 'danger_sign',
];

function createPyWorker() {
  const proc = spawn(PY_EXE, [path.join(__dirname, 'bench-vs-codecs-worker.py')], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const rl = readline.createInterface({ input: proc.stdout });
  const queue = [];
  rl.on('line', (line) => {
    const next = queue.shift();
    if (!next) return;
    try {
      const msg = JSON.parse(line);
      if (msg.ok) next.resolve(msg.res);
      else next.reject(new Error(`${msg.error}\n${msg.trace || ''}`));
    } catch (e) {
      next.reject(e);
    }
  });
  return {
    call(req) {
      return new Promise((resolve, reject) => {
        queue.push({ resolve, reject });
        proc.stdin.write(JSON.stringify(req) + '\n');
      });
    },
    close() {
      try { proc.stdin.write(JSON.stringify({ op: 'quit' }) + '\n'); } catch {}
      proc.kill();
    },
  };
}

function median(arr) {
  const v = arr.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length & 1 ? v[m] : 0.5 * (v[m - 1] + v[m]);
}

function resolveFilePath(relName) {
  const p = path.join(BENCH_DIR, relName);
  return existsSync(p) ? p : path.join(BENCH_DIR, path.basename(relName));
}

function measureWarmDecodeMs(bytes, iters = 5) {
  let dec = decodeS6k(bytes);
  const times = [];
  for (let i = 0; i < iters; i++) {
    const t0 = performance.now();
    dec = decodeS6k(bytes);
    times.push(performance.now() - t0);
  }
  return { dec, decodeMs: +median(times).toFixed(2) };
}

async function loadBasisWasm(wasmDir) {
  if (!wasmDir) return null;
  const jsPath = path.join(wasmDir, 'basis_transcoder.js');
  const wasmPath = path.join(wasmDir, 'basis_transcoder.wasm');
  if (!existsSync(jsPath) || !existsSync(wasmPath)) return null;
  const req = createRequire(import.meta.url);
  const BASIS = req(jsPath);
  const mod = await BASIS({ wasmBinary: readFileSync(wasmPath) });
  mod.initializeBasis();
  return mod;
}

function transcodeKtx2WasmToBc7(basisMod, ktx2Paths, iters = 3) {
  const BC7_RGBA = 6;
  const rawBuffers = ktx2Paths.map((p) => new Uint8Array(readFileSync(p)));

  function runOnce(keepBlocks) {
    const maps = [];
    for (const data of rawBuffers) {
      const ktx2 = new basisMod.KTX2File(data);
      if (!ktx2.isValid()) throw new Error('Invalid KTX2 file for WASM transcode');
      if (!ktx2.startTranscoding()) throw new Error('KTX2 startTranscoding failed');
      const levels = ktx2.getLevels();
      const mipData = [];
      for (let lvl = 0; lvl < levels; lvl++) {
        const info = ktx2.getImageLevelInfo(lvl, 0, 0);
        const sz = ktx2.getImageTranscodedSizeInBytes(lvl, 0, 0, BC7_RGBA);
        const dst = new Uint8Array(sz);
        if (!ktx2.transcodeImage(dst, lvl, 0, 0, BC7_RGBA, 0, -1, -1)) {
          throw new Error(`KTX2 WASM transcode failed at mip ${lvl}`);
        }
        if (keepBlocks) mipData.push({ level: lvl, width: info.width, height: info.height, bytes: dst });
      }
      ktx2.close();
      ktx2.delete();
      if (keepBlocks) maps.push(mipData);
    }
    return maps;
  }

  // Warmup + keep transcoded full-mip BC7 blocks for GPU upload timing
  const transcodedMaps = runOnce(true);
  const times = [];
  for (let i = 0; i < iters; i++) {
    const t0 = performance.now();
    runOnce(false);
    times.push(performance.now() - t0);
  }
  return {
    wasmTranscodeMs: +median(times).toFixed(2),
    transcodedMaps,
  };
}

async function main() {
  const args = process.argv.slice(2);
  let size = 1024;
  let onlyIds = null;
  let vggDevice = 'cuda'; // Runs strictly in Phase 3 AFTER Dawn device.destroy() -> zero WDDM interference!
  let basisuExe = DEFAULT_BASISU;
  let basisWasmDir = DEFAULT_BASIS_WASM_DIR;
  let phase = 'all'; // 'all' | 'cpu' | 'gpu'
  let workDir = null;
  let outJson = path.join(EVIDENCE_DIR, 'benchmark-vs-codecs.json');

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--size' && args[i + 1]) size = Number(args[++i]);
    else if (args[i] === '--only' && args[i + 1]) onlyIds = new Set(args[++i].split(',').map((s) => s.trim()));
    else if (args[i] === '--basisu' && args[i + 1]) basisuExe = args[++i];
    else if (args[i] === '--basis-wasm-dir' && args[i + 1]) basisWasmDir = args[++i];
    else if (args[i] === '--vgg-cpu') vggDevice = 'cpu';
    else if (args[i] === '--vgg-cuda') vggDevice = 'cuda';
    else if (args[i] === '--phase' && args[i + 1]) phase = args[++i];
    else if (args[i] === '--work-dir' && args[i + 1]) workDir = path.resolve(args[++i]);
    else if (args[i] === '--out' && args[i + 1]) outJson = path.resolve(args[++i]);
  }

  mkdirSync(EVIDENCE_DIR, { recursive: true });
  if (!workDir) workDir = path.join(os.tmpdir(), `s6k-codec-bench-${Date.now()}`);
  mkdirSync(workDir, { recursive: true });
  const phase1Path = path.join(workDir, 'phase1-cpu.json');

  const manifest = JSON.parse(readFileSync(path.join(BENCH_DIR, 'manifest.json'), 'utf8'));
  const allMats = [...(manifest.materials || []), ...(manifest.v6HeroMaterials || [])];
  const matById = Object.fromEntries(allMats.map((m) => [m.id, m]));
  const ids = V6_11_IDS.filter((id) => matById[id] && (!onlyIds || onlyIds.has(id)));

  // =========================================================================
  // PHASE 1: CPU-ONLY AVIF & KTX2 ENCODING + CPU DECODE TIMING (ZERO GPU!)
  // =========================================================================
  let phase1 = null;
  if (phase === 'all' || phase === 'cpu') {
    const py = createPyWorker();
    phase1 = { size, ids, materials: {} };
    const tP1 = performance.now();
    for (const id of ids) {
      const mat = matById[id];
      const diffPath = resolveFilePath(mat.files.diff.name);
      const norPath = resolveFilePath(mat.files.nor.name);
      const armPath = resolveFilePath(mat.files.arm.name);
      const opacityPath = mat.files.opacity ? resolveFilePath(mat.files.opacity.name) : null;
      const emissivePath = mat.files.emit ? resolveFilePath(mat.files.emit.name) : null;
      const hasAniso = id === 'brushed_steel';
      const mWork = path.join(workDir, id);
      mkdirSync(mWork, { recursive: true });

      const s6kSizes = {};
      for (const tierKey of ['classic', 'blueprint', 'ntc']) {
        const p = path.join(ROOT, 'presets', tierKey, `${id}.s6k`);
        if (existsSync(p)) s6kSizes[tierKey] = readFileSync(p).byteLength;
      }

      const common = { size, workDir: mWork, diffPath, norPath, armPath, opacityPath, emissivePath, hasAniso };
      const avif = {};
      for (const tgt of [
        { key: 'avif_bp_budget',  budgetBytes: s6kSizes.blueprint },
        { key: 'avif_ntc_budget', budgetBytes: s6kSizes.ntc },
        { key: 'avif_hq_q80',     fixedQuality: 80 },
      ]) {
        if (!tgt.budgetBytes && !tgt.fixedQuality) continue;
        avif[tgt.key] = await py.call({
          op: 'prep_avif', tag: tgt.key, ...common,
          budgetBytes: tgt.budgetBytes, fixedQuality: tgt.fixedQuality,
        });
      }

      const ktx2 = {};
      for (const kt of [
        { key: 'ktx2_etc1s_q24',  mode: 'etc1s', etc1sQuality: 24 },
        { key: 'ktx2_etc1s_q160', mode: 'etc1s', etc1sQuality: 160 },
        { key: 'ktx2_uastc_zstd', mode: 'uastc', uastcLevel: 2, uastcRdoL: 2.0 },
      ]) {
        ktx2[kt.key] = await py.call({
          op: 'prep_ktx2', tag: kt.key, basisuExe, ...common,
          mode: kt.mode, etc1sQuality: kt.etc1sQuality, uastcLevel: kt.uastcLevel, uastcRdoL: kt.uastcRdoL,
        });
      }

      phase1.materials[id] = { id, common, s6kSizes, avif, ktx2 };
      console.log(
        `[Phase 1 CPU] ${id.padEnd(15)} | AVIF BP=${(avif.avif_bp_budget.totalBytes / 1024).toFixed(0)}K(q${avif.avif_bp_budget.quality},${avif.avif_bp_budget.cpuDecodeMs}ms) `
        + `NTC=${(avif.avif_ntc_budget.totalBytes / 1024).toFixed(0)}K(q${avif.avif_ntc_budget.quality}) `
        + `q80=${(avif.avif_hq_q80.totalBytes / 1024).toFixed(0)}K | `
        + `KTX2 q24=${(ktx2.ktx2_etc1s_q24.totalBytes / 1024).toFixed(0)}K q160=${(ktx2.ktx2_etc1s_q160.totalBytes / 1024).toFixed(0)}K UASTC=${(ktx2.ktx2_uastc_zstd.totalBytes / 1024).toFixed(0)}K`,
      );
    }
    py.close();
    writeFileSync(phase1Path, JSON.stringify(phase1, null, 2));
    console.log(`[Phase 1 CPU] Complete in ${((performance.now() - tP1) / 1000).toFixed(1)}s -> ${phase1Path}`);
    if (phase === 'cpu') return;
  } else {
    if (!existsSync(phase1Path)) throw new Error(`Missing Phase 1 artifact: ${phase1Path}`);
    phase1 = JSON.parse(readFileSync(phase1Path, 'utf8'));
  }

  // =========================================================================
  // PHASE 2: DAWN WEBGPU TIMING & BC7 BAKE/UPLOAD (ZERO CUDA INTERFERENCE!)
  // =========================================================================
  const tP2 = performance.now();
  const basisMod = await loadBasisWasm(basisWasmDir);
  const { device, supportsBC } = await createDawnDevice();
  const s6k = createGelatinSynth6k(device, { label: 'codec-bench' });
  await s6k.ensureReady({ nca: true, v5Ext: true, v6Ntc: true });

  const copyMod = device.createShaderModule({
    code: /* wgsl */ `
@group(0) @binding(0) var srcTex: texture_2d<f32>;
@group(0) @binding(1) var dstTex: texture_storage_2d<rgba8unorm, write>;
@compute @workgroup_size(8,8) fn cs_copy(@builtin(global_invocation_id) g: vec3u) {
  let d = textureDimensions(dstTex);
  if (g.x >= d.x || g.y >= d.y) { return; }
  textureStore(dstTex, g.xy, textureLoad(srcTex, g.xy, 0));
}`,
  });
  const copyPipe = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: copyMod, entryPoint: 'cs_copy' } });

  async function hwDecodeBcLayer(tex, layer, sz) {
    const out = s6k.ledger.createTexture({
      size: [sz, sz, 1], format: 'rgba8unorm',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
    }, 'verify-tmp');
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(copyPipe);
    pass.setBindGroup(0, device.createBindGroup({
      layout: copyPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: tex.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 }) },
        { binding: 1, resource: out.createView() },
      ],
    }));
    pass.dispatchWorkgroups(Math.ceil(sz / 8), Math.ceil(sz / 8), 1);
    pass.end();
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();
    const u8 = await s6k.baker.readTextureMipRGBA8(out, 0, sz, 0);
    out.destroy();
    return u8;
  }

  async function uploadAndEncodeAvifOnGpu(rawT0, rawT1, mapCount, s6kTexCount) {
    const mipCount = Math.floor(Math.log2(size)) + 1;
    const srcA = s6k.ledger.createTexture({ size: [size, size, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }, 'verify-tmp');
    const srcB = s6k.ledger.createTexture({ size: [size, size, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }, 'verify-tmp');

    // Path A: Uncompressed RGBA8 upload + mipgen (4x higher VRAM!)
    const texRgba = s6k.ledger.createTexture({
      size: [size, size, 2], mipLevelCount: mipCount, format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.STORAGE_BINDING,
    }, 'verify-tmp');
    const tRgba0 = performance.now();
    device.queue.writeTexture({ texture: srcA }, rawT0, { bytesPerRow: size * 4, rowsPerImage: size }, [size, size, 1]);
    device.queue.writeTexture({ texture: srcB }, rawT1, { bytesPerRow: size * 4, rowsPerImage: size }, [size, size, 1]);
    await s6k.baker.encodeRGBA8LayerPair(srcA, srcB, texRgba, 0, 1, { size, generateMips: true, mipCount, wait: true });
    const gpuRgbaUploadMipMs = +(performance.now() - tRgba0).toFixed(2);
    texRgba.destroy();

    // Path B: Upload RGBA8 + GPU mipgen + GPU BC7 encode (same VRAM as Synth-6K!)
    const dstBc = s6k.ledger.createTexture({
      size: [size, size, 2], mipLevelCount: mipCount,
      format: supportsBC ? 'bc7-rgba-unorm' : 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    }, 'verify-tmp');
    const tBc0 = performance.now();
    device.queue.writeTexture({ texture: srcA }, rawT0, { bytesPerRow: size * 4, rowsPerImage: size }, [size, size, 1]);
    device.queue.writeTexture({ texture: srcB }, rawT1, { bytesPerRow: size * 4, rowsPerImage: size }, [size, size, 1]);
    await s6k.baker.encodeRGBA8LayerPair(srcA, srcB, dstBc, 0, 1, { size, generateMips: true, mipCount, wait: true });
    const gpuBc7EncodeMs = +(performance.now() - tBc0).toFixed(2);

    const bcT0 = supportsBC ? await hwDecodeBcLayer(dstBc, 0, size) : rawT0;
    const bcT1 = supportsBC ? await hwDecodeBcLayer(dstBc, 1, size) : rawT1;
    srcA.destroy(); srcB.destroy(); dstBc.destroy();

    return {
      gpuRgbaUploadMipMs,
      gpuBc7EncodeMs,
      vramRgba8GltfMiB: +((mapCount * mipChainBytesRGBA8(size)) / (1024 * 1024)).toFixed(2),
      vramRgba8PackedMiB: +((s6kTexCount * mipChainBytesRGBA8(size)) / (1024 * 1024)).toFixed(2),
      vramBc7GltfMiB: +((mapCount * mipChainBytesBC(size, 16)) / (1024 * 1024)).toFixed(2),
      vramBc7PackedMiB: +((s6kTexCount * mipChainBytesBC(size, 16)) / (1024 * 1024)).toFixed(2),
      bcT0, bcT1,
    };
  }

  async function timeFullMipBc7Upload(transcodedMaps) {
    if (!supportsBC || !transcodedMaps || !transcodedMaps.length) return 0;
    const mipCount = transcodedMaps[0].length;
    const tex = s6k.ledger.createTexture({
      size: [size, size, transcodedMaps.length], mipLevelCount: mipCount, format: 'bc7-rgba-unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    }, 'verify-tmp');
    const t0 = performance.now();
    for (let layer = 0; layer < transcodedMaps.length; layer++) {
      for (const m of transcodedMaps[layer]) {
        const bw = Math.max(1, Math.ceil(m.width / 4));
        const bh = Math.max(1, Math.ceil(m.height / 4));
        device.queue.writeTexture(
          { texture: tex, mipLevel: m.level, origin: [0, 0, layer] },
          m.bytes,
          { bytesPerRow: bw * 16, rowsPerImage: bh },
          [bw * 4, bh * 4, 1],
        );
      }
    }
    await device.queue.onSubmittedWorkDone();
    const uploadMs = +(performance.now() - t0).toFixed(2);
    tex.destroy();
    return uploadMs;
  }

  // Warm up Synth-6K pipelines
  for (const tierKey of ['classic', 'blueprint', 'ntc']) {
    const wp = path.join(ROOT, 'presets', tierKey, `${ids[0]}.s6k`);
    if (existsSync(wp)) {
      const m = await s6k.bakeMaterial(readFileSync(wp), { size, format: supportsBC ? 'bc7' : 'rgba8', generateMips: true });
      m.destroy();
    }
  }

  const gpuResults = {};
  for (const id of ids) {
    const p1 = phase1.materials[id];
    const mWork = p1.common.workDir;
    const row = { id, mapCount: p1.avif.avif_hq_q80.mapCount, codecs: {} };

    // 1. Synth-6K (Classic, Blueprint, NTC)
    let s6kTexCount = 2;
    for (const tierKey of ['classic', 'blueprint', 'ntc']) {
      const p = path.join(ROOT, 'presets', tierKey, `${id}.s6k`);
      if (!existsSync(p)) continue;
      const bytes = readFileSync(p);
      const { dec, decodeMs } = measureWarmDecodeMs(bytes, 5);
      // Warmup once, then median of 3 bakes for clean GPU timing
      const warm = await s6k.bakeMaterial(dec, { size, format: supportsBC ? 'bc7' : 'rgba8', generateMips: true });
      warm.destroy();
      const bakeTimes = [];
      let bcT0 = null, bcT1 = null, texCount = 2;
      for (let it = 0; it < 3; it++) {
        const tBake0 = performance.now();
        const baked = await s6k.bakeMaterial(dec, { size, format: supportsBC ? 'bc7' : 'rgba8', generateMips: true });
        bakeTimes.push(performance.now() - tBake0);
        if (it === 2) {
          texCount = (baked.tex0 ? 1 : 0) + (baked.tex1 ? 1 : 0) + (baked.texAux ? 1 : 0);
          s6kTexCount = Math.max(s6kTexCount, texCount);
          bcT0 = supportsBC ? await hwDecodeBcLayer(baked.tex0, 0, size) : await baked.readMipRGBA8(0, 0);
          bcT1 = supportsBC ? await hwDecodeBcLayer(baked.tex1, 0, size) : await baked.readMipRGBA8(1, 0);
        }
        baked.destroy();
      }
      const bakeMs = +median(bakeTimes).toFixed(2);
      const pT0 = path.join(mWork, `s6k_${tierKey}_bc7_t0.raw`);
      const pT1 = path.join(mWork, `s6k_${tierKey}_bc7_t1.raw`);
      writeFileSync(pT0, bcT0);
      writeFileSync(pT1, bcT1);
      row.codecs[`s6k_${tierKey}`] = {
        totalBytes: bytes.byteLength,
        isSynthesis: tierKey === 'classic',
        texCount,
        vramMiB: +((texCount * mipChainBytesBC(size, 16)) / (1024 * 1024)).toFixed(2),
        cpuDecodeMs: decodeMs,
        gpuWorkMs: bakeMs,
        totalTimeToGpuMs: +(decodeMs + bakeMs).toFixed(2),
        scorePaths: { bc7: [pT0, pT1] },
      };
    }

    // 2. AVIF (BP budget, NTC budget, q=80)
    for (const key of ['avif_bp_budget', 'avif_ntc_budget', 'avif_hq_q80']) {
      const av = p1.avif[key];
      if (!av) continue;
      const gpu = await uploadAndEncodeAvifOnGpu(readFileSync(av.rawT0Path), readFileSync(av.rawT1Path), av.mapCount, s6kTexCount);
      const bcP0 = path.join(mWork, `${key}_bc7_t0.raw`);
      const bcP1 = path.join(mWork, `${key}_bc7_t1.raw`);
      writeFileSync(bcP0, gpu.bcT0);
      writeFileSync(bcP1, gpu.bcT1);
      row.codecs[key] = {
        quality: av.quality,
        totalBytes: av.totalBytes,
        mapCount: av.mapCount,
        cpuDecodeMs: av.cpuDecodeMs,
        rgba8VramGltfMiB: gpu.vramRgba8GltfMiB,
        rgba8VramPackedMiB: gpu.vramRgba8PackedMiB,
        rgba8TotalTimeToGpuMs: +(av.cpuDecodeMs + gpu.gpuRgbaUploadMipMs).toFixed(2),
        vramMiB: gpu.vramBc7GltfMiB,
        vramPackedMiB: gpu.vramBc7PackedMiB,
        gpuWorkMs: gpu.gpuBc7EncodeMs,
        totalTimeToGpuMs: +(av.cpuDecodeMs + gpu.gpuBc7EncodeMs).toFixed(2),
        scorePaths: { rgba8: [av.rawT0Path, av.rawT1Path], bc7: [bcP0, bcP1] },
      };
    }

    // 3. KTX2 / Basis Universal (ETC1S q=24, ETC1S q=160, UASTC+Zstd rdo=2.0) -> Native BC7
    for (const key of ['ktx2_etc1s_q24', 'ktx2_etc1s_q160', 'ktx2_uastc_zstd']) {
      const kr = p1.ktx2[key];
      if (!kr) continue;
      let transcodeMs = kr.transcodeCliNetMs;
      let transcodeMethod = 'basisu-cli-net';
      let uploadMs = 0;
      if (basisMod) {
        const wr = transcodeKtx2WasmToBc7(basisMod, kr.ktx2Paths, 3);
        transcodeMs = wr.wasmTranscodeMs;
        transcodeMethod = 'basis_transcoder.wasm (in-memory, all 11 mips)';
        uploadMs = await timeFullMipBc7Upload(wr.transcodedMaps);
      }
      row.codecs[key] = {
        mode: kr.mode,
        totalBytes: kr.totalBytes,
        mapCount: kr.mapCount,
        vramMiB: +((kr.mapCount * mipChainBytesBC(size, 16)) / (1024 * 1024)).toFixed(2),
        vramPackedMiB: +((s6kTexCount * mipChainBytesBC(size, 16)) / (1024 * 1024)).toFixed(2),
        transcodeMethod,
        transcodeMs,
        transcodeCliMs: kr.transcodeCliMs,
        gpuUploadMs: uploadMs,
        totalTimeToGpuMs: +(transcodeMs + uploadMs).toFixed(2),
        scorePaths: { bc7: [kr.bc7T0Path, kr.bc7T1Path] },
      };
    }

    gpuResults[id] = row;
    console.log(
      `[Phase 2 GPU] ${id.padEnd(15)} | BP ${row.codecs.s6k_blueprint.totalTimeToGpuMs}ms | NTC ${row.codecs.s6k_ntc.totalTimeToGpuMs}ms | `
      + `AVIF-BP->BC7 ${row.codecs.avif_bp_budget.totalTimeToGpuMs}ms (RGBA8 ${row.codecs.avif_bp_budget.rgba8TotalTimeToGpuMs}ms) | `
      + `KTX2-ETC1S160 ${row.codecs.ktx2_etc1s_q160.totalTimeToGpuMs}ms | KTX2-UASTC ${row.codecs.ktx2_uastc_zstd.totalTimeToGpuMs}ms`,
    );
  }

  s6k.dispose();
  const leakCheck = s6k.vramSnapshot();
  device.destroy();
  console.log(`[Phase 2 GPU] Complete in ${((performance.now() - tP2) / 1000).toFixed(1)}s | leakCheck=${JSON.stringify(leakCheck)}`);

  // =========================================================================
  // PHASE 3: EXACT QUALITY SCORING (CUDA/CPU VGG-19 LPIPS + MS-SSIM + PSNR)
  // =========================================================================
  const tP3 = performance.now();
  const py = createPyWorker();
  const report = {
    timestamp: new Date().toISOString(),
    size,
    supportsBC,
    vggDevice,
    tools: {
      synth6k: 'Synth-6K v6.0 (pure-JS rANS32 decode + Dawn WebGPU RTX 3060 direct BC7 bake, all 11 mips)',
      avif: 'Pillow 13.0.0 native libavif (libaom-av1 speed=6 encode, libdav1d CPU decode; scored raw RGBA8 & GPU-encoded BC7)',
      ktx2: basisMod
        ? 'Basis Universal v1.16.4 (basisu -ktx2 -mipmap, Zstd lvl 9) + three@0.174.0 basis_transcoder.wasm in-memory -> all 11 mips BC7 GPU upload'
        : `Basis Universal v1.16.4 (${path.basename(basisuExe)}, -ktx2 -mipmap, Zstd lvl 9, BC7 transcode)`,
    },
    methodologyNotes: [
      'All 11 materials evaluated at 1024x1024 against exact ground truth (identical metric functions to tools/verify-s6k-v6.mjs).',
      'AVIF and KTX2 encode standard glTF 2.0 multi-map sets (BaseColor [RGBA if opacity], Normal, ARM, + optional Emissive/Anisotropy = 3-4 maps). Height/displacement is NOT charged to AVIF/KTX2.',
      'Phase 2 Dawn WebGPU timings run completely before Phase 3 PyTorch CUDA scoring so there is zero Vulkan<->CUDA WDDM context-switch interference.',
      'Both standard glTF VRAM (mapCount textures) and packed-layout VRAM (Synth-6K 2-3 textures) are recorded.',
    ],
    leakCheck,
    materials: [],
    summaries: {},
  };

  for (const id of ids) {
    const p1 = phase1.materials[id];
    const row = gpuResults[id];
    for (const [ck, entry] of Object.entries(row.codecs)) {
      if (entry.scorePaths.rgba8) {
        entry.rgba8Metrics = await py.call({
          op: 'score_pair', ...p1.common,
          t0Path: entry.scorePaths.rgba8[0], t1Path: entry.scorePaths.rgba8[1], vggDevice,
        });
      }
      entry.bc7Metrics = await py.call({
        op: 'score_pair', ...p1.common,
        t0Path: entry.scorePaths.bc7[0], t1Path: entry.scorePaths.bc7[1], vggDevice,
      });
      delete entry.scorePaths;
    }
    const bp = row.codecs.s6k_blueprint;
    const ab = row.codecs.avif_bp_budget;
    const nt = row.codecs.s6k_ntc;
    const an = row.codecs.avif_ntc_budget;
    const ke = row.codecs.ktx2_etc1s_q160;
    const ku = row.codecs.ktx2_uastc_zstd;
    console.log(
      `[Phase 3] ${id.padEnd(15)} | BP ${(bp.totalBytes / 1024).toFixed(0).padStart(4)}K ${bp.bc7Metrics.albedoPsnrDb.toFixed(1)}dB/${bp.bc7Metrics.normalAngMeanDeg.toFixed(1)}° `
      + `vs AVIF-BP ${(ab.totalBytes / 1024).toFixed(0).padStart(4)}K ${ab.bc7Metrics.albedoPsnrDb.toFixed(1)}dB/${ab.bc7Metrics.normalAngMeanDeg.toFixed(1)}° | `
      + `NTC ${(nt.totalBytes / 1024).toFixed(0).padStart(4)}K ${nt.bc7Metrics.albedoPsnrDb.toFixed(1)}dB/${nt.bc7Metrics.normalAngMeanDeg.toFixed(1)}° `
      + `vs AVIF-NTC ${(an.totalBytes / 1024).toFixed(0).padStart(4)}K ${an.bc7Metrics.albedoPsnrDb.toFixed(1)}dB/${an.bc7Metrics.normalAngMeanDeg.toFixed(1)}° | `
      + `ETC1S160 ${(ke.totalBytes / 1024).toFixed(0).padStart(4)}K ${ke.bc7Metrics.albedoPsnrDb.toFixed(1)}dB/${ke.bc7Metrics.normalAngMeanDeg.toFixed(1)}° | `
      + `UASTC ${(ku.totalBytes / 1024).toFixed(0).padStart(4)}K ${ku.bc7Metrics.albedoPsnrDb.toFixed(1)}dB/${ku.bc7Metrics.normalAngMeanDeg.toFixed(1)}°`,
    );
    report.materials.push(row);
  }
  py.close();

  // Aggregate medians & head-to-head win tallies
  const codecKeys = [
    's6k_classic', 's6k_blueprint', 'avif_bp_budget', 'ktx2_etc1s_q24',
    's6k_ntc', 'avif_ntc_budget', 'ktx2_etc1s_q160', 'avif_hq_q80', 'ktx2_uastc_zstd',
  ];
  for (const ck of codecKeys) {
    const entries = report.materials.map((m) => m.codecs[ck]).filter(Boolean);
    if (!entries.length) continue;
    report.summaries[ck] = {
      count: entries.length,
      medianKiB: +(median(entries.map((e) => e.totalBytes)) / 1024).toFixed(1),
      medianVramBc7MiB: +median(entries.map((e) => e.vramMiB)).toFixed(2),
      medianTimeToGpuBc7Ms: +median(entries.map((e) => e.totalTimeToGpuMs)).toFixed(1),
      medianBc7PsnrDb: +median(entries.map((e) => e.bc7Metrics.albedoPsnrDb)).toFixed(2),
      medianBc7NormalDeg: +median(entries.map((e) => e.bc7Metrics.normalAngMeanDeg)).toFixed(2),
      medianBc7RoughnessMae: +median(entries.map((e) => e.bc7Metrics.roughnessMae)).toFixed(4),
      medianBc7MsSsim: +median(entries.map((e) => e.bc7Metrics.msSsim)).toFixed(4),
      medianBc7VggLpips: +median(entries.map((e) => e.bc7Metrics.vggLpips)).toFixed(4),
      ...(entries[0].rgba8Metrics ? {
        medianRgba8PsnrDb: +median(entries.map((e) => e.rgba8Metrics.albedoPsnrDb)).toFixed(2),
        medianRgba8NormalDeg: +median(entries.map((e) => e.rgba8Metrics.normalAngMeanDeg)).toFixed(2),
        medianRgba8RoughnessMae: +median(entries.map((e) => e.rgba8Metrics.roughnessMae)).toFixed(4),
        medianRgba8MsSsim: +median(entries.map((e) => e.rgba8Metrics.msSsim)).toFixed(4),
        medianRgba8VggLpips: +median(entries.map((e) => e.rgba8Metrics.vggLpips)).toFixed(4),
        medianRgba8TimeToGpuMs: +median(entries.map((e) => e.rgba8TotalTimeToGpuMs)).toFixed(1),
        medianRgba8VramGltfMiB: +median(entries.map((e) => e.rgba8VramGltfMiB)).toFixed(2),
      } : {}),
    };
  }

  const tally = (kA, kB) => {
    let psnrWins = 0, nrmWins = 0, rghWins = 0, ssimWins = 0, lpipsWins = 0, timeWins = 0, total = 0;
    for (const m of report.materials) {
      const a = m.codecs[kA], b = m.codecs[kB];
      if (!a || !b) continue;
      total++;
      if (a.bc7Metrics.albedoPsnrDb > b.bc7Metrics.albedoPsnrDb) psnrWins++;
      if (a.bc7Metrics.normalAngMeanDeg < b.bc7Metrics.normalAngMeanDeg) nrmWins++;
      if (a.bc7Metrics.roughnessMae < b.bc7Metrics.roughnessMae) rghWins++;
      if (a.bc7Metrics.msSsim > b.bc7Metrics.msSsim) ssimWins++;
      if (a.bc7Metrics.vggLpips < b.bc7Metrics.vggLpips) lpipsWins++;
      if (a.totalTimeToGpuMs < b.totalTimeToGpuMs) timeWins++;
    }
    return { total, psnrWins, nrmWins, rghWins, ssimWins, lpipsWins, timeToGpuBc7Wins: timeWins };
  };
  report.headToHeadWins = {
    blueprintVsAvifSameBytes: tally('s6k_blueprint', 'avif_bp_budget'),
    ntcVsAvifSameBytes: tally('s6k_ntc', 'avif_ntc_budget'),
    blueprintVsKtx2Etc1sLow: tally('s6k_blueprint', 'ktx2_etc1s_q24'),
    ntcVsKtx2Etc1sHigh: tally('s6k_ntc', 'ktx2_etc1s_q160'),
  };

  writeFileSync(outJson, JSON.stringify(report, null, 2));
  console.log(`\n[Phase 3] Scoring complete in ${((performance.now() - tP3) / 1000).toFixed(1)}s`);
  console.log('\n=== A3 HEAD-TO-HEAD CODEC MEDIANS (1024^2 POST-BC7 ON RTX 3060) ===');
  for (const [k, s] of Object.entries(report.summaries)) {
    console.log(
      `${k.padEnd(16)} | ${String(s.medianKiB).padStart(6)} KiB | VRAM=${s.medianVramBc7MiB.toFixed(2)}MiB | `
      + `PSNR=${s.medianBc7PsnrDb.toFixed(2)} dB | Nrm=${s.medianBc7NormalDeg.toFixed(2)}° | `
      + `Rgh=${s.medianBc7RoughnessMae.toFixed(4)} | SSIM=${s.medianBc7MsSsim.toFixed(4)} | `
      + `LPIPS=${s.medianBc7VggLpips.toFixed(4)} | Time->BC7=${s.medianTimeToGpuBc7Ms.toFixed(1)} ms`,
    );
  }
  console.log('Head-to-head wins:', JSON.stringify(report.headToHeadWins));
  console.log(`Saved ${outJson}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
