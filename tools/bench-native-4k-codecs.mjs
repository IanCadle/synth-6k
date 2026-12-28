#!/usr/bin/env node
// Synth-6K v6.4.1 Paced Native-4K (4096x4096) Matched-Bytes Codec Benchmark (tools/bench-native-4k-codecs.mjs)
// Benchmarks ALL 4 shipped Hero 4K presets (ornate_mosaic, pebbles, red_brick, danger_sign) at native 4096x4096:
//   1. Synth-6K v6.4 Sharp-4K (presets/ntc-4k/*.s6k, pre-BC7 RGBA8 & post-BC7)
//   2. AVIF Shared Quality (matched <= s6kBytes per material, Pillow libavif speed=6, 4:2:0, pre-BC7 & post-BC7)
//   3. AVIF Separate Normal-Map Quality Tuning (matched <= s6kBytes per material, sweeping normal-priority
//      4:4:4/4:2:0 + boosted q_nor under the exact same byte budget, pre-BC7 & post-BC7)
//   4. KTX2 ETC1S q=160 (native 4096^2 mipped via basisu, transcoded via basis_transcoder.wasm -> BC7)
//   5. KTX2 UASTC + Zstd rdo=2.0 (native 4096^2 mipped via basisu, transcoded via basis_transcoder.wasm -> BC7)
//
// Strict 3-phase thermal pacing (zero concurrent heavy CPU/GPU jobs, zero CUDA<->Vulkan WDDM overlap):
//   Phase 1 (CPU-only): AVIF + KTX2 encodes capped at --threads 4 with --cooldown-sec 3 between materials.
//   Phase 2 (Dawn GPU): Synth-6K 4K bake + AVIF GPU BC7 encode + KTX2 WASM->BC7 upload & HW decode; 0 B leak verified,
//                       device destroyed BEFORE Phase 3.
//   Phase 3 (Scoring):  Identical native-4K metrics + verified uncalibrated VGG-19 feature cosine distance
//                       from tools/verify-s6k-worker.py -> evidence/benchmark-v64-native-4k-codecs.json.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDawnDevice } from '../src/dawn-device.js';
import { createGelatinSynth6k } from '../src/gelatin-synth6k.js';
import { decodeS6k } from '../src/s6k-codec.js';
import { mipChainBytesBC, mipChainBytesRGBA8 } from '../src/s6k-schema.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BENCH_DIR = path.join(ROOT, 'datasets', 'pbr-bench');
const EVIDENCE_DIR = path.join(ROOT, 'evidence');

const HERO_IDS = ['ornate_mosaic', 'pebbles', 'red_brick', 'danger_sign'];
const SIZE = 4096;

function parseArgs(argv) {
  const opts = {
    pythonExe: process.env.S6K_PYTHON || process.env.PYTHON || 'python',
    basisuExe: process.env.BASISU_EXE || 'basisu',
    basisWasmDir: process.env.BASIS_WASM_DIR || '',
    workDir: path.join(os.tmpdir(), 's6k-native-4k-codec-bench'),
    outJson: path.join(EVIDENCE_DIR, 'benchmark-v64-native-4k-codecs.json'),
    only: null,
    threads: 4,
    cooldownSec: 3,
    vggDevice: 'cuda',
    keepWork: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--python' && argv[i + 1]) opts.pythonExe = argv[++i];
    else if (a === '--basisu' && argv[i + 1]) opts.basisuExe = argv[++i];
    else if (a === '--basis-wasm-dir' && argv[i + 1]) opts.basisWasmDir = argv[++i];
    else if (a === '--work-dir' && argv[i + 1]) opts.workDir = path.resolve(argv[++i]);
    else if (a === '--out' && argv[i + 1]) opts.outJson = path.resolve(argv[++i]);
    else if (a === '--only' && argv[i + 1]) opts.only = new Set(argv[++i].split(',').map((s) => s.trim()).filter(Boolean));
    else if (a === '--threads' && argv[i + 1]) opts.threads = Math.max(1, Number(argv[++i]));
    else if (a === '--cooldown-sec' && argv[i + 1]) opts.cooldownSec = Math.max(0, Number(argv[++i]));
    else if (a === '--vgg-device' && argv[i + 1]) opts.vggDevice = argv[++i];
    else if (a === '--keep-work') opts.keepWork = true;
  }
  return opts;
}

function resolveMatFile(rel) {
  const p = path.join(BENCH_DIR, rel);
  return existsSync(p) ? p : path.join(BENCH_DIR, path.basename(rel));
}

function median(arr) {
  const v = arr.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length & 1 ? v[m] : 0.5 * (v[m - 1] + v[m]);
}

function runPyJson(pythonExe, code, payload, threads) {
  const env = {
    ...process.env,
    OMP_NUM_THREADS: String(threads),
    MKL_NUM_THREADS: String(threads),
    OPENBLAS_NUM_THREADS: String(threads),
    NUMEXPR_NUM_THREADS: String(threads),
  };
  const res = spawnSync(pythonExe, ['-c', code], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env,
    maxBuffer: 128 * 1024 * 1024,
  });
  if (res.stderr) process.stderr.write(res.stderr);
  if (res.status !== 0) {
    throw new Error(`Python worker exited with code ${res.status}:\n${res.stdout || ''}`);
  }
  const lines = res.stdout.trim().split('\n');
  return JSON.parse(lines[lines.length - 1]);
}

function measureWarmJsDecode(bytes, iters = 5) {
  let dec = decodeS6k(bytes);
  const times = [];
  for (let i = 0; i < iters; i++) {
    const t0 = performance.now();
    dec = decodeS6k(bytes);
    times.push(performance.now() - t0);
  }
  return { dec, decodeMs: +median(times).toFixed(2), decodeMode: 'sync_main_thread' };
}

async function loadBasisWasm(wasmDir) {
  if (!wasmDir) throw new Error('--basis-wasm-dir (or BASIS_WASM_DIR) is required for KTX2 WASM transcoding');
  const jsPath = path.join(wasmDir, 'basis_transcoder.js');
  const wasmPath = path.join(wasmDir, 'basis_transcoder.wasm');
  if (!existsSync(jsPath) || !existsSync(wasmPath)) {
    throw new Error(`Missing basis_transcoder.js / .wasm in ${wasmDir}`);
  }
  const req = createRequire(import.meta.url);
  const BASIS = req(jsPath);
  const mod = await BASIS({ wasmBinary: readFileSync(wasmPath) });
  mod.initializeBasis();
  return mod;
}

