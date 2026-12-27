#!/usr/bin/env node
// Synth-6K v6.2 Controlled Ablation & 10-Material Unseen 4K CC0 Benchmark Suite (tools/bench-v62-unseen.mjs)
// Modes:
//   --mode ablation --ablation-dir <dir> [--out evidence/v62-ablation.json] [--proof-png evidence/v62-before-after-ablation.png]
//   --mode unseen   --unseen-presets-dir <dir> [--basisu <exe>] [--basis-wasm-dir <dir>]
//                   [--out evidence/benchmark-v62-unseen-10.json] [--proof-png evidence/v62-unseen-10-4k-crops.png]
// Cleanly separates Dawn WebGPU baking (destroying GPUDevice completely) BEFORE CUDA PyTorch scoring -> 0 WDDM interference & 0 B GPU leak!

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createDawnDevice } from '../src/dawn-device.js';
import { createGelatinSynth6k } from '../src/gelatin-synth6k.js';
import { decodeS6k } from '../src/s6k-codec.js';
import { candidatesFromBenchmarkJson, optimiseMaterials } from '../src/s6k-pack-planner.js';
import { mipChainBytesBC, mipChainBytesRGBA8 } from '../src/s6k-schema.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const EVIDENCE_DIR = path.join(ROOT, 'evidence');
const PY_EXE = process.env.S6K_PYTHON || process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

function median(arr) {
  const v = arr.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length & 1 ? v[m] : 0.5 * (v[m - 1] + v[m]);
}

function mean(arr) {
  const v = arr.filter((x) => Number.isFinite(x));
  if (!v.length) return null;
  return v.reduce((a, b) => a + b, 0) / v.length;
}

function round(v, dp = 2) {
  return Number.isFinite(v) ? Number(v.toFixed(dp)) : null;
}

function resolveMatFile(baseDir, relName) {
  const p = path.join(baseDir, relName);
  return existsSync(p) ? p : path.join(baseDir, path.basename(relName));
}