function transcodeKtx2WasmToBc7(basisMod, ktx2Paths, iters = 2) {
  const BC7_RGBA = 6;
  const rawBuffers = ktx2Paths.map((p) => new Uint8Array(readFileSync(p)));

  function runOnce(keepBlocks) {
    const maps = [];
    for (const data of rawBuffers) {
      const ktx2 = new basisMod.KTX2File(data);
      if (!ktx2.isValid()) throw new Error('Invalid KTX2 file');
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

  const transcodedMaps = runOnce(true);
  const times = [];
  for (let i = 0; i < iters; i++) {
    const t0 = performance.now();
    runOnce(false);
    times.push(performance.now() - t0);
  }
  return { wasmTranscodeMs: +median(times).toFixed(2), transcodedMaps };
}

const PY_PHASE1_CPU = `
import json, math, os, subprocess, sys, time
from pathlib import Path
import numpy as np
from PIL import Image

cfg = json.loads(sys.stdin.read())
threads = int(cfg["threads"])
cooldown = float(cfg["cooldownSec"])
basisu = cfg["basisuExe"]
size = int(cfg["size"])

def log(msg):
    sys.stderr.write(msg + "\\n")
    sys.stderr.flush()

def fast_psnr_nrm(base_u8, nor_u8, d_gt, n_gt):
    df = (base_u8[::2, ::2, :3].astype(np.float32) - d_gt[::2, ::2, :3].astype(np.float32)) / 255.0
    psnr = 10.0 * math.log10(1.0 / max(float(np.mean(df * df)), 1e-12))
    nx_s = (nor_u8[::2, ::2, 0].astype(np.float32) / 255.0) * 2.0 - 1.0
    ny_s = (nor_u8[::2, ::2, 1].astype(np.float32) / 255.0) * 2.0 - 1.0
    nz_s = np.sqrt(np.maximum(1.0 - np.minimum(nx_s*nx_s + ny_s*ny_s, 0.99), 1e-4))
    ls = np.sqrt(nx_s*nx_s + ny_s*ny_s + nz_s*nz_s)
    nx_g = (n_gt[::2, ::2, 0].astype(np.float32) / 255.0) * 2.0 - 1.0
    ny_g = (n_gt[::2, ::2, 1].astype(np.float32) / 255.0) * 2.0 - 1.0
    nz_g = np.sqrt(np.maximum(1.0 - np.minimum(nx_g*nx_g + ny_g*ny_g, 0.99), 1e-4))
    lg = np.sqrt(nx_g*nx_g + ny_g*ny_g + nz_g*nz_g)
    ndot = np.clip((nx_s/ls)*(nx_g/lg) + (ny_s/ls)*(ny_g/lg) + (nz_s/ls)*(nz_g/lg), -1.0, 1.0)
    nrm = float(np.mean(np.degrees(np.arccos(ndot))))
    return round(psnr, 2), round(nrm, 2)

def pack_t0_t1(dec, sz):
    t0 = np.concatenate([dec["base"][..., :3], dec["arm"][..., 1:2]], axis=-1).astype(np.uint8)
    t1 = np.concatenate([dec["nor"][..., 0:2], dec["arm"][..., 0:1], np.full((sz, sz, 1), 128, np.uint8)], axis=-1).astype(np.uint8)
    return t0, t1

def time_avif_decode(paths, iters=3):
    dec = {}
    for k, p in paths.items():
        with Image.open(p) as im:
            im.load()
            dec[k] = np.asarray(im.convert("RGB"), np.uint8)
    times = []
    for _ in range(iters):
        t0 = time.perf_counter()
        for k, p in paths.items():
            with Image.open(p) as im:
                im.load()
                _ = np.asarray(im)
        times.append((time.perf_counter() - t0) * 1000.0)
    times.sort()
    return dec, round(float(times[len(times) // 2]), 2)

out = {}
for idx, m in enumerate(cfg["materials"]):
    mid = m["id"]
    budget = int(m["s6kBytes"])
    mdir = Path(cfg["workDir"]) / mid
    mdir.mkdir(parents=True, exist_ok=True)
    log(f"[Phase 1 CPU] [{idx+1}/{len(cfg['materials'])}] {mid} (4096^2, budget={budget} B = {budget/1048576:.2f} MiB, threads={threads})")

    d = np.asarray(Image.open(m["gt"]["diff"]).convert("RGB"), np.uint8)
    n = np.asarray(Image.open(m["gt"]["nor"]).convert("RGB"), np.uint8)
    a = np.asarray(Image.open(m["gt"]["arm"]).convert("RGB"), np.uint8)
    assert d.shape == (size, size, 3) and n.shape == (size, size, 3) and a.shape == (size, size, 3)
    imgs = {"base": Image.fromarray(d, "RGB"), "nor": Image.fromarray(n, "RGB"), "arm": Image.fromarray(a, "RGB")}

    # Per-map AVIF encode cache: (map_name, quality, subsampling) -> (bytes, path)
    av_cache = {}
    def enc_one(name, q, subsamp="4:2:0"):
        q = max(1, min(98, int(q)))
        key = (name, q, subsamp)
        if key in av_cache:
            return av_cache[key]
        fp = mdir / f"av_{name}_q{q}_{subsamp.replace(':', '')}.avif"
        imgs[name].save(fp, format="AVIF", quality=q, speed=6, subsampling=subsamp, max_threads=threads)
        sz = fp.stat().st_size
        av_cache[key] = (sz, str(fp))
        return sz, str(fp)

    def bsearch_triplet(d_nor, d_arm, sub_nor):
        lo, hi = 1, 98
        best = None
        while lo <= hi:
            mid_q = (lo + hi) // 2
            qb = mid_q
            qn = max(1, min(98, mid_q + d_nor))
            qa = max(1, min(98, mid_q + d_arm))
            sb, pb = enc_one("base", qb, "4:2:0")
            sn, pn = enc_one("nor", qn, sub_nor)
            sa, pa = enc_one("arm", qa, "4:2:0")
            tot = sb + sn + sa
            if tot <= budget:
                best = {
                    "qBase": qb, "qNor": qn, "qArm": qa,
                    "subsamplingNor": sub_nor, "deltaNor": d_nor, "deltaArm": d_arm,
                    "totalBytes": tot,
                    "perMapBytes": {"base": sb, "nor": sn, "arm": sa},
                    "paths": {"base": pb, "nor": pn, "arm": pa},
                }
                lo = mid_q + 1
            else:
                hi = mid_q - 1
        if best is None:
            sb, pb = enc_one("base", 1, "4:2:0")
            sn, pn = enc_one("nor", 1, sub_nor)
            sa, pa = enc_one("arm", 1, "4:2:0")
            best = {
                "qBase": 1, "qNor": 1, "qArm": 1,
                "subsamplingNor": sub_nor, "deltaNor": d_nor, "deltaArm": d_arm,
                "totalBytes": sb + sn + sa,
                "perMapBytes": {"base": sb, "nor": sn, "arm": sa},
                "paths": {"base": pb, "nor": pn, "arm": pa},
            }
        return best

    # 1. AVIF Shared Quality (default 4:2:0, matched bytes)
    sh = bsearch_triplet(0, 0, "4:2:0")
    sh_dec, sh_dec_ms = time_avif_decode(sh["paths"], iters=3)
    sh_psnr, sh_nrm = fast_psnr_nrm(sh_dec["base"], sh_dec["nor"], d, n)
    sh_t0, sh_t1 = pack_t0_t1(sh_dec, size)
    sh_t0_p = str(mdir / "avif_shared_raw_t0.raw")
    sh_t1_p = str(mdir / "avif_shared_raw_t1.raw")
    sh_t0.tofile(sh_t0_p); sh_t1.tofile(sh_t1_p)
    del sh_dec, sh_t0, sh_t1
    log(f"  AVIF shared: q={sh['qBase']} | {sh['totalBytes']/1048576:.2f} MiB | fastPsnr={sh_psnr} dB, nrm={sh_nrm} deg, dec={sh_dec_ms}ms")

    # 2. AVIF Separate Normal-Map Quality Tuning (matched <= s6kBytes)
    # Sweep 4 normal-priority profiles (4:4:4 zero-subsampling normal maps + boosted q_nor vs 4:2:0 boosted q_nor)
    sweep_specs = [
        (8,  -4, "4:4:4"),
        (14, -6, "4:4:4"),
        (20, -8, "4:4:4"),
        (14, -6, "4:2:0"),
    ]
    sweep_rows = []
    best_nt = None
    best_score = -1e9
    for dn, da, sub_n in sweep_specs:
        cand = bsearch_triplet(dn, da, sub_n)
        c_dec = {}
        for k, p in cand["paths"].items():
            with Image.open(p) as im:
                im.load()
                c_dec[k] = np.asarray(im.convert("RGB"), np.uint8)
        cp, cn = fast_psnr_nrm(c_dec["base"], c_dec["nor"], d, n)
        del c_dec
        cand["fastAlbedoPsnrDb"] = cp
        cand["fastNormalAngDeg"] = cn
        # Composite favoring normal accuracy strongly without crashing albedo (> -2.0 dB vs shared)
        albedo_pen = max(0.0, (sh_psnr - 2.0) - cp) * 6.0
        comp_score = -cn - 0.15 * max(0.0, sh_psnr - cp) - albedo_pen
        cand["selectionScore"] = round(comp_score, 3)
        sweep_rows.append({
            "qBase": cand["qBase"], "qNor": cand["qNor"], "qArm": cand["qArm"],
            "subsamplingNor": sub_n, "totalBytes": cand["totalBytes"],
            "perMapBytes": cand["perMapBytes"],
            "fastAlbedoPsnrDb": cp, "fastNormalAngDeg": cn,
        })
        if comp_score > best_score:
            best_score = comp_score
            best_nt = cand

    nt_dec, nt_dec_ms = time_avif_decode(best_nt["paths"], iters=3)
    nt_t0, nt_t1 = pack_t0_t1(nt_dec, size)
    nt_t0_p = str(mdir / "avif_ntuned_raw_t0.raw")
    nt_t1_p = str(mdir / "avif_ntuned_raw_t1.raw")
    nt_t0.tofile(nt_t0_p); nt_t1.tofile(nt_t1_p)
    del nt_dec, nt_t0, nt_t1
    log(f"  AVIF nrm-tuned: q=({best_nt['qBase']},{best_nt['qNor']},{best_nt['qArm']}) nor={best_nt['subsamplingNor']} | {best_nt['totalBytes']/1048576:.2f} MiB | fastPsnr={best_nt['fastAlbedoPsnrDb']} dB, nrm={best_nt['fastNormalAngDeg']} deg, dec={nt_dec_ms}ms")

    # Clean up unused AVIF cache files (keep winning paths only for debugging/size check)
    keep_av = set(sh["paths"].values()) | set(best_nt["paths"].values())
    for fp in mdir.glob("av_*.avif"):
        if str(fp) not in keep_av:
            try: fp.unlink()
            except Exception: pass

    # 3 & 4. KTX2 ETC1S q=160 & UASTC+Zstd rdo=2.0 (native 4096^2, mipped, -max_threads 4!)
    src_pngs = {}
    for name in ("base", "nor", "arm"):
        pp = mdir / f"src_{name}.png"
        imgs[name].save(pp, compress_level=1)
        src_pngs[name] = pp

    def encode_ktx2(tag, mode):
        tot_b = 0
        per_map = {}
        kpaths = {}
        t_enc0 = time.perf_counter()
        for name in ("base", "nor", "arm"):
            out_k = mdir / f"{tag}_{name}.ktx2"
            cmd = [basisu, "-ktx2", "-mipmap", "-max_threads", str(threads), "-output_file", str(out_k)]
            if mode == "uastc":
                cmd += ["-uastc", "-uastc_level", "2", "-uastc_rdo_l", "2.0", "-ktx2_zstandard_level", "9"]
            else:
                cmd += ["-q", "160"]
            if name == "nor":
                cmd.append("-normal_map")
            elif name == "arm":
                cmd.append("-linear")
            cmd.append(str(src_pngs[name]))
            r = subprocess.run(cmd, cwd=str(mdir), capture_output=True, text=True)
            if r.returncode != 0:
                raise RuntimeError(f"basisu {tag}/{name} failed: {r.stdout}\\n{r.stderr}")
            sz = out_k.stat().st_size
            tot_b += sz
            per_map[name] = sz
            kpaths[name] = str(out_k)
        enc_s = round(time.perf_counter() - t_enc0, 2)
        log(f"  KTX2 {tag}: {tot_b/1048576:.2f} MiB (base={per_map['base']/1048576:.2f}, nor={per_map['nor']/1048576:.2f}, arm={per_map['arm']/1048576:.2f}) | encode={enc_s}s")
        return {
            "totalBytes": tot_b,
            "perMapBytes": per_map,
            "ktx2Paths": [kpaths["base"], kpaths["nor"], kpaths["arm"]],
            "encodeSec": enc_s,
        }

    k_etc = encode_ktx2("ktx2_etc1s_q160", "etc1s")
    k_uas = encode_ktx2("ktx2_uastc_rdo2", "uastc")

    # Remove temporary source PNGs right away
    for pp in src_pngs.values():
        try: pp.unlink()
        except Exception: pass

    out[mid] = {
        "avif_shared_matched": {
            "quality": sh["qBase"],
            "subsampling": "4:2:0",
            "downloadBytes": sh["totalBytes"],
            "perMapBytes": sh["perMapBytes"],
            "mapCount": 3,
            "cpuDecodeMs": sh_dec_ms,
            "rawT0Path": sh_t0_p,
            "rawT1Path": sh_t1_p,
        },
        "avif_normal_tuned_matched": {
            "qBase": best_nt["qBase"],
            "qNor": best_nt["qNor"],
            "qArm": best_nt["qArm"],
            "subsamplingNor": best_nt["subsamplingNor"],
            "downloadBytes": best_nt["totalBytes"],
            "perMapBytes": best_nt["perMapBytes"],
            "mapCount": 3,
            "cpuDecodeMs": nt_dec_ms,
            "rawT0Path": nt_t0_p,
            "rawT1Path": nt_t1_p,
            "normalTuningSweep": sweep_rows,
        },
        "ktx2_etc1s_q160": k_etc,
        "ktx2_uastc_rdo2": k_uas,
    }
    if cooldown > 0 and idx + 1 < len(cfg["materials"]):
        log(f"  [Cooldown] sleeping {cooldown:.1f}s...")
        time.sleep(cooldown)

print(json.dumps(out))
`;

const PY_PHASE3_SCORE = `
import importlib.util, json, math, sys
from pathlib import Path
import numpy as np

cfg = json.loads(sys.stdin.read())
tools_dir = Path(cfg["toolsDir"])
sys.path.insert(0, str(tools_dir))
spec = importlib.util.spec_from_file_location("verify_s6k_worker", str(tools_dir / "verify-s6k-worker.py"))
vw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vw)

size = int(cfg["size"])
vgg_dev = cfg["vggDevice"]
OFF_CROPS = [(512, 512), (512, 3072), (3072, 512), (3072, 3072)]

def hp_luma(rgb_u8):
    c = rgb_u8.astype(np.float32)
    l = 0.299 * c[..., 0] + 0.587 * c[..., 1] + 0.114 * c[..., 2]
    return l[1:-1, 1:-1] - 0.25 * (l[:-2, 1:-1] + l[2:, 1:-1] + l[1:-1, :-2] + l[1:-1, 2:])

def score_pair(p0, p1, d4, n4, a4):
    t0 = np.fromfile(p0, np.uint8).reshape(size, size, 4)
    t1 = np.fromfile(p1, np.uint8).reshape(size, size, 4)

    # Full 4096^2 Albedo PSNR
    diff = (t0[..., :3].astype(np.float32) - d4.astype(np.float32)) / 255.0
    mse = float(np.mean(diff * diff))
    psnr = 99.0 if mse <= 1e-12 else 10.0 * math.log10(1.0 / mse)

    # Full 4096^2 Normal Angular Error (chunked 4 strips of 1024x4096 to keep RAM calm)
    nrm_sum = 0.0
    rgh_sum = 0.0
    n_tot = float(size * size)
    for y0 in range(0, size, 1024):
        y1 = y0 + 1024
        nx_s = (t1[y0:y1, :, 0].astype(np.float32) / 255.0) * 2.0 - 1.0
        ny_s = (t1[y0:y1, :, 1].astype(np.float32) / 255.0) * 2.0 - 1.0
        nz_s = np.sqrt(np.maximum(1.0 - np.minimum(nx_s*nx_s + ny_s*ny_s, 0.99), 1e-4))
        ls = np.sqrt(nx_s*nx_s + ny_s*ny_s + nz_s*nz_s)
        nx_g = (n4[y0:y1, :, 0].astype(np.float32) / 255.0) * 2.0 - 1.0
        ny_g = (n4[y0:y1, :, 1].astype(np.float32) / 255.0) * 2.0 - 1.0
        nz_g = np.sqrt(np.maximum(1.0 - np.minimum(nx_g*nx_g + ny_g*ny_g, 0.99), 1e-4))
        lg = np.sqrt(nx_g*nx_g + ny_g*ny_g + nz_g*nz_g)
        ndot = np.clip((nx_s/ls)*(nx_g/lg) + (ny_s/ls)*(ny_g/lg) + (nz_s/ls)*(nz_g/lg), -1.0, 1.0)
        nrm_sum += float(np.sum(np.degrees(np.arccos(ndot))))

        rgh_s = np.clip(t0[y0:y1, :, 3].astype(np.float32) / 255.0, 0.045, 0.98)
        rgh_g = np.clip(a4[y0:y1, :, 1].astype(np.float32) / 255.0, 0.045, 0.98)
        rgh_sum += float(np.sum(np.abs(rgh_s - rgh_g)))

    nrm_deg = nrm_sum / n_tot
    rgh_mae = rgh_sum / n_tot

    # 1:1 native 4K center 512x512 crop perceptual + high-frequency detail metrics
    c_syn = np.ascontiguousarray(t0[1792:2304, 1792:2304, :3])
    c_gt  = np.ascontiguousarray(d4[1792:2304, 1792:2304, :3])
    hp_cs, hp_cg = hp_luma(c_syn), hp_luma(c_gt)
    fc_c = float(np.std(hp_cs) / max(np.std(hp_cg), 1e-6))
    corr_c = float(np.corrcoef(hp_cs.ravel(), hp_cg.ravel())[0, 1]) if np.std(hp_cs) > 1e-6 else 0.0
    rmse_c = float(np.sqrt(np.mean((hp_cs - hp_cg) ** 2)))
    ms_c = vw.compute_ms_ssim(c_syn, c_gt)
    vgg_res = vw.compute_vgg19_feature_distance(c_syn, c_gt, device=vgg_dev)

    fcs_o, corrs_o = [], []
    for oy, ox in OFF_CROPS:
        hs, hg = hp_luma(t0[oy:oy+512, ox:ox+512, :3]), hp_luma(d4[oy:oy+512, ox:ox+512, :3])
        fcs_o.append(float(np.std(hs) / max(np.std(hg), 1e-6)))
        corrs_o.append(float(np.corrcoef(hs.ravel(), hg.ravel())[0, 1]) if np.std(hs) > 1e-6 else 0.0)

    return {
        "albedoPsnrDb": round(psnr, 2),
        "normalAngMeanDeg": round(nrm_deg, 2),
        "roughnessMae": round(rgh_mae, 4),
        "fineContrastRatio4k": round(fc_c, 3),
        "offCenter4MeanFc": round(float(np.mean(fcs_o)), 3),
        "fineDetailCorr": round(corr_c, 3),
        "offCenter4MeanCorr": round(float(np.mean(corrs_o)), 3),
        "fineDetailRmse": round(rmse_c, 2),
        "center512MsSsim": round(ms_c, 4),
        "center512Vgg19FeatureCosine": round(vgg_res["vgg19FeatureCosine"], 4),
        "center512VggLpips": round(vgg_res["lpips"], 4),
        "center512VggL1": round(vgg_res["vggL1"], 4),
        "perceptualMetric": vgg_res["perceptualMetric"],
    }

scored = {}
perceptual_meta = None
for m in cfg["materials"]:
    mid = m["id"]
    sys.stderr.write(f"[Phase 3 Score] Scoring {mid} across {len(m['jobs'])} native-4K outputs (device={vgg_dev})...\\n")
    sys.stderr.flush()
    d4 = vw._load_full_sq_img(m["gt"]["diff"], size, "RGB")
    n4 = vw._load_full_sq_img(m["gt"]["nor"],  size, "RGB")
    a4 = vw._load_full_sq_img(m["gt"]["arm"],  size, "RGB")
    m_res = {}
    for job in m["jobs"]:
        sc = score_pair(job["t0Path"], job["t1Path"], d4, n4, a4)
        if perceptual_meta is None:
            perceptual_meta = sc["perceptualMetric"]
        # Store shared perceptualMetric at top level and keep concise per-codec metrics
        sc_clean = {k: v for k, v in sc.items() if k != "perceptualMetric"}
        m_res.setdefault(job["codec"], {})[job["stage"]] = sc_clean
    scored[mid] = m_res

print(json.dumps({"perceptualMetric": perceptual_meta, "scored": scored}))
`;

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  mkdirSync(opts.workDir, { recursive: true });
  mkdirSync(path.dirname(opts.outJson), { recursive: true });

  const benchMan = JSON.parse(readFileSync(path.join(BENCH_DIR, 'manifest.json'), 'utf8'));
  const benchMap = Object.fromEntries(
    [...benchMan.materials, ...(benchMan.v6HeroMaterials || [])].map((m) => [m.id, m]),
  );

  const ids = opts.only ? HERO_IDS.filter((id) => opts.only.has(id)) : HERO_IDS;
  const matMeta = ids.map((id) => {
    const m = benchMap[id];
    const s6kPath = path.join(ROOT, 'presets', 'ntc-4k', `${id}.s6k`);
    const s6kBytes = readFileSync(s6kPath).byteLength;
    return {
      id,
      label: m.label,
      category: m.category,
      borderMode: m.borderMode || 'wrap',
      source: m.source,
      s6kPath,
      s6kBytes,
      gt: {
        diff: resolveMatFile(m.files.diff.name),
        nor: resolveMatFile(m.files.nor.name),
        arm: resolveMatFile(m.files.arm.name),
      },
    };
  });

  // -------------------------------------------------------------------------
  // PHASE 1: CPU-Only AVIF (Shared & Normal-Tuned) + KTX2 (ETC1S & UASTC)
  // -------------------------------------------------------------------------
  console.log(`[Phase 1] CPU-only AVIF + KTX2 encoding for ${ids.length} native-4K materials (threads=${opts.threads}, cooldown=${opts.cooldownSec}s)...`);
  const phase1 = runPyJson(opts.pythonExe, PY_PHASE1_CPU, {
    size: SIZE,
    threads: opts.threads,
    cooldownSec: opts.cooldownSec,
    basisuExe: opts.basisuExe,
    workDir: opts.workDir,
    materials: matMeta,
  }, opts.threads);

  // -------------------------------------------------------------------------
  // PHASE 2: Dawn WebGPU GPU-Only (Zero CUDA) — Synth-6K Bake + AVIF GPU BC7 + KTX2 WASM->BC7
  // -------------------------------------------------------------------------
  console.log('[Phase 2] Dawn WebGPU native-4K baking, AVIF GPU BC7 encoding & KTX2 WASM->BC7 transcoding...');
  const basisMod = await loadBasisWasm(opts.basisWasmDir);
  const { device, supportsBC } = await createDawnDevice();
  const s6k = createGelatinSynth6k(device, { label: 'native-4k-codec-bench' });
  await s6k.ensureReady({ nca: true, v5Ext: true, v6Ntc: true });

  const copyMod = device.createShaderModule({
    code: /* wgsl */ `
@group(0) @binding(0) var srcTex: texture_2d<f32>;
@group(0) @binding(1) var dstTex: texture_storage_2d<rgba8unorm, write>;
@compute @workgroup_size(8, 8) fn cs_copy(@builtin(global_invocation_id) g: vec3u) {
  let d = textureDimensions(dstTex);
  if (g.x >= d.x || g.y >= d.y) { return; }
  textureStore(dstTex, g.xy, textureLoad(srcTex, g.xy, 0));
}`,
  });
  const copyPipe = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: copyMod, entryPoint: 'cs_copy' } });

  async function hwDecodeLayer(tex, layer, sz) {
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

  async function encodeAvifPairOnGpu(rawT0Path, rawT1Path) {
    const rawT0 = new Uint8Array(readFileSync(rawT0Path));
    const rawT1 = new Uint8Array(readFileSync(rawT1Path));
    const mipCount = Math.floor(Math.log2(SIZE)) + 1;

    const srcA = s6k.ledger.createTexture({ size: [SIZE, SIZE, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }, 'verify-tmp');
    const srcB = s6k.ledger.createTexture({ size: [SIZE, SIZE, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }, 'verify-tmp');

    const dstBc = s6k.ledger.createTexture({
      size: [SIZE, SIZE, 2], mipLevelCount: mipCount,
      format: supportsBC ? 'bc7-rgba-unorm' : 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    }, 'verify-tmp');

    const t0 = performance.now();
    device.queue.writeTexture({ texture: srcA }, rawT0, { bytesPerRow: SIZE * 4, rowsPerImage: SIZE }, [SIZE, SIZE, 1]);
    device.queue.writeTexture({ texture: srcB }, rawT1, { bytesPerRow: SIZE * 4, rowsPerImage: SIZE }, [SIZE, SIZE, 1]);
    await s6k.baker.encodeRGBA8LayerPair(srcA, srcB, dstBc, 0, 1, { size: SIZE, generateMips: true, mipCount, wait: true });
    const gpuBc7EncodeMs = +(performance.now() - t0).toFixed(2);

    const bcT0 = supportsBC ? await hwDecodeLayer(dstBc, 0, SIZE) : rawT0;
    const bcT1 = supportsBC ? await hwDecodeLayer(dstBc, 1, SIZE) : rawT1;
    srcA.destroy();
    srcB.destroy();
    dstBc.destroy();
    return { gpuBc7EncodeMs, bcT0, bcT1 };
  }

  async function uploadAndDecodeKtx2(transcodedMaps) {
    const mipCount = transcodedMaps[0].length;
    const tex = s6k.ledger.createTexture({
      size: [SIZE, SIZE, transcodedMaps.length], mipLevelCount: mipCount,
      format: 'bc7-rgba-unorm',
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
    const gpuBc7UploadMs = +(performance.now() - t0).toFixed(2);

    // Hardware decode mip 0 of base(0), nor(1), arm(2) -> pack into standard (t0, t1) RGBA8
    const decBase = await hwDecodeLayer(tex, 0, SIZE);
    const decNor = await hwDecodeLayer(tex, 1, SIZE);
    const decArm = await hwDecodeLayer(tex, 2, SIZE);
    tex.destroy();

    const nPx = SIZE * SIZE;
    const t0Out = new Uint8Array(nPx * 4);
    const t1Out = new Uint8Array(nPx * 4);
    for (let i = 0; i < nPx; i++) {
      const o = i * 4;
      t0Out[o] = decBase[o];
      t0Out[o + 1] = decBase[o + 1];
      t0Out[o + 2] = decBase[o + 2];
      t0Out[o + 3] = decArm[o + 1]; // Roughness = ARM.G
      t1Out[o] = decNor[o];         // Nx
      t1Out[o + 1] = decNor[o + 1]; // Ny
      t1Out[o + 2] = decArm[o];     // AO = ARM.R
      t1Out[o + 3] = 128;
    }
    return { gpuBc7UploadMs, t0Out, t1Out };
  }

  const vram2TexBc7MiB = +((2 * mipChainBytesBC(SIZE, 16)) / 1048576).toFixed(2);    // 42.67 MiB
  const vram3TexBc7MiB = +((3 * mipChainBytesBC(SIZE, 16)) / 1048576).toFixed(2);    // 64.00 MiB
  const vram3TexRgba8MiB = +((3 * mipChainBytesRGBA8(SIZE)) / 1048576).toFixed(2);   // 256.00 MiB (mipped)
  const vram3TexRgba8Mip0MiB = +((3 * SIZE * SIZE * 4) / 1048576).toFixed(2);        // 192.00 MiB (mip0)

  // Warm up Synth-6K pipelines once
  {
    const wBin = readFileSync(matMeta[0].s6kPath);
    const wm = await s6k.bakeMaterial(wBin, { size: SIZE, mode: 'tiled', format: supportsBC ? 'bc7' : 'rgba8', generateMips: true });
    wm.destroy();
  }

  const phase2Meta = {};
  const scoreMaterials = [];

  for (const m of matMeta) {
    const mdir = path.join(opts.workDir, m.id);
    const p1 = phase1[m.id];
    const jobs = [];

    // 1. Synth-6K v6.4 Sharp-4K
    const s6kBin = readFileSync(m.s6kPath);
    const { dec, decodeMs: jsDecodeMs, decodeMode } = measureWarmJsDecode(s6kBin, 5);

    const tR0 = performance.now();
    const mRaw = await s6k.bakeMaterial(dec, { size: SIZE, mode: 'tiled', format: 'rgba8', generateMips: false });
    const gpuBakeRgba8Ms = +(performance.now() - tR0).toFixed(2);
    const s6kRawT0 = await mRaw.readMipRGBA8(0, 0);
    const s6kRawT1 = await mRaw.readMipRGBA8(1, 0);
    mRaw.destroy();

    const tB0 = performance.now();
    const mBc = await s6k.bakeMaterial(dec, { size: SIZE, mode: 'tiled', format: supportsBC ? 'bc7' : 'rgba8', generateMips: true });
    const gpuBakeBc7Ms = +(performance.now() - tB0).toFixed(2);
    const s6kBcT0 = supportsBC ? await hwDecodeLayer(mBc.tex0, 0, SIZE) : s6kRawT0;
    const s6kBcT1 = supportsBC ? await hwDecodeLayer(mBc.tex1, 0, SIZE) : s6kRawT1;
    mBc.destroy();

    const pS6kRaw0 = path.join(mdir, 's6k_raw_t0.raw');
    const pS6kRaw1 = path.join(mdir, 's6k_raw_t1.raw');
    const pS6kBc0 = path.join(mdir, 's6k_bc7_t0.raw');
    const pS6kBc1 = path.join(mdir, 's6k_bc7_t1.raw');
    writeFileSync(pS6kRaw0, s6kRawT0); writeFileSync(pS6kRaw1, s6kRawT1);
    writeFileSync(pS6kBc0, s6kBcT0); writeFileSync(pS6kBc1, s6kBcT1);
    jobs.push(
      { codec: 's6k_ntc_4k', stage: 'rgba8', t0Path: pS6kRaw0, t1Path: pS6kRaw1 },
      { codec: 's6k_ntc_4k', stage: 'bc7', t0Path: pS6kBc0, t1Path: pS6kBc1 },
    );

    // 2. AVIF Shared Quality (post-BC7 encode via Dawn GPU)
    const avShGpu = await encodeAvifPairOnGpu(p1.avif_shared_matched.rawT0Path, p1.avif_shared_matched.rawT1Path);
    const pAvShBc0 = path.join(mdir, 'avif_shared_bc7_t0.raw');
    const pAvShBc1 = path.join(mdir, 'avif_shared_bc7_t1.raw');
    writeFileSync(pAvShBc0, avShGpu.bcT0); writeFileSync(pAvShBc1, avShGpu.bcT1);
    jobs.push(
      { codec: 'avif_shared_matched', stage: 'rgba8', t0Path: p1.avif_shared_matched.rawT0Path, t1Path: p1.avif_shared_matched.rawT1Path },
      { codec: 'avif_shared_matched', stage: 'bc7', t0Path: pAvShBc0, t1Path: pAvShBc1 },
    );

    // 3. AVIF Separate Normal-Map Quality Tuning (post-BC7 encode via Dawn GPU)
    const avNtGpu = await encodeAvifPairOnGpu(p1.avif_normal_tuned_matched.rawT0Path, p1.avif_normal_tuned_matched.rawT1Path);
    const pAvNtBc0 = path.join(mdir, 'avif_ntuned_bc7_t0.raw');
    const pAvNtBc1 = path.join(mdir, 'avif_ntuned_bc7_t1.raw');
    writeFileSync(pAvNtBc0, avNtGpu.bcT0); writeFileSync(pAvNtBc1, avNtGpu.bcT1);
    jobs.push(
      { codec: 'avif_normal_tuned_matched', stage: 'rgba8', t0Path: p1.avif_normal_tuned_matched.rawT0Path, t1Path: p1.avif_normal_tuned_matched.rawT1Path },
      { codec: 'avif_normal_tuned_matched', stage: 'bc7', t0Path: pAvNtBc0, t1Path: pAvNtBc1 },
    );

    // 4. KTX2 ETC1S q=160 (WASM transcode -> Dawn BC7 upload & HW decode)
    const kEtcTr = transcodeKtx2WasmToBc7(basisMod, p1.ktx2_etc1s_q160.ktx2Paths, 2);
    const kEtcGpu = await uploadAndDecodeKtx2(kEtcTr.transcodedMaps);
    const pEtc0 = path.join(mdir, 'ktx2_etc1s_bc7_t0.raw');
    const pEtc1 = path.join(mdir, 'ktx2_etc1s_bc7_t1.raw');
    writeFileSync(pEtc0, kEtcGpu.t0Out); writeFileSync(pEtc1, kEtcGpu.t1Out);
    jobs.push({ codec: 'ktx2_etc1s_q160', stage: 'bc7', t0Path: pEtc0, t1Path: pEtc1 });

    // 5. KTX2 UASTC + Zstd rdo=2.0 (WASM transcode -> Dawn BC7 upload & HW decode)
    const kUasTr = transcodeKtx2WasmToBc7(basisMod, p1.ktx2_uastc_rdo2.ktx2Paths, 2);
    const kUasGpu = await uploadAndDecodeKtx2(kUasTr.transcodedMaps);
    const pUas0 = path.join(mdir, 'ktx2_uastc_bc7_t0.raw');
    const pUas1 = path.join(mdir, 'ktx2_uastc_bc7_t1.raw');
    writeFileSync(pUas0, kUasGpu.t0Out); writeFileSync(pUas1, kUasGpu.t1Out);
    jobs.push({ codec: 'ktx2_uastc_rdo2', stage: 'bc7', t0Path: pUas0, t1Path: pUas1 });

    phase2Meta[m.id] = {
      s6k_ntc_4k: {
        downloadBytes: m.s6kBytes,
        downloadMiB: +(m.s6kBytes / 1048576).toFixed(3),
        residentVramMippedBc7MiB: vram2TexBc7MiB,
        packed2TexMippedBc7MiB: vram2TexBc7MiB,
        conventionalGltf3MapMippedBc7MiB: vram3TexBc7MiB,
        textureCount: 2,
        decodeMode,
        jsDecodeMs,
        gpuBakeRgba8Ms,
        gpuBakeBc7Ms,
        totalDecodeBakeBc7Ms: +(jsDecodeMs + gpuBakeBc7Ms).toFixed(2),
      },
      avif_shared_matched: {
        quality: p1.avif_shared_matched.quality,
        subsampling: p1.avif_shared_matched.subsampling,
        downloadBytes: p1.avif_shared_matched.downloadBytes,
        downloadMiB: +(p1.avif_shared_matched.downloadBytes / 1048576).toFixed(3),
        perMapBytes: p1.avif_shared_matched.perMapBytes,
        residentVramMippedBc7MiB: vram3TexBc7MiB,
        packed2TexMippedBc7MiB: vram2TexBc7MiB,
        conventionalGltf3MapMippedBc7MiB: vram3TexBc7MiB,
        timedBc7Layout: 'packed_2_tex_42.67_MiB',
        residentVramMippedRgba8MiB: vram3TexRgba8MiB,
        residentVramMip0Rgba8MiB: vram3TexRgba8Mip0MiB,
        textureCount: 3,
        cpuDecodeMs: p1.avif_shared_matched.cpuDecodeMs,
        gpuBc7EncodeMs: avShGpu.gpuBc7EncodeMs,
        totalDecodeToBc7Ms: +(p1.avif_shared_matched.cpuDecodeMs + avShGpu.gpuBc7EncodeMs).toFixed(2),
      },
      avif_normal_tuned_matched: {
        qBase: p1.avif_normal_tuned_matched.qBase,
        qNor: p1.avif_normal_tuned_matched.qNor,
        qArm: p1.avif_normal_tuned_matched.qArm,
        subsamplingNor: p1.avif_normal_tuned_matched.subsamplingNor,
        downloadBytes: p1.avif_normal_tuned_matched.downloadBytes,
        downloadMiB: +(p1.avif_normal_tuned_matched.downloadBytes / 1048576).toFixed(3),
        perMapBytes: p1.avif_normal_tuned_matched.perMapBytes,
        residentVramMippedBc7MiB: vram3TexBc7MiB,
        packed2TexMippedBc7MiB: vram2TexBc7MiB,
        conventionalGltf3MapMippedBc7MiB: vram3TexBc7MiB,
        timedBc7Layout: 'packed_2_tex_42.67_MiB',
        residentVramMippedRgba8MiB: vram3TexRgba8MiB,
        residentVramMip0Rgba8MiB: vram3TexRgba8Mip0MiB,
        textureCount: 3,
        cpuDecodeMs: p1.avif_normal_tuned_matched.cpuDecodeMs,
        gpuBc7EncodeMs: avNtGpu.gpuBc7EncodeMs,
        totalDecodeToBc7Ms: +(p1.avif_normal_tuned_matched.cpuDecodeMs + avNtGpu.gpuBc7EncodeMs).toFixed(2),
        normalTuningSweep: p1.avif_normal_tuned_matched.normalTuningSweep,
      },
      ktx2_etc1s_q160: {
        downloadBytes: p1.ktx2_etc1s_q160.totalBytes,
        downloadMiB: +(p1.ktx2_etc1s_q160.totalBytes / 1048576).toFixed(3),
        perMapBytes: p1.ktx2_etc1s_q160.perMapBytes,
        residentVramMippedBc7MiB: vram3TexBc7MiB,
        packed2TexMippedBc7MiB: vram2TexBc7MiB,
        conventionalGltf3MapMippedBc7MiB: vram3TexBc7MiB,
        textureCount: 3,
        wasmTranscodeMs: kEtcTr.wasmTranscodeMs,
        gpuBc7UploadMs: kEtcGpu.gpuBc7UploadMs,
        totalTranscodeUploadMs: +(kEtcTr.wasmTranscodeMs + kEtcGpu.gpuBc7UploadMs).toFixed(2),
      },
      ktx2_uastc_rdo2: {
        downloadBytes: p1.ktx2_uastc_rdo2.totalBytes,
        downloadMiB: +(p1.ktx2_uastc_rdo2.totalBytes / 1048576).toFixed(3),
        perMapBytes: p1.ktx2_uastc_rdo2.perMapBytes,
        residentVramMippedBc7MiB: vram3TexBc7MiB,
        packed2TexMippedBc7MiB: vram2TexBc7MiB,
        conventionalGltf3MapMippedBc7MiB: vram3TexBc7MiB,
        textureCount: 3,
        wasmTranscodeMs: kUasTr.wasmTranscodeMs,
        gpuBc7UploadMs: kUasGpu.gpuBc7UploadMs,
        totalTranscodeUploadMs: +(kUasTr.wasmTranscodeMs + kUasGpu.gpuBc7UploadMs).toFixed(2),
      },
    };
    scoreMaterials.push({ id: m.id, gt: m.gt, jobs });
    console.log(
      `[Phase 2 Dawn] ${m.id.padEnd(14)} | S6K dec=${jsDecodeMs}ms bakeBC7=${gpuBakeBc7Ms}ms | `
      + `AVIF-sh bc7=${avShGpu.gpuBc7EncodeMs}ms | AVIF-nt bc7=${avNtGpu.gpuBc7EncodeMs}ms | `
      + `ETC1S wasm=${kEtcTr.wasmTranscodeMs}ms | UASTC wasm=${kUasTr.wasmTranscodeMs}ms`,
    );
  }

  // Destroy Dawn BEFORE Phase 3 CUDA scoring (zero WDDM overlap + 0 B leak check!)
  s6k.dispose();
  const leakCheck = s6k.vramSnapshot();
  device.destroy();
  if (leakCheck.liveBytes !== 0 || leakCheck.activeHandles !== 0) {
    throw new Error(`GPU VRAM leak detected in native-4K codec benchmark: ${JSON.stringify(leakCheck)}`);
  }
  console.log(`[Phase 2 Dawn] 0-leak verified: liveBytes=${leakCheck.liveBytes} B, activeHandles=${leakCheck.activeHandles}`);

  // -------------------------------------------------------------------------
  // PHASE 3: CUDA PyTorch Verified Native-4K Scoring
  // -------------------------------------------------------------------------
  console.log(`[Phase 3] Scoring all 5 codecs at native 4096^2 with verified VGG-19 feature distance (device=${opts.vggDevice})...`);
  const phase3 = runPyJson(opts.pythonExe, PY_PHASE3_SCORE, {
    toolsDir: path.join(ROOT, 'tools'),
    size: SIZE,
    vggDevice: opts.vggDevice,
    materials: scoreMaterials,
  }, opts.threads);

  // Assemble clean structured report + per-codec summaries
  const materialsOut = matMeta.map((m) => {
    const codecs = {};
    for (const cKey of ['s6k_ntc_4k', 'avif_shared_matched', 'avif_normal_tuned_matched', 'ktx2_etc1s_q160', 'ktx2_uastc_rdo2']) {
      codecs[cKey] = {
        ...phase2Meta[m.id][cKey],
        metrics: phase3.scored[m.id][cKey],
      };
    }
    return {
      id: m.id,
      label: m.label,
      category: m.category,
      borderMode: m.borderMode,
      source: m.source,
      codecs,
    };
  });

  function summarizeCodec(cKey, stage) {
    const list = materialsOut.map((m) => ({
      meta: m.codecs[cKey],
      sc: m.codecs[cKey].metrics[stage],
    }));
    const totalBytes = list.reduce((a, x) => a + x.meta.downloadBytes, 0);
    const out = {
      stage,
      totalDownloadBytes: totalBytes,
      totalDownloadMiB: +(totalBytes / 1048576).toFixed(2),
      medianDownloadMiB: +median(list.map((x) => x.meta.downloadMiB)).toFixed(3),
      residentVramMippedBc7MiB: list[0].meta.residentVramMippedBc7MiB,
      packed2TexMippedBc7MiB: list[0].meta.packed2TexMippedBc7MiB,
      conventionalGltf3MapMippedBc7MiB: list[0].meta.conventionalGltf3MapMippedBc7MiB,
      ...(stage === 'bc7' && list[0].meta.timedBc7Layout ? { timedBc7Layout: list[0].meta.timedBc7Layout } : {}),
      ...(list[0].meta.residentVramMippedRgba8MiB ? {
        residentVramMippedRgba8MiB: list[0].meta.residentVramMippedRgba8MiB,
        residentVramMip0Rgba8MiB: list[0].meta.residentVramMip0Rgba8MiB,
      } : {}),
      medianPsnr4kDb: +median(list.map((x) => x.sc.albedoPsnrDb)).toFixed(2),
      medianNormal4kDeg: +median(list.map((x) => x.sc.normalAngMeanDeg)).toFixed(2),
      medianRoughnessMae4k: +median(list.map((x) => x.sc.roughnessMae)).toFixed(4),
      medianFineContrastRatio4k: +median(list.map((x) => x.sc.fineContrastRatio4k)).toFixed(3),
      medianOffCenter4Fc: +median(list.map((x) => x.sc.offCenter4MeanFc)).toFixed(3),
      medianFineDetailCorr: +median(list.map((x) => x.sc.fineDetailCorr)).toFixed(3),
      medianFineDetailRmse: +median(list.map((x) => x.sc.fineDetailRmse)).toFixed(2),
      medianCenter512MsSsim: +median(list.map((x) => x.sc.center512MsSsim)).toFixed(4),
      medianCenter512Vgg19FeatureCosine: +median(list.map((x) => x.sc.center512Vgg19FeatureCosine)).toFixed(4),
    };
    if (cKey === 's6k_ntc_4k') {
      out.decodeMode = list[0].meta.decodeMode;
      out.medianJsDecodeMs = +median(list.map((x) => x.meta.jsDecodeMs)).toFixed(2);
      out.medianGpuBakeBc7Ms = +median(list.map((x) => x.meta.gpuBakeBc7Ms)).toFixed(2);
      out.medianTotalDecodeBakeBc7Ms = +median(list.map((x) => x.meta.totalDecodeBakeBc7Ms)).toFixed(2);
    } else if (cKey.startsWith('avif_')) {
      out.medianCpuDecodeMs = +median(list.map((x) => x.meta.cpuDecodeMs)).toFixed(2);
      out.medianGpuBc7EncodeMs = +median(list.map((x) => x.meta.gpuBc7EncodeMs)).toFixed(2);
      out.medianTotalDecodeToBc7Ms = +median(list.map((x) => x.meta.totalDecodeToBc7Ms)).toFixed(2);
    } else {
      out.medianWasmTranscodeMs = +median(list.map((x) => x.meta.wasmTranscodeMs)).toFixed(2);
      out.medianGpuBc7UploadMs = +median(list.map((x) => x.meta.gpuBc7UploadMs)).toFixed(2);
      out.medianTotalTranscodeUploadMs = +median(list.map((x) => x.meta.totalTranscodeUploadMs)).toFixed(2);
    }
    return out;
  }

  const report = {
    timestamp: new Date().toISOString(),
    version: '6.4.1',
    suite: 'Synth-6K v6.4.1 Native-4K (4096x4096) Matched-Bytes Codec Benchmark (4 Hero Materials)',
    resolution: SIZE,
    supportsBC,
    vggDevice: opts.vggDevice,
    thermalPacing: { maxCpuThreads: opts.threads, cooldownSec: opts.cooldownSec, sequentialMaterials: true },
    perceptualMetric: phase3.perceptualMetric,
    leakCheck,
    summaryBc7: {
      s6k_ntc_4k: summarizeCodec('s6k_ntc_4k', 'bc7'),
      avif_shared_matched: summarizeCodec('avif_shared_matched', 'bc7'),
      avif_normal_tuned_matched: summarizeCodec('avif_normal_tuned_matched', 'bc7'),
      ktx2_etc1s_q160: summarizeCodec('ktx2_etc1s_q160', 'bc7'),
      ktx2_uastc_rdo2: summarizeCodec('ktx2_uastc_rdo2', 'bc7'),
    },
    summaryPreBc7Rgba8: {
      s6k_ntc_4k: summarizeCodec('s6k_ntc_4k', 'rgba8'),
      avif_shared_matched: summarizeCodec('avif_shared_matched', 'rgba8'),
      avif_normal_tuned_matched: summarizeCodec('avif_normal_tuned_matched', 'rgba8'),
    },
    materials: materialsOut,
  };

  writeFileSync(opts.outJson, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(`\nSaved native-4K codec benchmark -> ${opts.outJson}`);
  if (!opts.keepWork) {
    rmSync(opts.workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