function createPyWorker(scriptName) {
  const proc = spawn(PY_EXE, [path.join(__dirname, scriptName)], {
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

async function createHwDecoder(device, s6k) {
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
  return async function hwDecodeLayer(tex, layer, sz) {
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
  };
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
      if (!ktx2.isValid() || !ktx2.startTranscoding()) throw new Error('KTX2 WASM transcode init failed');
      const levels = ktx2.getLevels();
      const mipData = [];
      for (let lvl = 0; lvl < levels; lvl++) {
        const info = ktx2.getImageLevelInfo(lvl, 0, 0);
        const sz = ktx2.getImageTranscodedSizeInBytes(lvl, 0, 0, BC7_RGBA);
        const dst = new Uint8Array(sz);
        if (!ktx2.transcodeImage(dst, lvl, 0, 0, BC7_RGBA, 0, -1, -1)) throw new Error(`KTX2 transcode failed mip ${lvl}`);
        if (keepBlocks) mipData.push({ level: lvl, width: info.width, height: info.height, bytes: dst });
      }
      ktx2.close();
      ktx2.delete();
      if (keepBlocks) maps.push(mipData);
    }
    return maps;
  }
  const transcodedMaps = runOnce(true);
  const times = [];
  for (let i = 0; i < iters; i++) {
    const t0 = performance.now();
    runOnce(false);
    times.push(performance.now() - t0);
  }
  return { wasmTranscodeMs: round(median(times), 2), transcodedMaps };
}

function runPythonInline(code, payload) {
  const res = spawnSync(PY_EXE, ['-c', code], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.status !== 0) {
    throw new Error(`Python helper failed (${res.status}):\n${res.stderr || res.stdout}`);
  }
  return JSON.parse(res.stdout.trim());
}

// ============================================================================
// MODE 1: PHASE B CONTROLLED BEFORE-VS-AFTER ABLATION
// ============================================================================
async function runAblation({ ablationDir, workDir, outJson, proofPng, vggDevice }) {
  const benchDir = path.join(ROOT, 'datasets', 'pbr-bench');
  const manifest = JSON.parse(readFileSync(path.join(benchDir, 'manifest.json'), 'utf8'));
  const allMats = [...(manifest.materials || []), ...(manifest.v6HeroMaterials || [])];
  const matById = Object.fromEntries(allMats.map((m) => [m.id, m]));
  const v61Bench = JSON.parse(readFileSync(path.join(EVIDENCE_DIR, 'benchmark-vs-codecs.json'), 'utf8'));
  const v61ById = Object.fromEntries(v61Bench.materials.map((m) => [m.id, m]));

  const IDS_1K = ['pebbles', 'red_brick', 'veined_marble', 'palm_bark'];
  const IDS_4K = ['red_brick', 'pebbles', 'ornate_mosaic', 'danger_sign'];

  mkdirSync(workDir, { recursive: true });
  const { device, supportsBC } = await createDawnDevice();
  const s6k = createGelatinSynth6k(device, { label: 'v62-ablation' });
  await s6k.ensureReady({ nca: true, v5Ext: true, v6Ntc: true });
  const hwDecodeLayer = await createHwDecoder(device, s6k);

  async function bakeDump(s6kPath, size, tag) {
    const bin = readFileSync(s6kPath);
    const dec = decodeS6k(bin);
    const mode = size >= 4096 ? 'tiled' : 'monolithic';

    const mRaw = await s6k.bakeMaterial(dec, { size, mode, format: 'rgba8', generateMips: false });
    const rawT0 = await mRaw.readMipRGBA8(0, 0);
    const rawT1 = await mRaw.readMipRGBA8(1, 0);
    mRaw.destroy();

    const mBc = await s6k.bakeMaterial(dec, { size, mode, format: supportsBC ? 'bc7' : 'rgba8', generateMips: size <= 1024 });
    const bcT0 = supportsBC ? await hwDecodeLayer(mBc.tex0, 0, size) : rawT0;
    const bcT1 = supportsBC ? await hwDecodeLayer(mBc.tex1, 0, size) : rawT1;
    mBc.destroy();

    const pRawT0 = path.join(workDir, `${tag}_${size}_raw_t0.raw`);
    const pRawT1 = path.join(workDir, `${tag}_${size}_raw_t1.raw`);
    const pBcT0 = path.join(workDir, `${tag}_${size}_bc_t0.raw`);
    const pBcT1 = path.join(workDir, `${tag}_${size}_bc_t1.raw`);
    writeFileSync(pRawT0, rawT0);
    writeFileSync(pRawT1, rawT1);
    writeFileSync(pBcT0, bcT0);
    writeFileSync(pBcT1, bcT1);
    const n = dec.sections.NTCB;
    return {
      bytes: bin.byteLength,
      G0: [n.W0, n.H0, n.C0, n.bits0],
      G1: [n.W1, n.H1, n.C1, n.bits1],
      pRawT0, pRawT1, pBcT0, pBcT1,
    };
  }

  const jobs1k = {};
  for (const id of IDS_1K) {
    const pOld = path.join(ROOT, 'presets', 'ntc', `${id}.s6k`);
    const pNew = path.join(ablationDir, 'ntc-1k', `${id}.s6k`);
    jobs1k[id] = {
      v61PresetWithV62Bc7: await bakeDump(pOld, 1024, `abl1k_old_${id}`),
      v62Full: await bakeDump(pNew, 1024, `abl1k_new_${id}`),
    };
    console.log(`[Ablation Dawn 1K] ${id}: old=${jobs1k[id].v61PresetWithV62Bc7.bytes} B | new=${jobs1k[id].v62Full.bytes} B`);
  }

  const jobs4k = {};
  for (const id of IDS_4K) {
    const pOld = path.join(ROOT, 'presets', 'ntc-4k', `${id}.s6k`);
    const pNew = path.join(ablationDir, 'ntc-4k', `${id}.s6k`);
    const entry = {
      v61PresetWithV62Bc7: await bakeDump(pOld, 4096, `abl4k_old_${id}`),
      v62_1024q4: await bakeDump(pNew, 4096, `abl4k_new_${id}`),
    };
    for (const q3Key of ['1280q3', '1536q3']) {
      const pq3 = path.join(ablationDir, 'ntc-4k-q3', q3Key, `${id}.s6k`);
      if (existsSync(pq3)) {
        entry[`v62_${q3Key}`] = await bakeDump(pq3, 4096, `abl4k_${q3Key}_${id}`);
      }
    }
    jobs4k[id] = entry;
    console.log(`[Ablation Dawn 4K] ${id}: old=${entry.v61PresetWithV62Bc7.bytes} B | new=${entry.v62_1024q4.bytes} B`);
  }

  s6k.dispose();
  const leakCheck = s6k.ledger.snapshot();
  device.destroy();
  if (leakCheck.liveBytes !== 0 || leakCheck.activeHandles !== 0) {
    throw new Error(`Ablation GPU leak detected: ${JSON.stringify(leakCheck)}`);
  }

  // Phase 3: Score everything in CUDA Python + render side-by-side proof PNG!
  const pyScoreCode = `
import json, math, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
import importlib.util

cfg = json.loads(sys.stdin.read())
sys.path.insert(0, str(Path(cfg["toolsDir"])))
spec = importlib.util.spec_from_file_location("bw", str(Path(cfg["toolsDir"]) / "bench-vs-codecs-worker.py"))
bw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bw)
vw = bw.vw

def load_gt(paths, size):
    d = vw._load_full_sq_img(paths["diff"], size, "RGB")
    n = vw._load_full_sq_img(paths["nor"], size, "RGB")
    a = vw._load_full_sq_img(paths["arm"], size, "RGB")
    return d, n, a

def score_1k(p0, p1, d, n, a, vgg_dev):
    t0 = np.fromfile(p0, np.uint8).reshape(1024, 1024, 4)
    t1 = np.fromfile(p1, np.uint8).reshape(1024, 1024, 4)
    return bw.score_maps_vs_gt(t0[..., :3], t1[..., :2], t0[..., 3], d, n, a, None, vgg_dev=vgg_dev)

def fine_contrast(rgb_u8):
    h, w, _ = rgb_u8.shape
    c = min(512, h, w)
    y0, x0 = (h - c) // 2, (w - c) // 2
    crop = rgb_u8[y0:y0+c, x0:x0+c].astype(np.float32)
    luma = 0.299 * crop[..., 0] + 0.587 * crop[..., 1] + 0.114 * crop[..., 2]
    hp = luma[1:-1, 1:-1] - 0.25 * (luma[:-2, 1:-1] + luma[2:, 1:-1] + luma[1:-1, :-2] + luma[1:-1, 2:])
    return float(np.std(hp))

def score_4k(p0, p1, d4, n4, a4, b_bil, b_bic, fc_gt):
    t0 = np.fromfile(p0, np.uint8).reshape(4096, 4096, 4)
    t1 = np.fromfile(p1, np.uint8).reshape(4096, 4096, 4)
    diff = (t0[..., :3].astype(np.float32) - d4.astype(np.float32)) / 255.0
    mse = float(np.mean(diff * diff))
    psnr = 99.0 if mse <= 1e-12 else 10.0 * math.log10(1.0 / mse)

    nx_s = (t1[::2, ::2, 0].astype(np.float32) / 255.0) * 2.0 - 1.0
    ny_s = (t1[::2, ::2, 1].astype(np.float32) / 255.0) * 2.0 - 1.0
    nz_s = np.sqrt(np.maximum(1.0 - np.minimum(nx_s * nx_s + ny_s * ny_s, 0.99), 1e-4))
    ls = np.sqrt(nx_s * nx_s + ny_s * ny_s + nz_s * nz_s)
    nx_g = (n4[::2, ::2, 0].astype(np.float32) / 255.0) * 2.0 - 1.0
    ny_g = (n4[::2, ::2, 1].astype(np.float32) / 255.0) * 2.0 - 1.0
    nz_g = np.sqrt(np.maximum(1.0 - np.minimum(nx_g * nx_g + ny_g * ny_g, 0.99), 1e-4))
    lg = np.sqrt(nx_g * nx_g + ny_g * ny_g + nz_g * nz_g)
    ndot = np.clip((nx_s/ls)*(nx_g/lg) + (ny_s/ls)*(ny_g/lg) + (nz_s/ls)*(nz_g/lg), -1.0, 1.0)
    nrm_deg = float(np.mean(np.degrees(np.arccos(ndot))))

    rgh_s = np.clip(t0[::2, ::2, 3].astype(np.float32) / 255.0, 0.045, 0.98)
    rgh_g = np.clip(a4[::2, ::2, 1].astype(np.float32) / 255.0, 0.045, 0.98)
    rgh_mae = float(np.mean(np.abs(rgh_s - rgh_g)))
    fc = fine_contrast(t0[..., :3])

    # Center 512x512 crop MS-SSIM & LPIPS for 4K perceptual fidelity
    c_syn = np.ascontiguousarray(t0[1792:2304, 1792:2304, :3])
    c_gt  = np.ascontiguousarray(d4[1792:2304, 1792:2304, :3])
    ms = vw.compute_ms_ssim(c_syn, c_gt)
    lp, _ = vw.compute_vgg19_lpips(c_syn, c_gt, device=cfg["vggDevice"])

    return {
        "albedoPsnr4kDb": round(psnr, 2),
        "deltaVs1kBilinearDb": round(psnr - b_bil, 2),
        "deltaVs1kBicubicDb": round(psnr - b_bic, 2),
        "beats1kBicubic": bool(psnr > b_bic),
        "normalAng4kDeg": round(nrm_deg, 2),
        "roughnessMae4k": round(rgh_mae, 4),
        "fineContrastRatio4k": round(fc / max(fc_gt, 1e-6), 3),
        "center512MsSsim": round(ms, 4),
        "center512VggLpips": round(lp, 4),
    }

out_1k = {}
for mid, j in cfg["jobs1k"].items():
    d, n, a = load_gt(cfg["gtPaths"][mid], 1024)
    old_m = j["v61PresetWithV62Bc7"]
    new_m = j["v62Full"]
    out_1k[mid] = {
        "v610_baseline_bc7": cfg["v61Baseline1k"][mid],
        "v610_preset_with_v62_bc7": {
            "bytes": old_m["bytes"], "G0": old_m["G0"], "G1": old_m["G1"],
            "rgba8": score_1k(old_m["pRawT0"], old_m["pRawT1"], d, n, a, cfg["vggDevice"]),
            "bc7":   score_1k(old_m["pBcT0"],  old_m["pBcT1"],  d, n, a, cfg["vggDevice"]),
        },
        "v62_full": {
            "bytes": new_m["bytes"], "G0": new_m["G0"], "G1": new_m["G1"],
            "rgba8": score_1k(new_m["pRawT0"], new_m["pRawT1"], d, n, a, cfg["vggDevice"]),
            "bc7":   score_1k(new_m["pBcT0"],  new_m["pBcT1"],  d, n, a, cfg["vggDevice"]),
        },
    }
    with Image.open(cfg["gtPaths"][mid]["diff"]) as _im_chk:
        _w_chk, _h_chk = _im_chk.size
    if _h_chk >= _w_chk + 384:
        ot0_f = np.fromfile(old_m["pBcT0"], np.uint8).reshape(1024, 1024, 4)[..., :3].astype(np.float32)
        nt0_f = np.fromfile(new_m["pBcT0"], np.uint8).reshape(1024, 1024, 4)[..., :3].astype(np.float32)
        gt_f = d.astype(np.float32)
        def _psnr_sub(x, y):
            return round(10.0 * math.log10(255.0**2 / max(float(np.mean((x - y) ** 2)), 1e-12)), 2)
        out_1k[mid]["tallRectVerticalWrapAudit"] = {
            "sourceDimensions": [_w_chk, _h_chk],
            "note": "Trainer applies 384-px (96-px at 1K) C^1 vertical overlap cross-fade for seamless T^2 wrapping; v6.1.0 preset predated wrap fix so rows 0..96 had a hard seam.",
            "nonCrossfadeRows96_1024Bc7PsnrDb": {
                "v610_preset_with_v62_bc7": _psnr_sub(ot0_f[96:], gt_f[96:]),
                "v62_full": _psnr_sub(nt0_f[96:], gt_f[96:]),
            },
            "verticalSeamRow0Vs1023MaeU8": {
                "v610_preset_with_v62_bc7": round(float(np.abs(ot0_f[0] - ot0_f[-1]).mean()), 2),
                "v62_full": round(float(np.abs(nt0_f[0] - nt0_f[-1]).mean()), 2),
            },
        }

out_4k = {}
for mid, variants in cfg["jobs4k"].items():
    d4, n4, a4 = load_gt(cfg["gtPaths"][mid], 4096)
    d1 = vw._load_full_sq_img(cfg["gtPaths"][mid]["diff"], 1024, "RGB")
    up_bil = np.asarray(Image.fromarray(d1).resize((4096, 4096), Image.Resampling.BILINEAR), np.uint8)
    up_bic = np.asarray(Image.fromarray(d1).resize((4096, 4096), Image.Resampling.BICUBIC), np.uint8)
    def _p4(x):
        df = (x.astype(np.float32) - d4.astype(np.float32)) / 255.0
        return 10.0 * math.log10(1.0 / max(float(np.mean(df * df)), 1e-12))
    b_bil = round(_p4(up_bil), 2)
    b_bic = round(_p4(up_bic), 2)
    fc_gt = fine_contrast(d4)
    res_v = {"baseline1kBilinear4kDb": b_bil, "baseline1kBicubic4kDb": b_bic}
    for vk, info in variants.items():
        res_v[vk] = {
            "bytes": info["bytes"], "G0": info["G0"], "G1": info["G1"],
            "rgba8": score_4k(info["pRawT0"], info["pRawT1"], d4, n4, a4, b_bil, b_bic, fc_gt),
            "bc7":   score_4k(info["pBcT0"],  info["pBcT1"],  d4, n4, a4, b_bil, b_bic, fc_gt),
        }
    out_4k[mid] = res_v

# Render side-by-side before-vs-after visual proof sheet (evidence/v62-before-after-ablation.png)
# Top 4 rows: 1K (pebbles, red_brick, veined_marble, palm_bark) 1:1 320x320 center crops
# Columns: Source | v6.1.0 BC7 Albedo | v6.2 BC7 Albedo | v6.1.0 Normal | v6.2 Normal
tile = 320
pad = 12
hdr_h = 44
row_h = tile + 30
cols = 5
rows = len(cfg["ids1k"]) + len(cfg["ids4k"])
canvas_w = pad + cols * (tile + pad)
canvas_h = hdr_h + pad + rows * (row_h + pad)
canvas = Image.new("RGB", (canvas_w, canvas_h), (18, 20, 24))
draw = ImageDraw.Draw(canvas)
headers = ["Source Albedo (1:1 Crop)", "v6.1.0 Post-BC7 Albedo", "v6.2 Post-BC7 Albedo", "v6.1.0 Post-BC7 Normal", "v6.2 Post-BC7 Normal"]
for ci, htxt in enumerate(headers):
    draw.text((pad + ci * (tile + pad) + 6, 14), htxt, fill=(235, 240, 248))

def nrm_vis(t1_crop):
    nx = (t1_crop[..., 0].astype(np.float32) / 255.0) * 2.0 - 1.0
    ny = (t1_crop[..., 1].astype(np.float32) / 255.0) * 2.0 - 1.0
    nz = np.sqrt(np.maximum(1.0 - np.minimum(nx * nx + ny * ny, 0.99), 0.04))
    rgb = np.stack([t1_crop[..., 0], t1_crop[..., 1], np.clip(np.round((nz * 0.5 + 0.5) * 255.0), 0, 255).astype(np.uint8)], axis=-1)
    return Image.fromarray(rgb)

r_idx = 0
for mid in cfg["ids1k"]:
    y0 = hdr_h + pad + r_idx * (row_h + pad)
    d, _, _ = load_gt(cfg["gtPaths"][mid], 1024)
    old_m = cfg["jobs1k"][mid]["v61PresetWithV62Bc7"]
    new_m = cfg["jobs1k"][mid]["v62Full"]
    ot0 = np.fromfile(old_m["pBcT0"], np.uint8).reshape(1024, 1024, 4)
    ot1 = np.fromfile(old_m["pBcT1"], np.uint8).reshape(1024, 1024, 4)
    nt0 = np.fromfile(new_m["pBcT0"], np.uint8).reshape(1024, 1024, 4)
    nt1 = np.fromfile(new_m["pBcT1"], np.uint8).reshape(1024, 1024, 4)
    s0 = (1024 - tile) // 2
    imgs = [
        Image.fromarray(d[s0:s0+tile, s0:s0+tile]),
        Image.fromarray(ot0[s0:s0+tile, s0:s0+tile, :3]),
        Image.fromarray(nt0[s0:s0+tile, s0:s0+tile, :3]),
        nrm_vis(ot1[s0:s0+tile, s0:s0+tile]),
        nrm_vis(nt1[s0:s0+tile, s0:s0+tile]),
    ]
    o_base = out_1k[mid]["v610_baseline_bc7"]
    n_bc = out_1k[mid]["v62_full"]["bc7"]
    lbl = f"[1K] {mid} | v6.1.0: {o_base['albedoPsnrDb']:.2f} dB, {o_base['normalAngMeanDeg']:.2f} deg, LPIPS {o_base['vggLpips']:.4f}  ->  v6.2: {n_bc['albedoPsnrDb']:.2f} dB, {n_bc['normalAngMeanDeg']:.2f} deg, LPIPS {n_bc['vggLpips']:.4f}"
    draw.text((pad + 4, y0), lbl, fill=(140, 225, 190))
    for ci, im in enumerate(imgs):
        canvas.paste(im, (pad + ci * (tile + pad), y0 + 22))
    r_idx += 1

for mid in cfg["ids4k"]:
    y0 = hdr_h + pad + r_idx * (row_h + pad)
    d4, _, _ = load_gt(cfg["gtPaths"][mid], 4096)
    old_m = cfg["jobs4k"][mid]["v61PresetWithV62Bc7"]
    new_m = cfg["jobs4k"][mid]["v62_1024q4"]
    ot0 = np.fromfile(old_m["pBcT0"], np.uint8).reshape(4096, 4096, 4)
    ot1 = np.fromfile(old_m["pBcT1"], np.uint8).reshape(4096, 4096, 4)
    nt0 = np.fromfile(new_m["pBcT0"], np.uint8).reshape(4096, 4096, 4)
    nt1 = np.fromfile(new_m["pBcT1"], np.uint8).reshape(4096, 4096, 4)
    s0 = (4096 - tile) // 2
    imgs = [
        Image.fromarray(d4[s0:s0+tile, s0:s0+tile]),
        Image.fromarray(ot0[s0:s0+tile, s0:s0+tile, :3]),
        Image.fromarray(nt0[s0:s0+tile, s0:s0+tile, :3]),
        nrm_vis(ot1[s0:s0+tile, s0:s0+tile]),
        nrm_vis(nt1[s0:s0+tile, s0:s0+tile]),
    ]
    om = out_4k[mid]["v61PresetWithV62Bc7"]["bc7"]
    nm = out_4k[mid]["v62_1024q4"]["bc7"]
    lbl = f"[4K] {mid} | v6.1.0 4K: {om['albedoPsnr4kDb']:.2f} dB, {om['normalAng4kDeg']:.2f} deg, FC {om['fineContrastRatio4k']:.2f}x  ->  v6.2 4K: {nm['albedoPsnr4kDb']:.2f} dB, {nm['normalAng4kDeg']:.2f} deg, FC {nm['fineContrastRatio4k']:.2f}x (1K-bic {out_4k[mid]['baseline1kBicubic4kDb']:.2f})"
    draw.text((pad + 4, y0), lbl, fill=(140, 200, 255))
    for ci, im in enumerate(imgs):
        canvas.paste(im, (pad + ci * (tile + pad), y0 + 22))
    r_idx += 1

canvas.save(cfg["proofPng"])
print(json.dumps({"ablation1k": out_1k, "ablation4k": out_4k}))
`;

  const gtPaths = {};
  for (const id of new Set([...IDS_1K, ...IDS_4K])) {
    const m = matById[id];
    gtPaths[id] = {
      diff: resolveMatFile(benchDir, m.files.diff.name),
      nor: resolveMatFile(benchDir, m.files.nor.name),
      arm: resolveMatFile(benchDir, m.files.arm.name),
    };
  }
  const v61Baseline1k = {};
  for (const id of IDS_1K) {
    const c = v61ById[id].codecs.s6k_ntc;
    v61Baseline1k[id] = { bytes: c.totalBytes, ...c.bc7Metrics };
  }

  const scored = runPythonInline(pyScoreCode, {
    toolsDir: __dirname,
    vggDevice,
    ids1k: IDS_1K,
    ids4k: IDS_4K,
    gtPaths,
    jobs1k,
    jobs4k,
    v61Baseline1k,
    proofPng,
  });

  const report = {
    timestamp: new Date().toISOString(),
    supportsBC,
    vggDevice,
    leakCheck,
    description: 'Synth-6K v6.2 Controlled Before-vs-After Ablation: isolates Phase A (normal-aware BC7 Mode 4/5/6) and Phase A+B (fixed Stage 1 schedule + asymmetric zero-aligned quantization + multi-scale Laplacian/NormalXY HF loss + normal-aware BC7) at matching grid sizes.',
    ablation1k: scored.ablation1k,
    ablation4k: scored.ablation4k,
  };
  writeFileSync(outJson, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(`\nSaved ablation JSON -> ${outJson}`);
  console.log(`Saved ablation visual proof -> ${proofPng}`);
}

// ============================================================================
// MODE 2: PHASE C 10-MATERIAL UNSEEN 4K BENCHMARK + ADAPTIVE BUDGET VALIDATION
// ============================================================================
async function runUnseen({ unseenPresetsDir, basisuExe, basisWasmDir, workDir, outJson, proofPng, vggDevice }) {
  const unseenDir = path.join(ROOT, 'datasets', 'pbr-unseen-4k');
  const manifest = JSON.parse(readFileSync(path.join(unseenDir, 'manifest.json'), 'utf8'));
  const mats = manifest.materials;
  const size1k = 1024;
  mkdirSync(workDir, { recursive: true });

  // Phase 1 (CPU): Encode AVIF (matched to Blueprint, matched to NTC-1K, q=80) & KTX2 (ETC1S q=160, UASTC+Zstd)
  const py = createPyWorker('bench-vs-codecs-worker.py');
  const phase1 = {};
  for (const mat of mats) {
    const id = mat.id;
    const diffPath = resolveMatFile(unseenDir, mat.files.diff.name);
    const norPath = resolveMatFile(unseenDir, mat.files.nor.name);
    const armPath = resolveMatFile(unseenDir, mat.files.arm.name);
    const mWork = path.join(workDir, id);
    mkdirSync(mWork, { recursive: true });

    const bpPath = path.join(unseenPresetsDir, 'blueprint', `${id}.s6k`);
    const ntcPath = path.join(unseenPresetsDir, 'ntc', `${id}.s6k`);
    const ntc4kPath = path.join(unseenPresetsDir, 'ntc-4k', `${id}.s6k`);
    const bpBytes = readFileSync(bpPath).byteLength;
    const ntcBytes = readFileSync(ntcPath).byteLength;
    const ntc4kBytes = readFileSync(ntc4kPath).byteLength;

    const common = { size: size1k, workDir: mWork, diffPath, norPath, armPath, opacityPath: null, emissivePath: null, hasAniso: false };
    const avif = {
      avif_bp_budget: await py.call({ op: 'prep_avif', tag: 'avif_bp_budget', ...common, budgetBytes: bpBytes }),
      avif_ntc_budget: await py.call({ op: 'prep_avif', tag: 'avif_ntc_budget', ...common, budgetBytes: ntcBytes }),
      avif_hq_q80: await py.call({ op: 'prep_avif', tag: 'avif_hq_q80', ...common, fixedQuality: 80 }),
    };
    const ktx2 = {
      ktx2_etc1s_q160: await py.call({ op: 'prep_ktx2', tag: 'ktx2_etc1s_q160', basisuExe, ...common, mode: 'etc1s', etc1sQuality: 160 }),
      ktx2_uastc_zstd: await py.call({ op: 'prep_ktx2', tag: 'ktx2_uastc_zstd', basisuExe, ...common, mode: 'uastc', uastcLevel: 2, uastcRdoL: 2.0 }),
    };
    phase1[id] = { id, mat, common, paths: { bpPath, ntcPath, ntc4kPath }, sizes: { bpBytes, ntcBytes, ntc4kBytes }, avif, ktx2 };
    console.log(
      `[Unseen Phase 1 CPU] ${id.padEnd(16)} | BP=${(bpBytes / 1024).toFixed(0)}K NTC=${(ntcBytes / 1024).toFixed(0)}K 4K=${(ntc4kBytes / 1048576).toFixed(2)}M | `
      + `AVIF_BP=${(avif.avif_bp_budget.totalBytes / 1024).toFixed(0)}K AVIF_NTC=${(avif.avif_ntc_budget.totalBytes / 1024).toFixed(0)}K | `
      + `ETC1S=${(ktx2.ktx2_etc1s_q160.totalBytes / 1024).toFixed(0)}K UASTC=${(ktx2.ktx2_uastc_zstd.totalBytes / 1024).toFixed(0)}K`,
    );
  }
  py.close();

  // Phase 2 (Dawn WebGPU RTX 3060, 0 B leak verified!)
  const basisMod = await loadBasisWasm(basisWasmDir);
  const { device, supportsBC } = await createDawnDevice();
  const s6k = createGelatinSynth6k(device, { label: 'v62-unseen' });
  await s6k.ensureReady({ nca: true, v5Ext: true, v6Ntc: true });
  const hwDecodeLayer = await createHwDecoder(device, s6k);

  async function avifGpuBc7(rawT0, rawT1) {
    const mipCount = Math.floor(Math.log2(size1k)) + 1;
    const srcA = s6k.ledger.createTexture({ size: [size1k, size1k, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }, 'verify-tmp');
    const srcB = s6k.ledger.createTexture({ size: [size1k, size1k, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }, 'verify-tmp');
    const dstBc = s6k.ledger.createTexture({
      size: [size1k, size1k, 2], mipLevelCount: mipCount,
      format: supportsBC ? 'bc7-rgba-unorm' : 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    }, 'verify-tmp');
    device.queue.writeTexture({ texture: srcA }, rawT0, { bytesPerRow: size1k * 4, rowsPerImage: size1k }, [size1k, size1k, 1]);
    device.queue.writeTexture({ texture: srcB }, rawT1, { bytesPerRow: size1k * 4, rowsPerImage: size1k }, [size1k, size1k, 1]);
    await s6k.baker.encodeRGBA8LayerPair(srcA, srcB, dstBc, 0, 1, {
      size: size1k, generateMips: true, mipCount, bcModeA: 'color', bcModeB: 'normal', wait: true,
    });
    const bcT0 = supportsBC ? await hwDecodeLayer(dstBc, 0, size1k) : rawT0;
    const bcT1 = supportsBC ? await hwDecodeLayer(dstBc, 1, size1k) : rawT1;
    srcA.destroy(); srcB.destroy(); dstBc.destroy();
    return { bcT0, bcT1 };
  }

  const gpuDumps = {};
  for (const mat of mats) {
    const id = mat.id;
    const p1 = phase1[id];
    const mWork = p1.common.workDir;
    const entry = { codecs1k: {}, ntc4k: null, blueprint4kCropPath: null, ntc1k4kCropPath: null };

    // 1. Synth-6K Blueprint & NTC-1K at 1024^2 post-BC7 (+ 4096^2 RGBA8 crops for visual comparison!)
    for (const [ck, s6kPath] of [['s6k_blueprint', p1.paths.bpPath], ['s6k_ntc', p1.paths.ntcPath]]) {
      const bin = readFileSync(s6kPath);
      const dec = decodeS6k(bin);
      const mBc = await s6k.bakeMaterial(dec, { size: size1k, format: supportsBC ? 'bc7' : 'rgba8', generateMips: true });
      const bcT0 = supportsBC ? await hwDecodeLayer(mBc.tex0, 0, size1k) : await mBc.readMipRGBA8(0, 0);
      const bcT1 = supportsBC ? await hwDecodeLayer(mBc.tex1, 0, size1k) : await mBc.readMipRGBA8(1, 0);
      mBc.destroy();
      const pT0 = path.join(mWork, `${ck}_1k_bc_t0.raw`);
      const pT1 = path.join(mWork, `${ck}_1k_bc_t1.raw`);
      writeFileSync(pT0, bcT0);
      writeFileSync(pT1, bcT1);

      // Also bake 4096^2 RGBA8 (tiled) once so the 4K visual proof sheet compares real 4K output of Blueprint & NTC-1K vs NTC-4K!
      const m4 = await s6k.bakeMaterial(dec, { size: 4096, mode: 'tiled', format: 'rgba8', generateMips: false });
      const r4 = await m4.readMipRGBA8(0, 0);
      m4.destroy();
      const p4 = path.join(mWork, `${ck}_4k_raw_t0.raw`);
      writeFileSync(p4, r4);

      const n = dec.sections.NTCB;
      entry.codecs1k[ck] = {
        totalBytes: bin.byteLength,
        G0: [n.W0, n.H0, n.C0, n.bits0],
        G1: [n.W1, n.H1, n.C1, n.bits1],
        vramMiB: round((2 * mipChainBytesBC(size1k, 16)) / 1048576, 2),
        t0Path: pT0,
        t1Path: pT1,
        raw4kT0Path: p4,
      };
    }

    // 2. Synth-6K NTC-4K at BOTH 4096^2 RGBA8 and 4096^2 post-BC7 (+ 1024^2 post-BC7!)
    {
      const bin4 = readFileSync(p1.paths.ntc4kPath);
      const dec4 = decodeS6k(bin4);
      const n4 = dec4.sections.NTCB;

      const m4Raw = await s6k.bakeMaterial(dec4, { size: 4096, mode: 'tiled', format: 'rgba8', generateMips: false });
      const raw4T0 = await m4Raw.readMipRGBA8(0, 0);
      const raw4T1 = await m4Raw.readMipRGBA8(1, 0);
      m4Raw.destroy();

      const m4Bc = await s6k.bakeMaterial(dec4, { size: 4096, mode: 'tiled', format: supportsBC ? 'bc7' : 'rgba8', generateMips: false });
      const bc4T0 = supportsBC ? await hwDecodeLayer(m4Bc.tex0, 0, 4096) : raw4T0;
      const bc4T1 = supportsBC ? await hwDecodeLayer(m4Bc.tex1, 0, 4096) : raw4T1;
      m4Bc.destroy();

      const p4RawT0 = path.join(mWork, 's6k_ntc4k_4k_raw_t0.raw');
      const p4RawT1 = path.join(mWork, 's6k_ntc4k_4k_raw_t1.raw');
      const p4BcT0 = path.join(mWork, 's6k_ntc4k_4k_bc_t0.raw');
      const p4BcT1 = path.join(mWork, 's6k_ntc4k_4k_bc_t1.raw');
      writeFileSync(p4RawT0, raw4T0);
      writeFileSync(p4RawT1, raw4T1);
      writeFileSync(p4BcT0, bc4T0);
      writeFileSync(p4BcT1, bc4T1);

      entry.ntc4k = {
        totalBytes: bin4.byteLength,
        G0: [n4.W0, n4.H0, n4.C0, n4.bits0],
        G1: [n4.W1, n4.H1, n4.C1, n4.bits1],
        vs4kTwoTexBc7Mip0Ratio: round((2 * 16 * 1048576) / bin4.byteLength, 2),
        vs4kTwoTexBc7MippedRatio: round((2 * mipChainBytesBC(4096, 16)) / bin4.byteLength, 2),
        p4RawT0, p4RawT1, p4BcT0, p4BcT1,
      };
    }

    // 3. AVIF GPU BC7 encode
    for (const [ak, aInfo] of Object.entries(p1.avif)) {
      const rawT0 = readFileSync(aInfo.rawT0Path);
      const rawT1 = readFileSync(aInfo.rawT1Path);
      const { bcT0, bcT1 } = await avifGpuBc7(rawT0, rawT1);
      const pBcT0 = path.join(mWork, `${ak}_bc_t0.raw`);
      const pBcT1 = path.join(mWork, `${ak}_bc_t1.raw`);
      writeFileSync(pBcT0, bcT0);
      writeFileSync(pBcT1, bcT1);
      entry.codecs1k[ak] = {
        totalBytes: aInfo.totalBytes,
        quality: aInfo.quality,
        vramRgba8GltfMiB: round((aInfo.mapCount * mipChainBytesRGBA8(size1k)) / 1048576, 2),
        vramBc7PackedMiB: round((2 * mipChainBytesBC(size1k, 16)) / 1048576, 2),
        rawT0Path: aInfo.rawT0Path,
        rawT1Path: aInfo.rawT1Path,
        t0Path: pBcT0,
        t1Path: pBcT1,
      };
    }

    // 4. KTX2 WASM transcode verification
    for (const [kk, kInfo] of Object.entries(p1.ktx2)) {
      let wasmMs = null;
      if (basisMod) {
        const tr = transcodeKtx2WasmToBc7(basisMod, kInfo.ktx2Paths, 2);
        wasmMs = tr.wasmTranscodeMs;
      }
      entry.codecs1k[kk] = {
        totalBytes: kInfo.totalBytes,
        vramBc7GltfMiB: round((kInfo.mapCount * mipChainBytesBC(size1k, 16)) / 1048576, 2),
        wasmTranscodeMs: wasmMs,
        t0Path: kInfo.bc7T0Path,
        t1Path: kInfo.bc7T1Path,
      };
    }

    gpuDumps[id] = entry;
    console.log(`[Unseen Phase 2 Dawn] ${id.padEnd(16)} baked 1K BP/NTC + 4K NTC-4K (RGBA8 & BC7) + AVIF BC7.`);
  }

  s6k.dispose();
  const leakCheck = s6k.ledger.snapshot();
  device.destroy();
  if (leakCheck.liveBytes !== 0 || leakCheck.activeHandles !== 0) {
    throw new Error(`Unseen Phase 2 GPU leak detected: ${JSON.stringify(leakCheck)}`);
  }

  // Phase 3 (CUDA PyTorch scoring + 4K crops PNG proof sheet!)
  const pyScoreUnseen = `
import json, math, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
import importlib.util

cfg = json.loads(sys.stdin.read())
sys.path.insert(0, str(Path(cfg["toolsDir"])))
spec = importlib.util.spec_from_file_location("bw", str(Path(cfg["toolsDir"]) / "bench-vs-codecs-worker.py"))
bw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bw)
vw = bw.vw

def fine_contrast(rgb_u8):
    h, w, _ = rgb_u8.shape
    c = min(512, h, w)
    y0, x0 = (h - c) // 2, (w - c) // 2
    crop = rgb_u8[y0:y0+c, x0:x0+c].astype(np.float32)
    luma = 0.299 * crop[..., 0] + 0.587 * crop[..., 1] + 0.114 * crop[..., 2]
    hp = luma[1:-1, 1:-1] - 0.25 * (luma[:-2, 1:-1] + luma[2:, 1:-1] + luma[1:-1, :-2] + luma[1:-1, 2:])
    return float(np.std(hp))

def score_4k(p0, p1, d4, n4, a4, b_bil, b_bic, fc_gt, vgg_dev):
    t0 = np.fromfile(p0, np.uint8).reshape(4096, 4096, 4)
    t1 = np.fromfile(p1, np.uint8).reshape(4096, 4096, 4)
    diff = (t0[..., :3].astype(np.float32) - d4.astype(np.float32)) / 255.0
    mse = float(np.mean(diff * diff))
    psnr = 99.0 if mse <= 1e-12 else 10.0 * math.log10(1.0 / mse)

    nx_s = (t1[::2, ::2, 0].astype(np.float32) / 255.0) * 2.0 - 1.0
    ny_s = (t1[::2, ::2, 1].astype(np.float32) / 255.0) * 2.0 - 1.0
    nz_s = np.sqrt(np.maximum(1.0 - np.minimum(nx_s * nx_s + ny_s * ny_s, 0.99), 1e-4))
    ls = np.sqrt(nx_s * nx_s + ny_s * ny_s + nz_s * nz_s)
    nx_g = (n4[::2, ::2, 0].astype(np.float32) / 255.0) * 2.0 - 1.0
    ny_g = (n4[::2, ::2, 1].astype(np.float32) / 255.0) * 2.0 - 1.0
    nz_g = np.sqrt(np.maximum(1.0 - np.minimum(nx_g * nx_g + ny_g * ny_g, 0.99), 1e-4))
    lg = np.sqrt(nx_g * nx_g + ny_g * ny_g + nz_g * nz_g)
    ndot = np.clip((nx_s/ls)*(nx_g/lg) + (ny_s/ls)*(ny_g/lg) + (nz_s/ls)*(nz_g/lg), -1.0, 1.0)
    nrm_deg = float(np.mean(np.degrees(np.arccos(ndot))))

    rgh_s = np.clip(t0[::2, ::2, 3].astype(np.float32) / 255.0, 0.045, 0.98)
    rgh_g = np.clip(a4[::2, ::2, 1].astype(np.float32) / 255.0, 0.045, 0.98)
    rgh_mae = float(np.mean(np.abs(rgh_s - rgh_g)))
    fc = fine_contrast(t0[..., :3])

    c_syn = np.ascontiguousarray(t0[1792:2304, 1792:2304, :3])
    c_gt  = np.ascontiguousarray(d4[1792:2304, 1792:2304, :3])
    ms = vw.compute_ms_ssim(c_syn, c_gt)
    lp, _ = vw.compute_vgg19_lpips(c_syn, c_gt, device=vgg_dev)
    return {
        "albedoPsnr4kDb": round(psnr, 2),
        "deltaVs1kBilinearDb": round(psnr - b_bil, 2),
        "deltaVs1kBicubicDb": round(psnr - b_bic, 2),
        "beats1kBilinear": bool(psnr > b_bil),
        "beats1kBicubic": bool(psnr > b_bic),
        "normalAng4kDeg": round(nrm_deg, 2),
        "roughnessMae4k": round(rgh_mae, 4),
        "fineContrastRatio4k": round(fc / max(fc_gt, 1e-6), 3),
        "center512MsSsim": round(ms, 4),
        "center512VggLpips": round(lp, 4),
    }

out_mats = []
tile = 320
pad = 10
hdr_h = 40
row_h = tile + 26
canvas = Image.new("RGB", (pad + 4 * (tile + pad), hdr_h + pad + len(cfg["items"]) * (row_h + pad)), (18, 20, 24))
draw = ImageDraw.Draw(canvas)
for ci, ht in enumerate(["4K Source (1:1 Center Crop)", "v6.2 Blueprint (<=160 KiB)", "v6.2 NTC-1K (<=1.5 MiB)", "v6.2 NTC-4K (True 4K)"]):
    draw.text((pad + ci * (tile + pad) + 4, 12), ht, fill=(235, 240, 248))

for ri, item in enumerate(cfg["items"]):
    mid = item["id"]
    d1 = vw._load_full_sq_img(item["diffPath"], 1024, "RGB")
    n1 = vw._load_full_sq_img(item["norPath"], 1024, "RGB")
    a1 = vw._load_full_sq_img(item["armPath"], 1024, "RGB")
    d4 = vw._load_full_sq_img(item["diffPath"], 4096, "RGB")
    n4 = vw._load_full_sq_img(item["norPath"], 4096, "RGB")
    a4 = vw._load_full_sq_img(item["armPath"], 4096, "RGB")

    codecs_out = {}
    for ck, cd in item["codecs1k"].items():
        t0 = np.fromfile(cd["t0Path"], np.uint8).reshape(1024, 1024, 4)
        t1 = np.fromfile(cd["t1Path"], np.uint8).reshape(1024, 1024, 4)
        bc7_m = bw.score_maps_vs_gt(t0[..., :3], t1[..., :2], t0[..., 3], d1, n1, a1, None, vgg_dev=cfg["vggDevice"])
        rec = {k: v for k, v in cd.items() if not k.endswith("Path")}
        rec["bc7Metrics"] = bc7_m
        if "rawT0Path" in cd:
            rt0 = np.fromfile(cd["rawT0Path"], np.uint8).reshape(1024, 1024, 4)
            rt1 = np.fromfile(cd["rawT1Path"], np.uint8).reshape(1024, 1024, 4)
            rec["rgba8Metrics"] = bw.score_maps_vs_gt(rt0[..., :3], rt1[..., :2], rt0[..., 3], d1, n1, a1, None, vgg_dev=cfg["vggDevice"])
        codecs_out[ck] = rec

    up_bil = np.asarray(Image.fromarray(d1).resize((4096, 4096), Image.Resampling.BILINEAR), np.uint8)
    up_bic = np.asarray(Image.fromarray(d1).resize((4096, 4096), Image.Resampling.BICUBIC), np.uint8)
    def _p4(x):
        df = (x.astype(np.float32) - d4.astype(np.float32)) / 255.0
        return 10.0 * math.log10(1.0 / max(float(np.mean(df * df)), 1e-12))
    b_bil = round(_p4(up_bil), 2)
    b_bic = round(_p4(up_bic), 2)
    fc_gt = fine_contrast(d4)
    n4d = item["ntc4k"]
    ntc4k_out = {
        "totalBytes": n4d["totalBytes"],
        "G0": n4d["G0"], "G1": n4d["G1"],
        "vs4kTwoTexBc7Mip0Ratio": n4d["vs4kTwoTexBc7Mip0Ratio"],
        "vs4kTwoTexBc7MippedRatio": n4d["vs4kTwoTexBc7MippedRatio"],
        "baseline1kBilinear4kDb": b_bil,
        "baseline1kBicubic4kDb": b_bic,
        "rgba8Metrics4k": score_4k(n4d["p4RawT0"], n4d["p4RawT1"], d4, n4, a4, b_bil, b_bic, fc_gt, cfg["vggDevice"]),
        "bc7Metrics4k":   score_4k(n4d["p4BcT0"],  n4d["p4BcT1"],  d4, n4, a4, b_bil, b_bic, fc_gt, cfg["vggDevice"]),
    }

    # Paste 1:1 320x320 center 4K crops onto visual proof sheet
    s0 = (4096 - tile) // 2
    y0 = hdr_h + pad + ri * (row_h + pad)
    bp4 = np.fromfile(item["codecs1k"]["s6k_blueprint"]["raw4kT0Path"], np.uint8).reshape(4096, 4096, 4)
    n1k4 = np.fromfile(item["codecs1k"]["s6k_ntc"]["raw4kT0Path"], np.uint8).reshape(4096, 4096, 4)
    n4k_bc = np.fromfile(n4d["p4BcT0"], np.uint8).reshape(4096, 4096, 4)
    imgs = [
        Image.fromarray(d4[s0:s0+tile, s0:s0+tile]),
        Image.fromarray(bp4[s0:s0+tile, s0:s0+tile, :3]),
        Image.fromarray(n1k4[s0:s0+tile, s0:s0+tile, :3]),
        Image.fromarray(n4k_bc[s0:s0+tile, s0:s0+tile, :3]),
    ]
    bp_m = codecs_out["s6k_blueprint"]["bc7Metrics"]
    n1_m = codecs_out["s6k_ntc"]["bc7Metrics"]
    n4_m = ntc4k_out["rgba8Metrics4k"]
    n4_b = ntc4k_out["bc7Metrics4k"]
    lbl = (
        f"{mid} ({item['category']}) | BP {codecs_out['s6k_blueprint']['totalBytes']/1024:.0f}K ({bp_m['albedoPsnrDb']:.1f}dB/{bp_m['normalAngMeanDeg']:.1f}deg) | "
        f"NTC-1K {codecs_out['s6k_ntc']['totalBytes']/1024:.0f}K ({n1_m['albedoPsnrDb']:.1f}dB/{n1_m['normalAngMeanDeg']:.1f}deg) | "
        f"NTC-4K {n4d['totalBytes']/1048576:.2f}M (4K RGBA8={n4_m['albedoPsnr4kDb']:.2f}dB BC7={n4_b['albedoPsnr4kDb']:.2f}dB vs 1K-bic={b_bic:.2f}dB, {n4_m['deltaVs1kBicubicDb']:+.2f}dB, FC={n4_m['fineContrastRatio4k']:.2f}x)"
    )
    draw.text((pad + 4, y0), lbl, fill=(140, 225, 255) if n4_m["beats1kBicubic"] else (255, 195, 130))
    for ci, im in enumerate(imgs):
        canvas.paste(im, (pad + ci * (tile + pad), y0 + 20))

    out_mats.append({
        "id": mid,
        "source": item["source"],
        "category": item["category"],
        "label": item["label"],
        "mapCount": 3,
        "codecs": codecs_out,
        "ntc4k": ntc4k_out,
    })

canvas.save(cfg["proofPng"])
print(json.dumps(out_mats))
`;

  const scoredMats = runPythonInline(pyScoreUnseen, {
    toolsDir: __dirname,
    vggDevice,
    proofPng,
    items: mats.map((m) => ({
      id: m.id,
      source: m.source,
      category: m.category,
      label: m.label,
      diffPath: phase1[m.id].common.diffPath,
      norPath: phase1[m.id].common.norPath,
      armPath: phase1[m.id].common.armPath,
      codecs1k: gpuDumps[m.id].codecs1k,
      ntc4k: gpuDumps[m.id].ntc4k,
    })),
  });

  // Aggregate 10-material totals, means, medians, head-to-head win counts
  const codecKeys = ['s6k_blueprint', 's6k_ntc', 'avif_bp_budget', 'avif_ntc_budget', 'avif_hq_q80', 'ktx2_etc1s_q160', 'ktx2_uastc_zstd'];
  const summary1k = {};
  for (const ck of codecKeys) {
    const bytes = scoredMats.map((m) => m.codecs[ck].totalBytes);
    const psnr = scoredMats.map((m) => m.codecs[ck].bc7Metrics.albedoPsnrDb);
    const nrm = scoredMats.map((m) => m.codecs[ck].bc7Metrics.normalAngMeanDeg);
    const rgh = scoredMats.map((m) => m.codecs[ck].bc7Metrics.roughnessMae);
    const ms = scoredMats.map((m) => m.codecs[ck].bc7Metrics.msSsim);
    const lp = scoredMats.map((m) => m.codecs[ck].bc7Metrics.vggLpips);
    summary1k[ck] = {
      totalBytes: bytes.reduce((a, b) => a + b, 0),
      totalMiB: round(bytes.reduce((a, b) => a + b, 0) / 1048576, 2),
      medianKiB: round(median(bytes) / 1024, 1),
      meanKiB: round(mean(bytes) / 1024, 1),
      medianPsnrDb: round(median(psnr), 2),
      meanPsnrDb: round(mean(psnr), 2),
      medianNormalDeg: round(median(nrm), 2),
      meanNormalDeg: round(mean(nrm), 2),
      medianRoughnessMae: round(median(rgh), 4),
      meanRoughnessMae: round(mean(rgh), 4),
      medianMsSsim: round(median(ms), 4),
      meanMsSsim: round(mean(ms), 4),
      medianLpips: round(median(lp), 4),
      meanLpips: round(mean(lp), 4),
    };
  }

  // 4K summary
  const summary4k = {
    totalBytes: scoredMats.reduce((s, m) => s + m.ntc4k.totalBytes, 0),
    totalMiB: round(scoredMats.reduce((s, m) => s + m.ntc4k.totalBytes, 0) / 1048576, 2),
    medianMiB: round(median(scoredMats.map((m) => m.ntc4k.totalBytes)) / 1048576, 2),
    meanMiB: round(mean(scoredMats.map((m) => m.ntc4k.totalBytes)) / 1048576, 2),
    beats1kBilinearRgba8: scoredMats.filter((m) => m.ntc4k.rgba8Metrics4k.beats1kBilinear).length,
    beats1kBicubicRgba8: scoredMats.filter((m) => m.ntc4k.rgba8Metrics4k.beats1kBicubic).length,
    beats1kBilinearBc7: scoredMats.filter((m) => m.ntc4k.bc7Metrics4k.beats1kBilinear).length,
    beats1kBicubicBc7: scoredMats.filter((m) => m.ntc4k.bc7Metrics4k.beats1kBicubic).length,
    medianPsnr4kRgba8Db: round(median(scoredMats.map((m) => m.ntc4k.rgba8Metrics4k.albedoPsnr4kDb)), 2),
    medianPsnr4kBc7Db: round(median(scoredMats.map((m) => m.ntc4k.bc7Metrics4k.albedoPsnr4kDb)), 2),
    median1kBicubic4kDb: round(median(scoredMats.map((m) => m.ntc4k.baseline1kBicubic4kDb)), 2),
    medianDeltaVs1kBicubicRgba8Db: round(median(scoredMats.map((m) => m.ntc4k.rgba8Metrics4k.deltaVs1kBicubicDb)), 2),
    medianNormal4kRgba8Deg: round(median(scoredMats.map((m) => m.ntc4k.rgba8Metrics4k.normalAng4kDeg)), 2),
    medianNormal4kBc7Deg: round(median(scoredMats.map((m) => m.ntc4k.bc7Metrics4k.normalAng4kDeg)), 2),
    medianFineContrastRatio4k: round(median(scoredMats.map((m) => m.ntc4k.rgba8Metrics4k.fineContrastRatio4k)), 3),
  };

  // Run adaptive pack optimizer (`optimiseMaterials`) matching KTX2 ETC1S q=160's exact total bytes on 100% UNSEEN materials!
  const etc1sTotalBytes = summary1k.ktx2_etc1s_q160.totalBytes;
  const plannerInputs = candidatesFromBenchmarkJson({ materials: scoredMats }, ['blueprint', 'ntc']);
  const adaptiveValidation = {
    matchedBudgetReference: 'ktx2_etc1s_q160',
    budgetBytes: etc1sTotalBytes,
    budgetMiB: round(etc1sTotalBytes / 1048576, 2),
    ktx2Etc1sQ160Baseline: summary1k.ktx2_etc1s_q160,
    plans: {},
  };
  for (const prio of ['balanced', 'colour', 'normals']) {
    const plan = optimiseMaterials(plannerInputs, { budgetBytes: etc1sTotalBytes, priority: prio });
    adaptiveValidation.plans[prio] = {
      solver: plan.solver,
      totalBytes: plan.totalBytes,
      totalMiB: plan.totalMiB,
      utilization: plan.utilization,
      tierCounts: plan.summary.tierCounts,
      meanPsnrDb: plan.summary.meanPsnr,
      meanNormalDeg: plan.summary.meanNormalErrDeg,
      meanRoughnessMae: plan.summary.meanRoughnessMae,
      meanMsSsim: plan.summary.meanMsSsim,
      meanLpips: plan.summary.meanLpips,
      deltaPsnrVsEtc1s: round(plan.summary.meanPsnr - summary1k.ktx2_etc1s_q160.meanPsnrDb, 2),
      deltaNormalVsEtc1s: round(plan.summary.meanNormalErrDeg - summary1k.ktx2_etc1s_q160.meanNormalDeg, 2),
      selections: plan.selections.map((s) => ({ id: s.id, tier: s.tier, bytes: s.bytes })),
    };
  }

  const out = {
    timestamp: new Date().toISOString(),
    dataset: manifest.name,
    count: scoredMats.length,
    overlapWithPbrBench: 0,
    size1k,
    supportsBC,
    vggDevice,
    leakCheck,
    summary1k,
    summary4k,
    adaptiveBudgetValidation: adaptiveValidation,
    materials: scoredMats,
  };
  writeFileSync(outJson, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(`\nSaved unseen 10-material benchmark JSON -> ${outJson}`);
  console.log(`Saved unseen 10-material 4K proof sheet -> ${proofPng}`);
}

async function main() {
  const args = process.argv.slice(2);
  let mode = 'unseen';
  let ablationDir = '';
  let unseenPresetsDir = '';
  let basisuExe = process.env.BASISU_EXE || 'basisu';
  let basisWasmDir = process.env.BASIS_WASM_DIR || '';
  let workDir = path.join(os.tmpdir(), `s6k-v62-bench-${Date.now()}`);
  let vggDevice = 'cuda';
  let outJson = '';
  let proofPng = '';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--mode' && args[i + 1]) mode = args[++i];
    else if (args[i] === '--ablation-dir' && args[i + 1]) ablationDir = path.resolve(args[++i]);
    else if (args[i] === '--unseen-presets-dir' && args[i + 1]) unseenPresetsDir = path.resolve(args[++i]);
    else if (args[i] === '--basisu' && args[i + 1]) basisuExe = args[++i];
    else if (args[i] === '--basis-wasm-dir' && args[i + 1]) basisWasmDir = args[++i];
    else if (args[i] === '--work-dir' && args[i + 1]) workDir = path.resolve(args[++i]);
    else if (args[i] === '--vgg-cpu') vggDevice = 'cpu';
    else if (args[i] === '--out' && args[i + 1]) outJson = path.resolve(args[++i]);
    else if (args[i] === '--proof-png' && args[i + 1]) proofPng = path.resolve(args[++i]);
  }

  mkdirSync(EVIDENCE_DIR, { recursive: true });
  if (mode === 'ablation') {
    await runAblation({
      ablationDir,
      workDir,
      outJson: outJson || path.join(EVIDENCE_DIR, 'v62-ablation.json'),
      proofPng: proofPng || path.join(EVIDENCE_DIR, 'v62-before-after-ablation.png'),
      vggDevice,
    });
  } else if (mode === 'unseen') {
    await runUnseen({
      unseenPresetsDir,
      basisuExe,
      basisWasmDir,
      workDir,
      outJson: outJson || path.join(EVIDENCE_DIR, 'benchmark-v62-unseen-10.json'),
      proofPng: proofPng || path.join(EVIDENCE_DIR, 'v62-unseen-10-4k-crops.png'),
      vggDevice,
    });
  } else {
    throw new Error(`Unknown --mode: ${mode} (expected ablation|unseen)`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
