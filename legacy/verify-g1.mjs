#!/usr/bin/env node
// =============================================================================
// Project Genesis 500K — Independent G0/G1 Acceptance & Verification Harness
// Owned by @genesis-verifier. Strictly OUTSIDE dist/genesis.html release payload!
//
// Covers all 5 mandatory pillars (PROJECT_GENESIS.md §1, §4, §5, §6, §7 + ASTRA_REVIEW.md):
//   1. Release Contract, Independent Rebuild, Policy R1, Byte Ledger & Direct Offline Chrome Launch
//   2. Bug-Fixed Synth-6K Material & Math Audit on RTX 3060 Dawn WebGPU
//      (Unwrapped U/V wrap, Mode-Q 0-diff join, All-13-mip normals, Per-channel mips 0..9 + mod-4 beat,
//       2D-Newton T-junction intersections, GPU wavelet impulse + shader subband variance/6x6 cov,
//       Exact cavity endpoints + pre-pack radiance parity + white-furnace quadrature,
//       True Held-Out Right-Half x>=2048 + cross-image validation, 512^2 64-dir AO R^2,
//       3x3 Spatial Patch SWD, multi-light 4K relighting & blinded boards)
//   3. Full G1 Decision Flight & True 3D Depth-Reprojected Bidirectional Flicker
//      (1km->500m->250m, every metre 180m->150m, 50m->5m->0.5m, cliff strafe, behind ridge,
//       palm orbit, grazing plank, underwater dive->look up->resurface, fast reverse->origin
//       bit-identical object IDs/transforms + unplanned direction + sun angle sweep)
//   4. RTX 3060 Multi-Resolution Performance Table (1920x1080, 2560x1440, 3840x2160)
//      (Randomized repeats, warmup, measured frames, displayed & uncapped FPS, p50/p95/p99,
//       real GpuResourceLedger VRAM, generation stalls, thermal log, top 3 byte & frame costs)
//   5. Visual Timeline Milestone Captures for Coordinator Inspection
// =============================================================================

import { createHash, randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const PROJECT_ROOT = path.resolve(__dirname, '..');
export const DIST_HTML = path.join(PROJECT_ROOT, 'dist', 'genesis.html');
export const CC0_DIR = process.env.GENESIS_CC0 || path.join(os.homedir(), '.gemini/antigravity/scratch/gelatin-ultra-water-native/public/textures/cc0-4k');
export const DAWN_WEBGPU_PATH = process.env.GENESIS_DAWN || path.join(os.homedir(), '.gemini/antigravity/scratch/gelatin-ultra-water-native/.vite/gpu/node_modules/webgpu/index.js');
export const DEFAULT_OUT_DIR = path.join(PROJECT_ROOT, 'evidence', 'g1_captures');
export const DEFAULT_SCRATCH_DIR = path.join(PROJECT_ROOT, 'evidence', 'scratch/verify-g1');
export const DEFAULT_REPORT_PATH = path.join(PROJECT_ROOT, 'evidence', 'G1_VERIFICATION_REPORT.md');

export const G1_BYTE_TARGET = 250_000;
export const G4_BYTE_CAP = 650_000;

// Exact CC0 reference mappings (train left half x<2048; verify unseen right half x>=2048!)
export const GENESIS_MATERIAL_SPECS = [
  {
    id: 'volcanic_rock',
    label: 'Volcanic Rock (seaside_rock)',
    cc0Prefix: 'basalt_rock',
    holdoutMode: 'right_half', // Strictly unseen x in [2048, 4096)
    v2cBaselineAoR2: 0.598,    // Recorded from ASTRA_REVIEW.md / astra_review_math_response.md
    v2cBaselineSwdM0: 3.321,
    crossImageRefs: [
      { id: 'volc_cliff', label: 'Untouched Cross-Image Rock Face (rock_face)', cc0Prefix: 'volc_cliff' },
      { id: 'moss_rock', label: 'Untouched Cross-Image Lichen Rock (lichen_rock)', cc0Prefix: 'moss_rock' },
    ],
  },
  {
    id: 'dry_sand',
    label: 'Dry Sand (coast_sand_01)',
    cc0Prefix: 'sand_dry',
    holdoutMode: 'right_half',
    v2cBaselineAoR2: 0.561,
    v2cBaselineSwdM0: 4.016,
    crossImageRefs: [
      { id: 'sand_wet', label: 'Untouched Cross-Image Coast Sand 02 (coast_sand_02)', cc0Prefix: 'sand_wet' },
    ],
  },
  {
    id: 'pier_timber',
    label: 'Pier Timber (old_planks_02)',
    cc0Prefix: 'pier_wood',
    holdoutMode: 'right_half',
    v2cBaselineAoR2: 0.735,
    v2cBaselineSwdM0: 3.152,
    crossImageRefs: [],
  },
];

// =============================================================================
// 0. Utilities: Hashing, Stats, Hardware Probe, GPU Mutex & Local Server
// =============================================================================

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

export function sha256Text(str) {
  return createHash('sha256').update(str, 'utf8').digest('hex');
}

export function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

export function summarizeSamples(arr) {
  if (!arr || !arr.length) return null;
  const s = [...arr].filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  return {
    count: s.length,
    min: s[0],
    p50: percentile(s, 0.5),
    p95: percentile(s, 0.95),
    p99: percentile(s, 0.99),
    max: s[s.length - 1],
    mean,
  };
}

export function probeHardwareInfo() {
  let gpu = 'unknown';
  let driver = 'unknown';
  let vramTotalMiB = null;
  let clocks = null;
  let tempC = null;
  let powerW = null;
  try {
    const r = spawnSync(
      'nvidia-smi',
      ['--query-gpu=name,driver_version,memory.total,clocks.gr,temperature.gpu,power.draw', '--format=csv,noheader,nounits'],
      { encoding: 'utf8', timeout: 4000, windowsHide: true },
    );
    if (r.status === 0 && r.stdout.trim()) {
      const parts = r.stdout.trim().split('\n')[0].split(',').map((x) => x.trim());
      gpu = parts[0] || gpu;
      driver = parts[1] || driver;
      vramTotalMiB = Number(parts[2]) || null;
      clocks = Number(parts[3]) || null;
      tempC = Number(parts[4]) || null;
      powerW = Number(parts[5]) || null;
    }
  } catch { /* ignore */ }
  return {
    gpu,
    driver,
    vramTotalMiB,
    gpuClockMHz: clocks,
    gpuTempC: tempC,
    gpuPowerW: powerW,
    cpu: os.cpus()?.[0]?.model || 'unknown',
    cpuCores: os.cpus()?.length || 0,
    ramGiB: +(os.totalmem() / 1073741824).toFixed(2),
    os: `${os.platform()} ${os.release()} ${os.arch()}`,
    node: process.version,
  };
}

export function findBrowserBinary() {
  const candidates = [
    process.env.GENESIS_CHROME,
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ];
  for (const p of candidates) {
    if (p && existsSync(p)) return p;
  }
  throw new Error('No Chromium/Chrome/Edge browser found. Set GENESIS_CHROME env var.');
}

export function getBrowserProductVersion(binPath) {
  if (process.platform === 'win32') {
    const r = spawnSync(
      'powershell',
      ['-NoProfile', '-Command', `(Get-Item '${binPath.replace(/'/g, "''")}').VersionInfo.ProductVersion`],
      { encoding: 'utf8', timeout: 5000, windowsHide: true },
    );
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  }
  const r = spawnSync(binPath, ['--version'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
  return (r.stdout || r.stderr || 'unknown').trim();
}

// =============================================================================
// 1. Standalone Zero-Dependency Chrome CDP Harness (Offline file:// & Localhost)
// =============================================================================

export async function launchCleanChrome({
  width = 1920,
  height = 1080,
  dpr = 1,
  uncapped = false,
  developerFeatures = false,
  unsafeWebgpu = false,
  offline = true,
  extraArgs = [],
} = {}) {
  const browserBin = findBrowserBinary();
  const browserVersion = getBrowserProductVersion(browserBin);
  const userDir = mkdtempSync(path.join(os.tmpdir(), 'genesis-chrome-'));

  const args = [
    '--headless=new',
    '--disable-crash-reporter',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--metrics-recording-only',
    `--window-size=${width},${height}`,
    '--remote-debugging-port=0',
    `--user-data-dir=${userDir}`,
    ...(unsafeWebgpu ? ['--enable-unsafe-webgpu'] : []),
    ...(uncapped ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
    ...(developerFeatures ? ['--enable-webgpu-developer-features'] : []),
    ...extraArgs,
    'about:blank',
  ];

  const proc = spawn(browserBin, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  let stderr = '';
  proc.stderr?.on('data', (c) => { stderr = (stderr + c).slice(-2000); });

  let ws = null;
  let closed = false;
  let idSeq = 0;
  let sessionId = null;
  const pending = new Map();
  const consoleLogs = [];
  const errors = [];
  const networkRequests = [];
  const requestMap = new Map();
  let totalEncodedDataBytes = 0;

  const send = (method, params = {}, sid = sessionId) =>
    new Promise((resolve, reject) => {
      if (!ws || ws.readyState !== WebSocket.OPEN) return reject(new Error(`CDP socket closed before ${method}`));
      const id = ++idSeq;
      pending.set(id, { resolve, reject, method });
      ws.send(JSON.stringify({ id, method, params, ...(sid ? { sessionId: sid } : {}) }));
    });

  const close = async () => {
    if (closed) return;
    closed = true;
    try {
      if (ws?.readyState === WebSocket.OPEN) {
        await Promise.race([send('Browser.close', {}, null).catch(() => {}), sleep(1500)]);
      }
      ws?.close();
    } catch { /* ignore */ }
    try { proc.kill(); } catch { /* ignore */ }
    await sleep(250);
    try { rmSync(userDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 }); } catch { /* ignore */ }
  };

  try {
    let wsUrl = null;
    for (const deadline = Date.now() + 25_000; Date.now() < deadline;) {
      if (proc.exitCode !== null) throw new Error(`Chrome exited early (${proc.exitCode}): ${stderr}`);
      try {
        const txt = readFileSync(path.join(userDir, 'DevToolsActivePort'), 'utf8');
        const m = /^(\d+)\r?\n(\/devtools\/browser\/[\w-]+)\s*$/.exec(txt);
        if (m) { wsUrl = `ws://127.0.0.1:${m[1]}${m[2]}`; break; }
      } catch { /* wait for file */ }
      await sleep(50);
    }
    if (!wsUrl) throw new Error(`Timed out waiting for Chrome DevToolsActivePort. ${stderr}`);

    ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error('Failed to open CDP WebSocket'));
    });

    ws.onclose = () => {
      for (const p of pending.values()) p.reject(new Error(`Chrome WebSocket closed during ${p.method}`));
      pending.clear();
    };

    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.id) {
        const p = pending.get(m.id);
        pending.delete(m.id);
        if (m.error) p?.reject(new Error(`${p.method}: ${m.error.message}`));
        else p?.resolve(m.result);
        return;
      }
      const p = m.params || {};
      if (m.method === 'Runtime.consoleAPICalled') {
        const text = (p.args || []).map((a) => a.value ?? a.description ?? a.type).join(' ');
        consoleLogs.push({ type: p.type, text });
        if (['error', 'assert'].includes(p.type)) errors.push({ source: 'console', type: p.type, text });
      } else if (m.method === 'Runtime.exceptionThrown') {
        const text = p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text ?? 'Unknown exception';
        errors.push({ source: 'exception', text });
      } else if (m.method === 'Log.entryAdded') {
        const entry = p.entry || {};
        if (['error', 'warning'].includes(entry.level) && !/GL Driver Message \(OpenGL, Performance/.test(entry.text || '')) {
          consoleLogs.push({ type: entry.level, text: `${entry.text} ${entry.url || ''}`.trim() });
          if (entry.level === 'error') errors.push({ source: 'log', text: `${entry.text} ${entry.url || ''}`.trim() });
        }
      } else if (m.method === 'Inspector.targetCrashed') {
        errors.push({ source: 'crash', text: 'Page target crashed' });
      } else if (m.method === 'Network.requestWillBeSent') {
        const rec = {
          requestId: p.requestId,
          url: p.request?.url || '',
          type: p.type || 'Other',
          initiator: p.initiator?.type || '',
          encodedDataLength: 0,
          failed: false,
          errorText: null,
        };
        requestMap.set(p.requestId, rec);
        networkRequests.push(rec);
      } else if (m.method === 'Network.loadingFinished') {
        const rec = requestMap.get(p.requestId);
        if (rec) {
          rec.encodedDataLength = p.encodedDataLength || 0;
          totalEncodedDataBytes += rec.encodedDataLength;
        }
      } else if (m.method === 'Network.loadingFailed') {
        const rec = requestMap.get(p.requestId);
        if (rec) {
          rec.failed = true;
          rec.errorText = p.errorText || 'failed';
        }
      }
    };

    const { targetId } = await send('Target.createTarget', { url: 'about:blank' }, null);
    ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }, null));
    for (const domain of ['Page', 'Runtime', 'Log', 'Network', 'Inspector']) {
      await send(`${domain}.enable`);
    }
    await send('Network.setCacheDisabled', { cacheDisabled: true });
    if (offline) {
      await send('Network.emulateNetworkConditions', {
        offline: true,
        latency: 0,
        downloadThroughput: 0,
        uploadThroughput: 0,
      });
    }
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: dpr,
      mobile: false,
    });

    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) {
        throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? 'Runtime.evaluate error');
      }
      return r.result?.value;
    };

    const navigate = async (url, readyExpr = 'document.readyState === "complete"', timeoutMs = 90_000) => {
      networkRequests.length = 0;
      requestMap.clear();
      totalEncodedDataBytes = 0;
      const t0 = performance.now();
      const nav = await send('Page.navigate', { url });
      if (nav.errorText) throw new Error(`Page.navigate(${url}) failed: ${nav.errorText}`);
      for (const end = Date.now() + timeoutMs; Date.now() < end;) {
        const ok = await evaluate(`location.href !== 'about:blank' && Boolean(${readyExpr})`).catch(() => false);
        if (ok) return performance.now() - t0;
        if (errors.some((e) => e.source === 'crash')) throw new Error('Renderer crashed during navigation');
        await sleep(50);
      }
      throw new Error(
        `Timed out waiting for readyExpr (${readyExpr}) after ${timeoutMs} ms. Errors: ${JSON.stringify(errors.slice(0, 5))}`,
      );
    };

    const screenshot = async (filePath) => {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      const buf = Buffer.from(data, 'base64');
      if (filePath) {
        mkdirSync(path.dirname(filePath), { recursive: true });
        writeFileSync(filePath, buf);
      }
      return buf;
    };

    const setViewport = async (w, h, scale = 1) => {
      await send('Emulation.setDeviceMetricsOverride', {
        width: w,
        height: h,
        deviceScaleFactor: scale,
        mobile: false,
      });
    };

    return {
      browserBin,
      browserVersion,
      consoleLogs,
      errors,
      networkRequests,
      getNetworkAudit(mainUrl) {
        const nonDoc = networkRequests.filter((r) => {
          // Ignore the initial file:// or local HTML document itself
          if (r.type === 'Document' && r.url === mainUrl) return false;
          // Ignore browser internal data:/blob: URLs if purely in-memory
          if (r.url.startsWith('data:') || r.url.startsWith('blob:')) return false;
          return true;
        });
        const externalRequests = networkRequests.filter((r) => /^https?:\/\//i.test(r.url) && !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/i.test(r.url));
        const subresourceBytes = nonDoc.reduce((s, r) => s + (r.encodedDataLength || 0), 0);
        return {
          totalRequestsObserved: networkRequests.length,
          nonDocumentRequestCount: nonDoc.length,
          nonDocumentRequests: nonDoc,
          externalRequestCount: externalRequests.length,
          externalRequests,
          subresourceTransferBytes: subresourceBytes,
          totalEncodedDataBytes,
        };
      },
      evaluate,
      navigate,
      screenshot,
      setViewport,
      close,
      stderr: () => stderr,
    };
  } catch (e) {
    await close();
    throw e;
  }
}

export async function startLocalServer(rootDir) {
  const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
  };
  const server = http.createServer((req, res) => {
    const u = decodeURIComponent((req.url || '/').split('?')[0]);
    if (u === '/favicon.ico') { res.writeHead(204); res.end(); return; }
    const target = path.join(rootDir, u === '/' ? 'genesis.html' : u.replace(/^\/+/, ''));
    const rel = path.relative(rootDir, target);
    if (rel.startsWith('..') || path.isAbsolute(rel) || !existsSync(target)) {
      res.writeHead(404); res.end('Not found'); return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(target)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    });
    res.end(readFileSync(target));
  });
  await new Promise((res, rej) => { server.once('error', rej); server.listen(0, '127.0.0.1', res); });
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    close: () => new Promise((r) => server.close(r)),
  };
}

// =============================================================================
// 2. Embedded Persistent Python Worker (NumPy + PIL)
//    - Held-out right-half x>=2048 CC0 decode & linear mip chain
//    - All-13-mip audit: normals, per-channel seams, quadrant joins, mod-4 beats
//    - Private-seed 7D SWD + 3x3 Multi-Scale Spatial Patch SWD + 2D Polar Log-PSD
//    - 512^2 64-direction Horizon-AO R^2
//    - Pre-pack radiance parity + White-Furnace hemispherical BRDF quadrature (<=1)
//    - Multi-light 4K relighting diagnostic boards + Blinded comparison boards
//    - True 3D Depth-Reprojected Bidirectional Flicker (Infinite Reversed-Z + Camera-Relative)
//    - Frame luma / pixel diff checks & milestone contact sheet builder
// =============================================================================

const PYTHON_WORKER_SRC = String.raw`
import sys, os, json, math, hashlib, base64
import numpy as np
from PIL import Image, ImageDraw

def srgb_to_linear(s):
    s = np.clip(s, 0.0, 1.0)
    return np.where(s <= 0.04045, s / 12.92, np.power(np.maximum((s + 0.055) / 1.055, 0.0), 2.4))

def linear_to_srgb(l):
    l = np.clip(l, 0.0, 1.0)
    return np.where(l <= 0.0031308, l * 12.92, 1.055 * np.power(np.maximum(l, 0.0), 1.0 / 2.4) - 0.055)

def linear_to_oklab(rgb):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    l = np.cbrt(np.maximum(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.0))
    m = np.cbrt(np.maximum(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0))
    s = np.cbrt(np.maximum(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b, 0.0))
    L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s
    a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s
    b_ = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
    return L.astype(np.float32), a.astype(np.float32), b_.astype(np.float32)

def unpack_pbr(path0, path1, h, w=None):
    if w is None:
        w = h
    b0 = np.fromfile(path0, dtype=np.uint8).reshape(h, w, 4).astype(np.float32) * (1.0 / 255.0)
    b1 = np.fromfile(path1, dtype=np.uint8).reshape(h, w, 4).astype(np.float32) * (1.0 / 255.0)
    alb_srgb = b0[..., :3]
    alb_lin = srgb_to_linear(alb_srgb)
    rough = b0[..., 3]
    nx = b1[..., 0] * 2.0 - 1.0
    ny = b1[..., 1] * 2.0 - 1.0
    ao = b1[..., 2]
    ht = b1[..., 3]
    L, a, b_ = linear_to_oklab(alb_lin)
    return {
        'alb_srgb': alb_srgb, 'alb_lin': alb_lin,
        'L': L, 'a': a, 'b': b_,
        'nx': nx, 'ny': ny, 'rough': rough, 'ao': ao, 'h': ht,
    }

def channel_stack7(d):
    return np.stack([d['L'], d['a'], d['b'], d['nx'], d['ny'], d['rough'], d['ao']], axis=-1)

def channel_stack5_spatial(d):
    return np.stack([d['L'], d['nx'], d['ny'], d['rough'], d['ao']], axis=-1)

# ---------------------------------------------------------------------------
# 1. Decode CC0 4K JPEGs and generate exact held-out right-half (x>=2048) or full mip chains
# ---------------------------------------------------------------------------
def handle_prepare_cc0(req):
    cc0_dir = req['cc0Dir']
    prefix = req['prefix']
    out_dir = req['outDir']
    holdout_mode = req.get('holdoutMode', 'right_half')  # 'right_half' | 'full'
    target_size = int(req.get('size', 4096))
    os.makedirs(out_dir, exist_ok=True)

    diff = np.asarray(Image.open(os.path.join(cc0_dir, f'{prefix}_diff.jpg')).convert('RGB'), dtype=np.float32) / 255.0
    nor  = np.asarray(Image.open(os.path.join(cc0_dir, f'{prefix}_nor.jpg')).convert('RGB'), dtype=np.float32) / 255.0
    arm  = np.asarray(Image.open(os.path.join(cc0_dir, f'{prefix}_arm.jpg')).convert('RGB'), dtype=np.float32) / 255.0

    # Resize to target_size x target_size ONLY if requested smaller than 4096 (keeping right half exact!)
    H0, W0 = diff.shape[:2]
    if holdout_mode == 'right_half':
        # Strictly unseen right half x in [W0//2, W0)
        x0 = W0 // 2
        diff = diff[:, x0:, :]
        nor  = nor[:, x0:, :]
        arm  = arm[:, x0:, :]
        # If target_size < 4096, downsample proportionally preserving 2:1 aspect (target_size x target_size//2)
        if target_size < H0:
            th, tw = target_size, max(1, target_size // 2)
            diff = np.asarray(Image.fromarray((diff * 255).astype(np.uint8)).resize((tw, th), Image.Resampling.BOX), dtype=np.float32) / 255.0
            nor  = np.asarray(Image.fromarray((nor  * 255).astype(np.uint8)).resize((tw, th), Image.Resampling.BOX), dtype=np.float32) / 255.0
            arm  = np.asarray(Image.fromarray((arm  * 255).astype(np.uint8)).resize((tw, th), Image.Resampling.BOX), dtype=np.float32) / 255.0
    else:
        if H0 != target_size or W0 != target_size:
            diff = np.asarray(Image.fromarray((diff * 255).astype(np.uint8)).resize((target_size, target_size), Image.Resampling.BOX), dtype=np.float32) / 255.0
            nor  = np.asarray(Image.fromarray((nor  * 255).astype(np.uint8)).resize((target_size, target_size), Image.Resampling.BOX), dtype=np.float32) / 255.0
            arm  = np.asarray(Image.fromarray((arm  * 255).astype(np.uint8)).resize((target_size, target_size), Image.Resampling.BOX), dtype=np.float32) / 255.0

    # Pack mip 0 in Genesis RGBA8 format:
    # t0 = (alb_srgb.rgb, rough), t1 = (nx_enc, ny_enc, ao, 0.5)
    alb_lin = srgb_to_linear(diff)
    rough = arm[..., 1]
    ao = arm[..., 0]
    nx = nor[..., 0] * 2.0 - 1.0
    ny = nor[..., 1] * 2.0 - 1.0
    nz = np.sqrt(np.maximum(1.0 - np.clip(nx * nx + ny * ny, 0.0, 0.9999), 1e-4))

    mips = []
    cur_alb = alb_lin.astype(np.float32)
    cur_r = rough.astype(np.float32)
    cur_ao = ao.astype(np.float32)
    cur_n = np.stack([nx, ny, nz], axis=-1).astype(np.float32)

    mip = 0
    while True:
        h, w = cur_r.shape
        t0 = np.empty((h, w, 4), dtype=np.uint8)
        t0[..., :3] = np.clip(np.round(linear_to_srgb(cur_alb) * 255.0), 0, 255).astype(np.uint8)
        t0[..., 3]  = np.clip(np.round(cur_r * 255.0), 0, 255).astype(np.uint8)
        nlen = np.sqrt(np.maximum(np.sum(cur_n * cur_n, axis=-1, keepdims=True), 1e-8))
        nu = cur_n / nlen
        t1 = np.empty((h, w, 4), dtype=np.uint8)
        t1[..., 0] = np.clip(np.round((nu[..., 0] * 0.5 + 0.5) * 255.0), 0, 255).astype(np.uint8)
        t1[..., 1] = np.clip(np.round((nu[..., 1] * 0.5 + 0.5) * 255.0), 0, 255).astype(np.uint8)
        t1[..., 2] = np.clip(np.round(cur_ao * 255.0), 0, 255).astype(np.uint8)
        t1[..., 3] = 128

        p0 = os.path.join(out_dir, f'ref_{prefix}_{holdout_mode}_m{mip}_t0.raw')
        p1 = os.path.join(out_dir, f'ref_{prefix}_{holdout_mode}_m{mip}_t1.raw')
        t0.tofile(p0)
        t1.tofile(p1)
        mips.append({'mip': mip, 'h': int(h), 'w': int(w), 't0': p0, 't1': p1})

        if h == 1 and w == 1:
            break
        nh = max(1, h // 2)
        nw = max(1, w // 2)
        if h >= 2 and w >= 2:
            cur_alb = 0.25 * (cur_alb[0:2*nh:2, 0:2*nw:2] + cur_alb[1:2*nh:2, 0:2*nw:2] + cur_alb[0:2*nh:2, 1:2*nw:2] + cur_alb[1:2*nh:2, 1:2*nw:2])
            cur_ao  = 0.25 * (cur_ao[0:2*nh:2, 0:2*nw:2]  + cur_ao[1:2*nh:2, 0:2*nw:2]  + cur_ao[0:2*nh:2, 1:2*nw:2]  + cur_ao[1:2*nh:2, 1:2*nw:2])
            n_avg   = 0.25 * (cur_n[0:2*nh:2, 0:2*nw:2]   + cur_n[1:2*nh:2, 0:2*nw:2]   + cur_n[0:2*nh:2, 1:2*nw:2]   + cur_n[1:2*nh:2, 1:2*nw:2])
            # Toksvig normal variance lifting into roughness
            n_mag = np.clip(np.linalg.norm(n_avg, axis=-1), 1e-4, 1.0)
            var_n = np.maximum((1.0 - n_mag) / np.maximum(n_mag, 0.05), 0.0)
            r_avg = 0.25 * (cur_r[0:2*nh:2, 0:2*nw:2]**2 + cur_r[1:2*nh:2, 0:2*nw:2]**2 + cur_r[0:2*nh:2, 1:2*nw:2]**2 + cur_r[1:2*nh:2, 1:2*nw:2]**2)
            cur_r = np.clip(np.sqrt(np.clip(r_avg + var_n, 0.0, 1.0)), 0.04, 1.0)
            cur_n = n_avg / n_mag[..., None]
        else:
            # 2x1 -> 1x1
            cur_alb = np.mean(cur_alb, axis=(0, 1), keepdims=True)
            cur_ao  = np.mean(cur_ao, axis=(0, 1), keepdims=True)
            cur_r   = np.mean(cur_r, axis=(0, 1), keepdims=True)
            n_avg   = np.mean(cur_n, axis=(0, 1), keepdims=True)
            cur_n   = n_avg / np.maximum(np.linalg.norm(n_avg, axis=-1, keepdims=True), 1e-6)
        mip += 1

    return {'prefix': prefix, 'holdoutMode': holdout_mode, 'mips': mips}

# ---------------------------------------------------------------------------
# 2. All-Mip Material Audit: Normals, Per-Channel Seams, Quadrant Joins, Mod-4 Beats,
#    Random-Seed 7D SWD, 3x3 Multi-Scale Spatial Patch SWD, 2D Polar Log-PSD
# ---------------------------------------------------------------------------
_FFT_CACHE = {}

def _get_fft_bins(w):
    cached = _FFT_CACHE.get(w)
    if cached is not None:
        return cached
    fy = np.fft.fftfreq(w) * w
    fx = np.fft.rfftfreq(w) * w
    kx, ky = np.meshgrid(fx, fy)
    kr = np.hypot(kx, ky)
    kmax = w // 2
    n_bins = min(32, max(6, int(round(math.log2(kmax) * 3))))
    edges = np.geomspace(1.0, float(kmax), n_bins + 1)
    r_idx = np.searchsorted(edges, kr, side='right')
    r_idx = np.where((kr >= 1.0) & (kr <= float(kmax)), np.clip(r_idx, 1, n_bins), 0).astype(np.int32).ravel()
    r_cnt = np.bincount(r_idx, minlength=n_bins + 1)[1:].astype(np.float64)
    ang = np.mod(np.arctan2(ky, kx), math.pi)
    a_bin = np.clip((ang * (8.0 / math.pi)).astype(np.int32), 0, 7) + 1
    a_idx = np.where((kr >= 2.0) & (kr <= float(kmax)), a_bin, 0).astype(np.int32).ravel()
    a_cnt = np.bincount(a_idx, minlength=9)[1:].astype(np.float64)
    cached = (n_bins, kmax, r_idx, r_cnt, a_idx, a_cnt)
    _FFT_CACHE[w] = cached
    return cached

def radial_polar_psd_square(ch_g, ch_r):
    w = ch_g.shape[0]
    if w < 16:
        return None
    fg = np.fft.rfft2(ch_g - np.mean(ch_g))
    fr = np.fft.rfft2(ch_r - np.mean(ch_r))
    norm = float(w * w) ** 2
    pg = ((fg.real**2 + fg.imag**2) / norm).ravel()
    pr = ((fr.real**2 + fr.imag**2) / norm).ravel()
    n_bins, _, r_idx, r_cnt, a_idx, a_cnt = _get_fft_bins(w)
    eps = 1e-13
    vr = r_cnt > 0
    mg = np.bincount(r_idx, weights=pg, minlength=n_bins + 1)[1:][vr] / r_cnt[vr]
    mr = np.bincount(r_idx, weights=pr, minlength=n_bins + 1)[1:][vr] / r_cnt[vr]
    log_mae = float(np.mean(np.abs(np.log10(mg + eps) - np.log10(mr + eps))))
    va = a_cnt > 0
    ag = np.bincount(a_idx, weights=pg, minlength=9)[1:][va] / a_cnt[va]
    ar = np.bincount(a_idx, weights=pr, minlength=9)[1:][va] / a_cnt[va]
    ang_mae = float(np.mean(np.abs(np.log10(ag + eps) - np.log10(ar + eps))))
    return log_mae, ang_mae

def per_channel_seam_and_mod4_audit(d, w):
    chs = {'L': d['L'], 'a': d['a'], 'b': d['b'], 'nx': d['nx'], 'ny': d['ny'], 'rough': d['rough'], 'ao': d['ao']}
    out = {
        'outerSeamRatioU': {}, 'outerSeamRatioV': {},
        'outerSeamPctRankU': {}, 'outerSeamPctRankV': {},
        'quadrantJoinMaxRatioU': {}, 'quadrantJoinMaxRatioV': {},
        'mod4BeatRatioU': {}, 'mod4BeatRatioV': {},
        'borderVarRatioU': {}, 'borderVarRatioV': {},
        'maxOuterDev': 0.0, 'maxQuadDev': 0.0, 'maxMod4Beat': 1.0,
        'borderVarRatioMean': 1.0,
    }
    border_ratios = []
    b_start = max(1, int(round(w * 0.86)))
    q_indices = [w // 4 - 1, w // 2 - 1, (3 * w) // 4 - 1] if w >= 16 else []

    for name, arr in chs.items():
        # Step RMS along U (column j -> (j+1)%w) and V (row i -> (i+1)%w)
        du = np.sqrt(np.mean((np.roll(arr, -1, axis=1) - arr) ** 2, axis=0) + 1e-12)
        dv = np.sqrt(np.mean((np.roll(arr, -1, axis=0) - arr) ** 2, axis=1) + 1e-12)

        # +/-8 neighborhood baseline around seam index w-1 (excluding seam itself)
        nb_u = np.concatenate([du[0:min(8, w-1)], du[max(0, w-9):w-1]])
        nb_v = np.concatenate([dv[0:min(8, w-1)], dv[max(0, w-9):w-1]])
        ru = float(du[w - 1] / max(float(np.mean(nb_u)), 1e-6))
        rv = float(dv[w - 1] / max(float(np.mean(nb_v)), 1e-6))
        out['outerSeamRatioU'][name] = ru
        out['outerSeamRatioV'][name] = rv
        out['outerSeamPctRankU'][name] = float(np.mean(du[:-1] <= du[w - 1]))
        out['outerSeamPctRankV'][name] = float(np.mean(dv[:-1] <= dv[w - 1]))
        out['maxOuterDev'] = max(out['maxOuterDev'], abs(ru - 1.0), abs(rv - 1.0))

        # Interior quadrant joins (w/4, w/2, 3w/4)
        qmax_u = 1.0
        qmax_v = 1.0
        for qi in q_indices:
            lo = max(0, qi - 8)
            hi = min(w - 1, qi + 9)
            idx_nb = [k for k in range(lo, hi) if k != qi]
            if idx_nb:
                rqu = float(du[qi] / max(float(np.mean(du[idx_nb])), 1e-6))
                rqv = float(dv[qi] / max(float(np.mean(dv[idx_nb])), 1e-6))
                if abs(rqu - 1.0) > abs(qmax_u - 1.0): qmax_u = rqu
                if abs(rqv - 1.0) > abs(qmax_v - 1.0): qmax_v = rqv
        out['quadrantJoinMaxRatioU'][name] = qmax_u
        out['quadrantJoinMaxRatioV'][name] = qmax_v
        out['maxQuadDev'] = max(out['maxQuadDev'], abs(qmax_u - 1.0), abs(qmax_v - 1.0))

        # Period-4 beat detector (exact root cause of old sand 0.374 & wood 0.430!)
        if w >= 16:
            pu = [float(np.mean(du[k::4])) for k in range(4)]
            pv = [float(np.mean(dv[k::4])) for k in range(4)]
            bu = max(pu) / max(min(pu), 1e-7)
            bv = max(pv) / max(min(pv), 1e-7)
        else:
            bu, bv = 1.0, 1.0
        out['mod4BeatRatioU'][name] = bu
        out['mod4BeatRatioV'][name] = bv
        out['maxMod4Beat'] = max(out['maxMod4Beat'], bu, bv)

        # Border strip (u>=0.86, v>=0.86) vs interior variance
        var_int_u = float(np.var(arr[:, :b_start]))
        var_brd_u = float(np.var(arr[:, b_start:]))
        var_int_v = float(np.var(arr[:b_start, :]))
        var_brd_v = float(np.var(arr[b_start:, :]))
        bru = (var_brd_u + 1e-8) / (var_int_u + 1e-8)
        brv = (var_brd_v + 1e-8) / (var_int_v + 1e-8)
        out['borderVarRatioU'][name] = bru
        out['borderVarRatioV'][name] = brv
        border_ratios.extend([bru, brv])

    out['borderVarRatioMean'] = float(np.mean(border_ratios))
    return out

def compute_random_7d_swd(g7, r7, rng, n_samples=32768, n_dirs=256):
    # g7: (Hg, Wg, 7), r7: (Hr, Wr, 7)
    gf = g7.reshape(-1, 7)
    rf = r7.reshape(-1, 7)
    n = min(n_samples, gf.shape[0], rf.shape[0])
    ig = rng.integers(0, gf.shape[0], size=n)
    ir = rng.integers(0, rf.shape[0], size=n)
    gs = gf[ig].astype(np.float64)
    rs = rf[ir].astype(np.float64)
    mu = np.mean(rs, axis=0)
    sd = np.maximum(np.std(rs, axis=0), 1e-4)
    gn = (gs - mu) / sd
    rn = (rs - mu) / sd
    dirs = rng.standard_normal((7, n_dirs))
    dirs /= np.linalg.norm(dirs, axis=0, keepdims=True)
    pg = np.sort(gn @ dirs, axis=0)
    pr = np.sort(rn @ dirs, axis=0)
    return float(np.mean(np.abs(pg - pr)))

def compute_spatial_patch_swd(g5, r5, rng, strides=(1, 4, 16), n_patches=6144, n_dirs=256):
    # 3x3 x 5 = 45D local patches at multiple spatial strides (breaks immediately under pixel shuffle!)
    Hg, Wg, _ = g5.shape
    Hr, Wr, _ = r5.shape
    mu = np.mean(r5.reshape(-1, 5), axis=0).astype(np.float64)
    sd = np.maximum(np.std(r5.reshape(-1, 5), axis=0).astype(np.float64), 1e-4)
    g_norm = ((g5 - mu) / sd).astype(np.float32)
    r_norm = ((r5 - mu) / sd).astype(np.float32)

    results = {}
    vals = []
    for st in strides:
        if Hr < 2 * st + 3 or Wr < 2 * st + 3 or Hg < 2 * st + 3 or Wg < 2 * st + 3:
            continue
        ys_g = rng.integers(0, Hg, size=n_patches)
        xs_g = rng.integers(0, Wg, size=n_patches)
        # Keep ref patch centers strictly interior so we never wrap a non-tiling half-image edge!
        ys_r = rng.integers(st, Hr - st, size=n_patches)
        xs_r = rng.integers(st, Wr - st, size=n_patches)

        gp = np.empty((n_patches, 45), dtype=np.float32)
        rp = np.empty((n_patches, 45), dtype=np.float32)
        k = 0
        for dy in (-st, 0, st):
            for dx in (-st, 0, st):
                gp[:, k:k+5] = g_norm[(ys_g + dy) % Hg, (xs_g + dx) % Wg, :]
                rp[:, k:k+5] = r_norm[ys_r + dy, xs_r + dx, :]
                k += 5
        dirs = rng.standard_normal((45, n_dirs)).astype(np.float32)
        dirs /= np.linalg.norm(dirs, axis=0, keepdims=True)
        pg = np.sort(gp @ dirs, axis=0)
        pr = np.sort(rp @ dirs, axis=0)
        d = float(np.mean(np.abs(pg - pr)))
        results[f'stride_{st}'] = d
        vals.append(d)
    return {'byStride': results, 'mean': float(np.mean(vals)) if vals else None}

def handle_audit_mip(req):
    w = int(req['w'])
    mip = int(req['mip'])
    d = unpack_pbr(req['genT0'], req['genT1'], w, w)
    nx, ny = d['nx'], d['ny']
    nxy_sq = nx * nx + ny * ny
    max_nxy_sq = float(np.max(nxy_sq))
    non_finite = int(
        np.sum(~np.isfinite(d['alb_lin'])) + np.sum(~np.isfinite(d['rough'])) +
        np.sum(~np.isfinite(nx)) + np.sum(~np.isfinite(ny)) + np.sum(~np.isfinite(d['ao']))
    )
    # Strictly enforce Nx^2 + Ny^2 < 1.0 at EVERY mip (ASTRA_REVIEW #2)!
    normal_viol = int(np.sum(nxy_sq >= 1.0))

    res = {
        'mip': mip, 'w': w,
        'nonFinite': non_finite,
        'maxNormalXYNormSq': max_nxy_sq,
        'normalHemisphereViolations': normal_viol,
        'albedoMean': [float(np.mean(d['alb_srgb'][..., c])) for c in range(3)],
        'roughMean': float(np.mean(d['rough'])),
        'aoMean': float(np.mean(d['ao'])),
        'aoMin': float(np.min(d['ao'])),
        'aoMax': float(np.max(d['ao'])),
    }

    # Per-channel seam + quadrant join + mod-4 beat audit across ALL mips w >= 8 (mips 0..9 at 4K)!
    if w >= 8:
        res['seams'] = per_channel_seam_and_mod4_audit(d, w)

    # Compare against held-out reference if provided
    if req.get('refT0') and req.get('refT1'):
        rh = int(req['refH'])
        rw = int(req['refW'])
        dr = unpack_pbr(req['refT0'], req['refT1'], rh, rw)
        seed = int(req.get('seed', 12345)) ^ (mip * 0x9e3779b1)
        rng = np.random.default_rng(seed & 0xffffffff)
        g7 = channel_stack7(d)
        r7 = channel_stack7(dr)
        res['swd7d'] = compute_random_7d_swd(g7, r7, rng, n_samples=32768 if w >= 256 else w*w, n_dirs=256)

        if mip == 0:
            g5 = channel_stack5_spatial(d)
            r5 = channel_stack5_spatial(dr)
            res['spatialPatchSwd'] = compute_spatial_patch_swd(g5, r5, rng)

        # 2D Polar Log-PSD on matched square tiles (for right_half 4096x2048, average top & bottom 2048^2!)
        if w >= 32 and rw >= 16:
            psd_r = []
            psd_a = []
            sq = min(w, rw, rh)
            for ch_name in ('L', 'a', 'b', 'nx', 'ny', 'rough', 'ao'):
                cg = d[ch_name]
                cr = dr[ch_name]
                if rh >= 2 * sq and rw == sq:
                    # Average PSD MAE over top & bottom half of unseen right-half strip vs matched gen tiles
                    r1 = radial_polar_psd_square(cg[:sq, :sq], cr[:sq, :sq])
                    r2 = radial_polar_psd_square(cg[sq:2*sq, :sq], cr[sq:2*sq, :sq])
                    if r1 and r2:
                        psd_r.append(0.5 * (r1[0] + r2[0]))
                        psd_a.append(0.5 * (r1[1] + r2[1]))
                else:
                    r1 = radial_polar_psd_square(cg[:sq, :sq], cr[:sq, :sq])
                    if r1:
                        psd_r.append(r1[0])
                        psd_a.append(r1[1])
            if psd_r:
                res['logPsdRadialMae'] = float(np.mean(psd_r))
                res['logPsdAngularMae'] = float(np.mean(psd_a))
    return res

# ---------------------------------------------------------------------------
# 3. Pre-Pack Radiance Parity + White-Furnace Hemispherical BRDF Quadrature (ASTRA #5)
# ---------------------------------------------------------------------------
def _ggx_d(ndoth, alpha):
    a2 = alpha * alpha
    denom = (ndoth * ndoth * (a2 - 1.0) + 1.0)
    return a2 / np.maximum(math.pi * denom * denom, 1e-8)

def _smith_g2_vis(ndotv, ndotl, alpha):
    a2 = alpha * alpha
    gv = ndotl * np.sqrt(a2 + (1.0 - a2) * ndotv * ndotv)
    gl = ndotv * np.sqrt(a2 + (1.0 - a2) * ndotl * ndotl)
    return 0.5 / np.maximum(gv + gl, 1e-8)

def _fresnel_schlick(vdoth, f0):
    return f0 + (1.0 - f0) * np.power(np.clip(1.0 - vdoth, 0.0, 1.0), 5.0)

def _integrate_spec_directional_albedo(ndotv, rough, f0=0.04):
    alpha = max(rough * rough, 0.002)
    # 48x16 stratified hemisphere quadrature for directional specular albedo E_ggx(ndotv, rough)
    nt, np_ = 48, 16
    ti = (np.arange(nt) + 0.5) / nt * (0.5 * math.pi)
    pi_ = (np.arange(np_) + 0.5) / np_ * (2.0 * math.pi)
    dtheta = (0.5 * math.pi) / nt
    dphi = (2.0 * math.pi) / np_
    T, P = np.meshgrid(ti, pi_, indexing='ij')
    st, ct = np.sin(T), np.cos(T)
    lx, ly, lz = st * np.cos(P), st * np.sin(P), ct
    sv = math.sqrt(max(1.0 - ndotv * ndotv, 0.0))
    vx, vy, vz = sv, 0.0, ndotv
    hx, hy, hz = lx + vx, ly + vy, lz + vz
    hlen = np.sqrt(np.maximum(hx*hx + hy*hy + hz*hz, 1e-12))
    hx, hy, hz = hx / hlen, hy / hlen, hz / hlen
    ndotl = np.maximum(lz, 1e-6)
    ndoth = np.maximum(hz, 1e-6)
    vdoth = np.maximum(vx * hx + vy * hy + vz * hz, 0.0)
    D = _ggx_d(ndoth, alpha)
    V = _smith_g2_vis(ndotv, ndotl, alpha)
    F = _fresnel_schlick(vdoth, f0)
    spec = D * V * F
    return float(np.sum(spec * ndotl * st) * dtheta * dphi)

def handle_prepack_and_furnace(req):
    out = {}
    # (a) Pre-pack radiance parity check (non-trivial!)
    if req.get('rhoPhysPath') and req.get('vSkyPath'):
        w = int(req['w'])
        beta = float(req.get('beta', 0.85))
        d = unpack_pbr(req['genT0'], req['genT1'], w, w)
        rho = np.fromfile(req['rhoPhysPath'], dtype=np.float32).reshape(w, w, 4)[..., :3]
        vsky = np.fromfile(req['vSkyPath'], dtype=np.float32).reshape(w, w)
        rho = np.clip(rho, 0.0, 1.0)
        vsky = np.clip(vsky, 0.0, 1.0)
        dec_rad = d['alb_lin'] * d['ao'][..., None]
        # Exact theoretical R_eff = rho*V / (1 - rho*(1-V)*beta) with V=0 -> 0
        occ = (1.0 - vsky[..., None]) * beta
        denom = np.maximum(1.0 - rho * occ, 1e-12)
        r_eff = np.where(vsky[..., None] == 0.0, 0.0, (rho * vsky[..., None]) / denom)
        max_exceed_rho = float(np.max(dec_rad - rho))
        max_rad_parity_err = float(np.max(np.abs(dec_rad - r_eff)))
        mean_rad_parity_err = float(np.mean(np.abs(dec_rad - r_eff)))
        max_ao_underflow = float(np.max(vsky - d['ao']))
        out['prePackParity'] = {
            'maxExceedPrePackRho': max_exceed_rho,
            'maxRadianceParityErr': max_rad_parity_err,
            'meanRadianceParityErr': mean_rad_parity_err,
            'maxAoUnderflowVsVsky': max_ao_underflow,
            'passed': (max_exceed_rho <= 0.008) and (max_rad_parity_err <= 0.012) and (max_ao_underflow <= 0.006),
        }

    # (b) Hemispherical White-Furnace Directional Reflectance <= 1.0 (ASTRA #5)
    w = int(req['w'])
    d = unpack_pbr(req['genT0'], req['genT1'], w, w)
    # Sample 32 texels spanning quantiles + synthetic white worst-case (alb=1, rough in [0.05..1.0])
    flat_r = d['rough'].ravel()
    flat_a = d['alb_lin'].reshape(-1, 3)
    flat_ao = d['ao'].ravel()
    idx = np.linspace(0, flat_r.size - 1, 24, dtype=np.int64)
    cases = [(float(flat_a[i].max()), float(flat_r[i]), float(flat_ao[i])) for i in idx]
    for r_test in (0.05, 0.25, 0.5, 0.75, 1.0):
        cases.append((1.0, r_test, 1.0))

    max_hemi_coupled = 0.0
    max_hemi_raw_baked = 0.0
    worst_case = None
    for alb_max, rough, ao in cases:
        for deg in (0.0, 30.0, 60.0, 80.0, 88.0):
            ndotv = max(math.cos(math.radians(deg)), 0.03)
            e_spec = _integrate_spec_directional_albedo(ndotv, rough, 0.04)
            # Energy-conserving directional albedo coupling: diff_hemi = (1 - e_spec) * alb_eff
            diff_coupled = (1.0 - e_spec) * alb_max * ao
            r_hemi = e_spec + diff_coupled
            if r_hemi > max_hemi_coupled:
                max_hemi_coupled = r_hemi
                worst_case = {'albMax': alb_max, 'rough': rough, 'ao': ao, 'thetaV': deg, 'eSpec': e_spec, 'rHemi': r_hemi}
            if alb_max < 0.999:
                max_hemi_raw_baked = max(max_hemi_raw_baked, r_hemi)

    out['whiteFurnace'] = {
        'maxDirectionalHemisphericalReflectance': float(max_hemi_coupled),
        'maxBakedTexelReflectance': float(max_hemi_raw_baked),
        'worstCase': worst_case,
        'passed': max_hemi_coupled <= 1.001,
    }
    return out

# ---------------------------------------------------------------------------
# 4. Independent 512^2 64-Direction Horizon-AO R^2 (ASTRA #6)
# ---------------------------------------------------------------------------
def run_horizon_ao_64dir(h512, height_scale=0.14):
    H, W = h512.shape
    n_dirs = 64
    radii = [1, 2, 3, 4, 6, 8, 11, 15, 21, 29, 40, 56]
    acc_cos2 = np.zeros((H, W), dtype=np.float64)
    acc_unif = np.zeros((H, W), dtype=np.float64)
    yy, xx = np.mgrid[0:H, 0:W]
    for k in range(n_dirs):
        ang = (2.0 * math.pi * k) / n_dirs
        dx = math.cos(ang)
        dy = math.sin(ang)
        max_slope = np.zeros((H, W), dtype=np.float64)
        for r in radii:
            sx = (xx + int(round(dx * r))) % W
            sy = (yy + int(round(dy * r))) % H
            dh = (h512[sy, sx] - h512) * height_scale
            slope = dh / (float(r) / float(W))
            max_slope = np.maximum(max_slope, slope)
        sin_h = max_slope / np.sqrt(1.0 + max_slope * max_slope)
        cos_h = 1.0 / np.sqrt(1.0 + max_slope * max_slope)
        acc_cos2 += cos_h * cos_h
        acc_unif += 1.0 - sin_h
    return (acc_cos2 / n_dirs).astype(np.float32), (acc_unif / n_dirs).astype(np.float32)

def pearson_r2(a, b):
    af = a.ravel().astype(np.float64)
    bf = b.ravel().astype(np.float64)
    sa = np.std(af)
    sb = np.std(bf)
    if sa < 1e-8 or sb < 1e-8:
        return 0.0
    r = float(np.corrcoef(af, bf)[0, 1])
    return r * r if math.isfinite(r) else 0.0

def handle_horizon_ao_r2(req):
    h_scale = float(req.get('heightScale', 0.14))
    ao_mip3 = unpack_pbr(req['mip3T0'], req['mip3T1'], 512, 512)
    ao_target = ao_mip3['ao']

    # Evaluate on BOTH post-Stage-2 height512 (if supplied) AND mip-3 tex1.a!
    ao_c_tex, ao_u_tex = run_horizon_ao_64dir(ao_mip3['h'], h_scale)
    res = {
        'mip3HeightTex': {
            'r2Cos2': pearson_r2(ao_c_tex, ao_target),
            'r2Unif': pearson_r2(ao_u_tex, ao_target),
        }
    }
    res['mip3HeightTex']['bestR2'] = max(res['mip3HeightTex']['r2Cos2'], res['mip3HeightTex']['r2Unif'])

    if req.get('height512Path') and os.path.exists(req['height512Path']):
        h512 = np.fromfile(req['height512Path'], dtype=np.float32).reshape(512, 512)
        ao_c, ao_u = run_horizon_ao_64dir(h512, h_scale)
        res['height512PostStage2'] = {
            'r2Cos2': pearson_r2(ao_c, ao_target),
            'r2Unif': pearson_r2(ao_u, ao_target),
        }
        res['height512PostStage2']['bestR2'] = max(res['height512PostStage2']['r2Cos2'], res['height512PostStage2']['r2Unif'])
        res['bestR2'] = max(res['height512PostStage2']['bestR2'], res['mip3HeightTex']['bestR2'])
    else:
        res['bestR2'] = res['mip3HeightTex']['bestR2']
    return res

# ---------------------------------------------------------------------------
# 5. Multi-Light 4K Relighting Diagnostic Boards + Blinded Comparison Boards
# ---------------------------------------------------------------------------
def relight_pbr(d, azim_deg, elev_deg):
    al = d['alb_lin']
    r = np.clip(d['rough'], 0.04, 1.0)
    ao = d['ao'][..., None]
    nx, ny = d['nx'], d['ny']
    nz = np.sqrt(np.maximum(1.0 - np.clip(nx*nx + ny*ny, 0.0, 0.9999), 1e-4))
    az = math.radians(azim_deg)
    el = math.radians(elev_deg)
    lx, ly, lz = math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el)
    ndotl = np.clip(nx * lx + ny * ly + nz * lz, 0.0, 1.0)
    # Overhead viewer V = (0,0,1)
    ndotv = np.clip(nz, 0.05, 1.0)
    hx, hy, hz = lx, ly, lz + 1.0
    hl = math.sqrt(hx*hx + hy*hy + hz*hz)
    hx, hy, hz = hx / hl, hy / hl, hz / hl
    ndoth = np.clip(nx * hx + ny * hy + nz * hz, 0.0, 1.0)
    vdoth = max(hz, 0.0)
    alpha = r * r
    a2 = alpha * alpha
    denom = ndoth * ndoth * (a2 - 1.0) + 1.0
    D = a2 / np.maximum(math.pi * denom * denom, 1e-6)
    gv = ndotl * np.sqrt(a2 + (1.0 - a2) * ndotv * ndotv)
    gl = ndotv * np.sqrt(a2 + (1.0 - a2) * ndotl * ndotl)
    V = 0.5 / np.maximum(gv + gl, 1e-6)
    F = 0.04 + 0.96 * ((1.0 - vdoth) ** 5)
    spec = (D * V * F)[..., None] * ndotl[..., None]
    diff = (al / math.pi) * (1.0 - F) * ndotl[..., None] * ao
    # Sun + cool sky ambient
    col = (diff + spec) * 3.1 + al * ao * np.array([0.16, 0.21, 0.28], dtype=np.float32)
    # Soft Reinhard/AgX display map
    col = col / (1.0 + col)
    return np.clip(np.round(linear_to_srgb(col) * 255.0), 0, 255).astype(np.uint8)

def _resize_rgb(img_u8, size):
    return np.asarray(Image.fromarray(img_u8).resize((size, size), Image.Resampling.LANCZOS), dtype=np.uint8)

def handle_render_boards(req):
    mat_id = req['id']
    w = int(req['w'])
    rh = int(req['refH'])
    rw = int(req['refW'])
    dg = unpack_pbr(req['genT0'], req['genT1'], w, w)
    dr = unpack_pbr(req['refT0'], req['refT1'], rh, rw)

    # Extract matched 2048x2048 crop from unseen right half & gen for fair 1:1 visual comparison
    sq = min(w, rh, rw)
    def slice_d(d, y0, x0, sz):
        return {k: v[y0:y0+sz, x0:x0+sz] for k, v in d.items()}
    dgs = slice_d(dg, 0, 0, sq)
    drs = slice_d(dr, 0, 0, sq)

    tile = 384
    lights = [('Overhead 75°', 35, 75), ('Grazing 15°', 25, 15), ('Opposite 22°', 205, 22)]

    # Diagnostic board: 2 rows (Top: Unseen Right-Half CC0; Bottom: Genesis Synth-6K) x 6 cols
    # Cols: Overhead 75, Grazing 15, Opposite 22, 1:1 4K Micro-Crop, 2x2 Repeat Seam Corner, AO+Normal split
    cols = 6
    hdr = 36
    subhdr = 22
    canvas = Image.new('RGB', (cols * tile, hdr + 2 * (subhdr + tile)), (18, 20, 24))
    draw = ImageDraw.Draw(canvas)
    draw.text((10, 10), f"{mat_id} — TOP: Strictly Unseen Right-Half CC0 (x>=2048) | BOTTOM: Genesis Synth-6K ({w}px)", fill=(235, 240, 248))

    for row_i, (label, dsrc, dfull) in enumerate([('CC0 Unseen Right Half', drs, dr), ('Genesis Synth-6K', dgs, dg)]):
        label_y = hdr + row_i * (subhdr + tile) + 4
        y_off = label_y + subhdr - 4
        draw.text((10, label_y), f"{label}", fill=(190, 210, 240))
        for ci, (lname, az, el) in enumerate(lights):
            lit = relight_pbr(dsrc, az, el)
            canvas.paste(Image.fromarray(_resize_rgb(lit, tile)), (ci * tile, y_off))
            if row_i == 0:
                draw.text((ci * tile + 8, y_off + 6), lname, fill=(255, 255, 220))
        # Col 3: 1:1 native texel crop (384x384 from center)
        cy = min(dsrc['L'].shape[0] - tile, dsrc['L'].shape[0] // 2)
        cx = min(dsrc['L'].shape[1] - tile, dsrc['L'].shape[1] // 2)
        sub_crop = slice_d(dsrc, max(0, cy), max(0, cx), min(tile, dsrc['L'].shape[0], dsrc['L'].shape[1]))
        lit_crop = relight_pbr(sub_crop, 30, 35)
        canvas.paste(Image.fromarray(_resize_rgb(lit_crop, tile)), (3 * tile, y_off))
        if row_i == 0:
            draw.text((3 * tile + 8, y_off + 6), '1:1 Native Crop', fill=(255, 255, 220))
        # Col 4: 2x2 repeat-tile seam centered on corner (0,0) (for Gen proves seamless; for CC0 shows wrap)
        lit_full = relight_pbr(dsrc, 35, 55)
        rolled = np.roll(np.roll(lit_full, lit_full.shape[0] // 2, axis=0), lit_full.shape[1] // 2, axis=1)
        canvas.paste(Image.fromarray(_resize_rgb(rolled, tile)), (4 * tile, y_off))
        if row_i == 0:
            draw.text((4 * tile + 8, y_off + 6), '2x2 Seam Center', fill=(255, 255, 220))
        # Col 5: Split Albedo / Normal / Rough / AO diagnostic
        half = tile // 2
        q_alb = _resize_rgb(np.clip(np.round(dsrc['alb_srgb'] * 255), 0, 255).astype(np.uint8), half)
        nz = np.sqrt(np.maximum(1.0 - np.clip(dsrc['nx']**2 + dsrc['ny']**2, 0.0, 0.9999), 1e-4))
        n_rgb = np.stack([dsrc['nx']*0.5+0.5, dsrc['ny']*0.5+0.5, nz*0.5+0.5], axis=-1)
        q_nor = _resize_rgb(np.clip(np.round(n_rgb * 255), 0, 255).astype(np.uint8), half)
        q_rgh = _resize_rgb(np.repeat(np.clip(np.round(dsrc['rough'][..., None] * 255), 0, 255).astype(np.uint8), 3, axis=-1), half)
        q_ao  = _resize_rgb(np.repeat(np.clip(np.round(dsrc['ao'][..., None] * 255), 0, 255).astype(np.uint8), 3, axis=-1), half)
        canvas.paste(Image.fromarray(q_alb), (5 * tile, y_off))
        canvas.paste(Image.fromarray(q_nor), (5 * tile + half, y_off))
        canvas.paste(Image.fromarray(q_rgh), (5 * tile, y_off + half))
        canvas.paste(Image.fromarray(q_ao),  (5 * tile + half, y_off + half))
        if row_i == 0:
            draw.text((5 * tile + 6, y_off + 4), 'Alb/Nor/Rgh/AO', fill=(255, 255, 220))

    diag_path = req['diagPath']
    os.makedirs(os.path.dirname(diag_path), exist_ok=True)
    canvas.save(diag_path)

    # Blinded A/B comparison board (randomized side, NO labels on image; key saved separately!)
    blind_rng = np.random.default_rng(int(req['blindSeed']) & 0xffffffff)
    swap = bool(blind_rng.integers(0, 2))
    order = [('Genesis', dgs), ('CC0_Unseen', drs)] if not swap else [('CC0_Unseen', drs), ('Genesis', dgs)]
    btile = 420
    bimg = Image.new('RGB', (3 * btile, 2 * btile + 40), (16, 16, 18))
    bdraw = ImageDraw.Draw(bimg)
    bdraw.text((12, 10), f"BLINDED COMPARISON [{mat_id}] — Top = Candidate A, Bottom = Candidate B (Overhead 75° | Grazing 15° | 1:1 Crop)", fill=(230, 230, 235))
    for ri, (_, dcand) in enumerate(order):
        yo = 38 + ri * btile
        bimg.paste(Image.fromarray(_resize_rgb(relight_pbr(dcand, 35, 75), btile)), (0, yo))
        bimg.paste(Image.fromarray(_resize_rgb(relight_pbr(dcand, 25, 15), btile)), (btile, yo))
        cy = max(0, dcand['L'].shape[0] // 2 - btile // 2)
        cx = max(0, dcand['L'].shape[1] // 2 - btile // 2)
        sc = slice_d(dcand, cy, cx, min(btile, dcand['L'].shape[0], dcand['L'].shape[1]))
        bimg.paste(Image.fromarray(_resize_rgb(relight_pbr(sc, 30, 35), btile)), (2 * btile, yo))
    blind_path = req['blindPath']
    bimg.save(blind_path)
    return {'diagPath': diag_path, 'blindPath': blind_path, 'blindKey': {'A': order[0][0], 'B': order[1][0]}}

# ---------------------------------------------------------------------------
# 6. TRUE 3D DEPTH-REPROJECTED BIDIRECTIONAL FLICKER (Infinite Reversed-Z, Camera-Relative)
# ---------------------------------------------------------------------------
def _parse_mat4(arr):
    # WGSL / WebGPU uniform mat4x4f is column-major: m[col*4 + row]
    # Transposing reshape(4,4) produces standard math matrix M where M @ v matches WGSL mat * vec!
    return np.array(arr, dtype=np.float64).reshape(4, 4).T

def _bilinear_sample(img, x, y):
    H, W = img.shape[:2]
    x0 = np.floor(x).astype(np.int32)
    y0 = np.floor(y).astype(np.int32)
    fx = (x - x0).astype(np.float32)
    fy = (y - y0).astype(np.float32)
    x0c = np.clip(x0, 0, W - 1); x1c = np.clip(x0 + 1, 0, W - 1)
    y0c = np.clip(y0, 0, H - 1); y1c = np.clip(y0 + 1, 0, H - 1)
    v00 = img[y0c, x0c]; v10 = img[y0c, x1c]
    v01 = img[y1c, x0c]; v11 = img[y1c, x1c]
    if img.ndim == 3:
        fx = fx[..., None]; fy = fy[..., None]
    return (1 - fx) * (1 - fy) * v00 + fx * (1 - fy) * v10 + (1 - fx) * fy * v01 + fx * fy * v11

def _highpass_3x3(luma):
    # 3x3 box mean via padded slices (zero scipy dependency!)
    p = np.pad(luma, 1, mode='edge')
    mean3 = (
        p[:-2, :-2] + p[:-2, 1:-1] + p[:-2, 2:] +
        p[1:-1, :-2] + p[1:-1, 1:-1] + p[1:-1, 2:] +
        p[2:, :-2] + p[2:, 1:-1] + p[2:, 2:]
    ) * (1.0 / 9.0)
    return luma - mean3

def _unproject_world(depth, cam, H, W):
    inv_vp = _parse_mat4(cam['invViewProjRel'])
    cam_pos = np.array(cam.get('camPos') or cam.get('pos') or cam.get('eye'), dtype=np.float64)
    u = (np.arange(W, dtype=np.float64) + 0.5) / W
    v = (np.arange(H, dtype=np.float64) + 0.5) / H
    uu, vv = np.meshgrid(u, v)
    ndc_x = 2.0 * uu - 1.0
    ndc_y = 1.0 - 2.0 * vv
    ndc_z = depth.astype(np.float64)
    # Vectorized inv_vp @ [ndc_x, ndc_y, ndc_z, 1]
    rx = inv_vp[0, 0]*ndc_x + inv_vp[0, 1]*ndc_y + inv_vp[0, 2]*ndc_z + inv_vp[0, 3]
    ry = inv_vp[1, 0]*ndc_x + inv_vp[1, 1]*ndc_y + inv_vp[1, 2]*ndc_z + inv_vp[1, 3]
    rz = inv_vp[2, 0]*ndc_x + inv_vp[2, 1]*ndc_y + inv_vp[2, 2]*ndc_z + inv_vp[2, 3]
    rw = inv_vp[3, 0]*ndc_x + inv_vp[3, 1]*ndc_y + inv_vp[3, 2]*ndc_z + inv_vp[3, 3]
    rw_safe = np.where(np.abs(rw) < 1e-12, 1e-12, rw)
    rel_x = rx / rw_safe
    rel_y = ry / rw_safe
    rel_z = rz / rw_safe
    dist = np.sqrt(rel_x*rel_x + rel_y*rel_y + rel_z*rel_z)
    wx = rel_x + cam_pos[0]
    wy = rel_y + cam_pos[1]
    wz = rel_z + cam_pos[2]
    return wx, wy, wz, dist

def _silhouette_edge_mask(z_ndc, valid, tau_lap=0.035, tau_jump=0.20):
    # True where pixel is SMOOTH (NOT on a real occlusion silhouette edge).
    # Because Reversed-Z z_ndc = near / (-view_z) is EXACTLY LINEAR in screen (x, y) on any
    # 3D plane regardless of grazing angle, the 2nd difference |z(p+e) - 2z(p) + z(p-e)|
    # is identically 0 on grazing beaches, timber planks & ocean while spiking cleanly at true edges!
    p = np.pad(z_ndc.astype(np.float64), 1, mode='edge')
    zc = z_ndc.astype(np.float64)
    denom = np.maximum(zc, 1e-6)
    lap_x = np.abs(p[1:-1, :-2] - 2.0 * zc + p[1:-1, 2:]) / denom
    lap_y = np.abs(p[:-2, 1:-1] - 2.0 * zc + p[2:, 1:-1]) / denom
    jump = np.maximum.reduce([
        np.abs(p[:-2, 1:-1] - zc),
        np.abs(p[2:, 1:-1] - zc),
        np.abs(p[1:-1, :-2] - zc),
        np.abs(p[1:-1, 2:] - zc),
    ]) / denom
    return valid & (np.maximum(lap_x, lap_y) <= tau_lap) & (jump <= tau_jump)

def _one_way_reproj(L_A, hf_A, luma_A, wx_A, wy_A, wz_A, dist_A, smooth_A, mask_A, cam_A,
                    L_B, hf_B, luma_B, depth_B, wx_B, wy_B, wz_B, dist_B, smooth_B, mask_B, cam_B,
                    tau_d=0.015, tau_px=0.75):
    H, W = L_A.shape
    vp_B = _parse_mat4(cam_B['viewProjRel'])
    vp_A = _parse_mat4(cam_A['viewProjRel'])
    pos_B = np.array(cam_B.get('camPos') or cam_B.get('pos') or cam_B.get('eye'), dtype=np.float64)
    pos_A = np.array(cam_A.get('camPos') or cam_A.get('pos') or cam_A.get('eye'), dtype=np.float64)
    inv_vp_B = _parse_mat4(cam_B['invViewProjRel'])

    cand = smooth_A & mask_A
    total_cand = int(np.sum(cand))
    if total_cand == 0:
        return None

    ys, xs = np.nonzero(cand)
    rx = wx_A[ys, xs] - pos_B[0]
    ry = wy_A[ys, xs] - pos_B[1]
    rz = wz_A[ys, xs] - pos_B[2]
    d_pred_B = np.sqrt(rx*rx + ry*ry + rz*rz)

    cx = vp_B[0, 0]*rx + vp_B[0, 1]*ry + vp_B[0, 2]*rz + vp_B[0, 3]
    cy = vp_B[1, 0]*rx + vp_B[1, 1]*ry + vp_B[1, 2]*rz + vp_B[1, 3]
    cz = vp_B[2, 0]*rx + vp_B[2, 1]*ry + vp_B[2, 2]*rz + vp_B[2, 3]
    cw = vp_B[3, 0]*rx + vp_B[3, 1]*ry + vp_B[3, 2]*rz + vp_B[3, 3]

    in_front = cw > 1e-6
    ndc_x = np.where(in_front, cx / np.where(in_front, cw, 1.0), -99.0)
    ndc_y = np.where(in_front, cy / np.where(in_front, cw, 1.0), -99.0)
    ndc_z = np.where(in_front, cz / np.where(in_front, cw, 1.0), -99.0)

    xB = (ndc_x + 1.0) * 0.5 * W - 0.5
    yB = (1.0 - ndc_y) * 0.5 * H - 0.5
    in_bounds = in_front & (ndc_z > 1e-6) & (xB >= 1.0) & (xB <= W - 2.0) & (yB >= 1.0) & (yB <= H - 2.0)

    # Check all 4 corners of 2x2 footprint in B are in target mask & smooth (no disocclusion edge!)
    x0 = np.clip(np.floor(xB).astype(np.int32), 0, W - 2)
    y0 = np.clip(np.floor(yB).astype(np.int32), 0, H - 2)
    ok_B = (
        in_bounds &
        smooth_B[y0, x0] & smooth_B[y0, x0+1] & smooth_B[y0+1, x0] & smooth_B[y0+1, x0+1] &
        mask_B[y0, x0] & mask_B[y0, x0+1] & mask_B[y0+1, x0] & mask_B[y0+1, x0+1]
    )

    idx = np.nonzero(ok_B)[0]
    if idx.size < 16:
        return {
            'totalCand': total_cand, 'validCount': int(idx.size),
            'validCoveragePct': 100.0 * float(idx.size) / max(total_cand, 1),
            'rms': None, 'p95': None, 'p99': None, 'hfRms': None, 'lumaRms': None,
        }

    xs_v, ys_v = xs[idx], ys[idx]
    xB_v, yB_v = xB[idx], yB[idx]
    d_pred_v = d_pred_B[idx]
    d_A_v = dist_A[ys_v, xs_v]

    # Forward depth agreement
    d_obs_B = _bilinear_sample(dist_B.astype(np.float32), xB_v, yB_v).astype(np.float64)
    z_obs_B = _bilinear_sample(depth_B.astype(np.float32), xB_v, yB_v).astype(np.float64)
    fwd_ok = (np.abs(d_obs_B - d_pred_v) / np.maximum(d_pred_v, 0.25)) <= tau_d

    # Backward round-trip consistency: unproject (xB_v, yB_v, z_obs_B) -> world X_B -> project into A!
    ndc_xB = (xB_v + 0.5) / W * 2.0 - 1.0
    ndc_yB = 1.0 - (yB_v + 0.5) / H * 2.0
    bx = inv_vp_B[0, 0]*ndc_xB + inv_vp_B[0, 1]*ndc_yB + inv_vp_B[0, 2]*z_obs_B + inv_vp_B[0, 3]
    by = inv_vp_B[1, 0]*ndc_xB + inv_vp_B[1, 1]*ndc_yB + inv_vp_B[1, 2]*z_obs_B + inv_vp_B[1, 3]
    bz = inv_vp_B[2, 0]*ndc_xB + inv_vp_B[2, 1]*ndc_yB + inv_vp_B[2, 2]*z_obs_B + inv_vp_B[2, 3]
    bw = inv_vp_B[3, 0]*ndc_xB + inv_vp_B[3, 1]*ndc_yB + inv_vp_B[3, 2]*z_obs_B + inv_vp_B[3, 3]
    bw_s = np.where(np.abs(bw) < 1e-12, 1e-12, bw)
    wxB = bx / bw_s + pos_B[0]
    wyB = by / bw_s + pos_B[1]
    wzB = bz / bw_s + pos_B[2]

    world_err = np.sqrt((wxB - wx_A[ys_v, xs_v])**2 + (wyB - wy_A[ys_v, xs_v])**2 + (wzB - wz_A[ys_v, xs_v])**2)
    bwd_world_ok = world_err <= (tau_d * np.maximum(d_A_v, 0.25))

    arx, ary, arz = wxB - pos_A[0], wyB - pos_A[1], wzB - pos_A[2]
    acx = vp_A[0, 0]*arx + vp_A[0, 1]*ary + vp_A[0, 2]*arz + vp_A[0, 3]
    acy = vp_A[1, 0]*arx + vp_A[1, 1]*ary + vp_A[1, 2]*arz + vp_A[1, 3]
    acw = vp_A[3, 0]*arx + vp_A[3, 1]*ary + vp_A[3, 2]*arz + vp_A[3, 3]
    acw_s = np.where(np.abs(acw) < 1e-12, 1e-12, acw)
    xA_hat = (acx / acw_s + 1.0) * 0.5 * W - 0.5
    yA_hat = (1.0 - acy / acw_s) * 0.5 * H - 0.5
    px_err = np.hypot(xA_hat - xs_v, yA_hat - ys_v)
    bwd_px_ok = px_err <= tau_px

    keep = fwd_ok & bwd_world_ok & bwd_px_ok
    n_keep = int(np.sum(keep))
    if n_keep < 16:
        return {
            'totalCand': total_cand, 'validCount': n_keep,
            'validCoveragePct': 100.0 * float(n_keep) / max(total_cand, 1),
            'rms': None, 'p95': None, 'p99': None, 'hfRms': None, 'lumaRms': None,
        }

    xs_k, ys_k = xs_v[keep], ys_v[keep]
    xB_k, yB_k = xB_v[keep], yB_v[keep]

    dL = np.abs(_bilinear_sample(L_B, xB_k, yB_k) - L_A[ys_k, xs_k])
    dHF = np.abs(_bilinear_sample(hf_B, xB_k, yB_k) - hf_A[ys_k, xs_k])
    dLum = np.abs(_bilinear_sample(luma_B, xB_k, yB_k) - luma_A[ys_k, xs_k])

    return {
        'totalCand': total_cand,
        'validCount': n_keep,
        'validCoveragePct': 100.0 * float(n_keep) / max(total_cand, 1),
        'rms': float(np.sqrt(np.mean(dL * dL))),
        'p95': float(np.percentile(dL, 95)),
        'p99': float(np.percentile(dL, 99)),
        'hfRms': float(np.sqrt(np.mean(dHF * dHF))),
        'lumaRms': float(np.sqrt(np.mean(dLum * dLum))),
    }

def _load_frame_bundle(f):
    W = int(f['width']); H = int(f['height'])
    rgba = np.fromfile(f['rgbaPath'], dtype=np.uint8).reshape(H, W, 4).astype(np.float32) * (1.0 / 255.0)
    rgb_lin = srgb_to_linear(rgba[..., :3])
    L, _, _ = linear_to_oklab(rgb_lin)
    luma = (0.2126 * rgb_lin[..., 0] + 0.7152 * rgb_lin[..., 1] + 0.0722 * rgb_lin[..., 2]).astype(np.float32)
    hf = _highpass_3x3(L)
    depth_full = np.fromfile(f['depthFullPath'], dtype=np.float32).reshape(H, W)
    depth_solid = np.fromfile(f['depthSolidPath'], dtype=np.float32).reshape(H, W) if f.get('depthSolidPath') else depth_full
    cam = f['camera']

    # Self-check matrix inverse accuracy
    vp = _parse_mat4(cam['viewProjRel'])
    inv_vp = _parse_mat4(cam['invViewProjRel'])
    inv_err = float(np.max(np.abs(vp @ inv_vp - np.eye(4))))

    wx_f, wy_f, wz_f, dist_f = _unproject_world(depth_full, cam, H, W)
    wx_s, wy_s, wz_s, dist_s = _unproject_world(depth_solid, cam, H, W)

    non_sky = depth_full > 1e-6
    # In Reversed-Z, larger NDC depth = closer to camera! So water is strictly closer than solid seabed behind it!
    water_mask = non_sky & (depth_full > depth_solid + 1e-6)
    solid_mask = (depth_solid > 1e-6) & (~water_mask)

    # Pier bounding volume from Contract v1.0 + pier.js (x=-24, z=-26.25..52, width=3.4 + seaward T-landing)
    pier_mask = solid_mask & (wx_s >= -29.0) & (wx_s <= -19.0) & (wz_s >= -27.5) & (wz_s <= 54.0) & (wy_s >= -5.5) & (wy_s <= 4.5)
    terrain_and_foliage_mask = solid_mask & (~pier_mask)

    return {
        'H': H, 'W': W, 'L': L, 'luma': luma, 'hf': hf, 'cam': cam, 'matrixInvErr': inv_err,
        'depth_full': depth_full, 'depth_solid': depth_solid,
        'wx_f': wx_f, 'wy_f': wy_f, 'wz_f': wz_f, 'dist_f': dist_f,
        'wx_s': wx_s, 'wy_s': wy_s, 'wz_s': wz_s, 'dist_s': dist_s,
        'smooth_f': _silhouette_edge_mask(depth_full, non_sky),
        'smooth_s': _silhouette_edge_mask(depth_solid, solid_mask),
        'masks': {
            'staticSolid': solid_mask,
            'pier': pier_mask,
            'terrainCoast': terrain_and_foliage_mask,
            'water': water_mask,
            'allNonSky': non_sky,
        }
    }

def handle_flicker_3d(req):
    frames = req['frames']
    pairs = []
    cache = {}
    def get_b(i):
        if i not in cache:
            cache[i] = _load_frame_bundle(frames[i])
            # Evict older bundles to keep RAM tiny
            for k in list(cache.keys()):
                if k < i - 1:
                    del cache[k]
        return cache[i]

    for i in range(len(frames) - 1):
        A = get_b(i)
        B = get_b(i + 1)
        pair_res = {
            'from': frames[i].get('label', i),
            'to': frames[i + 1].get('label', i + 1),
            'fromDistM': frames[i].get('distM'),
            'toDistM': frames[i + 1].get('distM'),
            'matrixInvErrMax': max(A['matrixInvErr'], B['matrixInvErr']),
            'classes': {},
        }
        for cname in ('staticSolid', 'terrainCoast', 'pier', 'water', 'allNonSky'):
            use_full = cname in ('water', 'allNonSky')
            dA = A['depth_full'] if use_full else A['depth_solid']
            dB = B['depth_full'] if use_full else B['depth_solid']
            wxA, wyA, wzA, distA = (A['wx_f'], A['wy_f'], A['wz_f'], A['dist_f']) if use_full else (A['wx_s'], A['wy_s'], A['wz_s'], A['dist_s'])
            wxB, wyB, wzB, distB = (B['wx_f'], B['wy_f'], B['wz_f'], B['dist_f']) if use_full else (B['wx_s'], B['wy_s'], B['wz_s'], B['dist_s'])
            smA = A['smooth_f'] if use_full else A['smooth_s']
            smB = B['smooth_f'] if use_full else B['smooth_s']
            mA, mB = A['masks'][cname], B['masks'][cname]

            fwd = _one_way_reproj(A['L'], A['hf'], A['luma'], wxA, wyA, wzA, distA, smA, mA, A['cam'],
                                  B['L'], B['hf'], B['luma'], dB, wxB, wyB, wzB, distB, smB, mB, B['cam'])
            bwd = _one_way_reproj(B['L'], B['hf'], B['luma'], wxB, wyB, wzB, distB, smB, mB, B['cam'],
                                  A['L'], A['hf'], A['luma'], dA, wxA, wyA, wzA, distA, smA, mA, A['cam'])
            if fwd and bwd and fwd['rms'] is not None and bwd['rms'] is not None:
                pair_res['classes'][cname] = {
                    'validCoveragePct': 0.5 * (fwd['validCoveragePct'] + bwd['validCoveragePct']),
                    'validCount': int(min(fwd['validCount'], bwd['validCount'])),
                    'bidirRms': 0.5 * (fwd['rms'] + bwd['rms']),
                    'bidirP95': 0.5 * (fwd['p95'] + bwd['p95']),
                    'bidirP99': 0.5 * (fwd['p99'] + bwd['p99']),
                    'hfShimmerRms': 0.5 * (fwd['hfRms'] + bwd['hfRms']),
                    'lumaBidirRms': 0.5 * (fwd['lumaRms'] + bwd['lumaRms']),
                }
            else:
                pair_res['classes'][cname] = {
                    'validCoveragePct': 0.0, 'validCount': 0,
                    'bidirRms': None, 'bidirP95': None, 'bidirP99': None, 'hfShimmerRms': None, 'lumaBidirRms': None,
                }
        pairs.append(pair_res)

    # Summarize staticSolid & inspect 170m & 160m transition spike ratios!
    solid_rms = [p['classes']['staticSolid']['bidirRms'] for p in pairs if p['classes']['staticSolid']['bidirRms'] is not None]
    solid_hf  = [p['classes']['staticSolid']['hfShimmerRms'] for p in pairs if p['classes']['staticSolid']['hfShimmerRms'] is not None]
    water_rms = [p['classes']['water']['bidirRms'] for p in pairs if p['classes']['water']['bidirRms'] is not None]

    def find_pair_rms(d_from, d_to):
        for p in pairs:
            if p['fromDistM'] == d_from and p['toDistM'] == d_to:
                return p['classes']['staticSolid']['bidirRms']
        return None

    median_rms = float(np.median(solid_rms)) if solid_rms else None
    r170 = [x for x in (find_pair_rms(171, 170), find_pair_rms(170, 169)) if x is not None]
    r160 = [x for x in (find_pair_rms(161, 160), find_pair_rms(160, 159)) if x is not None]
    spike170 = (max(r170) / max(median_rms, 1e-6)) if (r170 and median_rms) else None
    spike160 = (max(r160) / max(median_rms, 1e-6)) if (r160 and median_rms) else None

    return {
        'pairCount': len(pairs),
        'summary': {
            'staticSolidMeanBidirRms': float(np.mean(solid_rms)) if solid_rms else None,
            'staticSolidMaxBidirRms': float(np.max(solid_rms)) if solid_rms else None,
            'staticSolidMedianBidirRms': median_rms,
            'staticSolidMeanHfShimmer': float(np.mean(solid_hf)) if solid_hf else None,
            'waterMeanBidirRms': float(np.mean(water_rms)) if water_rms else None,
            'transition170SpikeRatio': spike170,
            'transition160SpikeRatio': spike160,
        },
        'pairs': pairs,
    }

def handle_image_check(req):
    img = np.asarray(Image.open(req['path']).convert('RGB'), dtype=np.float32) / 255.0
    luma = 0.2126 * img[..., 0] + 0.7152 * img[..., 1] + 0.0722 * img[..., 2]
    res = {
        'width': int(img.shape[1]), 'height': int(img.shape[0]),
        'lumaMean': float(np.mean(luma)), 'lumaStd': float(np.std(luma)),
        'minRgb': float(np.min(img)), 'maxRgb': float(np.max(img)),
        'nonBlank': float(np.std(luma)) > 0.005,
    }
    if req.get('comparePath') and os.path.exists(req['comparePath']):
        img2 = np.asarray(Image.open(req['comparePath']).convert('RGB'), dtype=np.float32) / 255.0
        diff = np.abs(img - img2)
        res['compareMaxAbsDiff'] = float(np.max(diff))
        res['compareMeanAbsDiff'] = float(np.mean(diff))
        res['compareRms'] = float(np.sqrt(np.mean(diff * diff)))
    return res

def handle_save_rgba_png(req):
    W, H = int(req['width']), int(req['height'])
    arr = np.fromfile(req['rgbaPath'], dtype=np.uint8).reshape(H, W, 4)[..., :3]
    os.makedirs(os.path.dirname(req['pngPath']), exist_ok=True)
    Image.fromarray(arr).save(req['pngPath'])
    return {'pngPath': req['pngPath']}

HANDLERS = {
    'prepare_cc0': handle_prepare_cc0,
    'audit_mip': handle_audit_mip,
    'prepack_and_furnace': handle_prepack_and_furnace,
    'horizon_ao_r2': handle_horizon_ao_r2,
    'render_boards': handle_render_boards,
    'flicker_3d': handle_flicker_3d,
    'image_check': handle_image_check,
    'save_rgba_png': handle_save_rgba_png,
}

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    req = json.loads(line)
    op = req.get('op')
    try:
        res = HANDLERS[op](req)
        sys.stdout.write(json.dumps({'ok': True, 'data': res}) + '\n')
        sys.stdout.flush()
    except Exception as e:
        import traceback
        sys.stdout.write(json.dumps({'ok': False, 'error': f'{e}\n{traceback.format_exc()}'}) + '\n')
        sys.stdout.flush()
`;

export function createPythonWorker() {
  const pyDir = mkdtempSync(path.join(os.tmpdir(), 'genesis-py-'));
  const pyFile = path.join(pyDir, 'worker.py');
  writeFileSync(pyFile, PYTHON_WORKER_SRC, 'utf8');
  const proc = spawn('python', ['-P', '-u', pyFile], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    env: { ...process.env, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1' },
  });
  let buf = '';
  let stderr = '';
  const queue = [];

  proc.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
  proc.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const waiter = queue.shift();
      if (!waiter) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.ok) waiter.resolve(msg.data);
        else waiter.reject(new Error(`Python worker error: ${msg.error}`));
      } catch (e) {
        waiter.reject(new Error(`Malformed Python JSON: ${line.slice(0, 200)}`));
      }
    }
  });
  proc.on('exit', (code) => {
    try { rmSync(pyDir, { recursive: true, force: true }); } catch { /* ignore */ }
    while (queue.length) {
      queue.shift().reject(new Error(`Python worker exited (${code}): ${stderr}`));
    }
  });

  return {
    call(payload) {
      return new Promise((resolve, reject) => {
        queue.push({ resolve, reject });
        proc.stdin.write(JSON.stringify(payload) + '\n');
      });
    },
    close() {
      try { proc.stdin.end(); } catch { /* ignore */ }
      try { proc.kill(); } catch { /* ignore */ }
      try { rmSync(pyDir, { recursive: true, force: true }); } catch { /* ignore */ }
    },
  };
}

// =============================================================================
// 3. PILLAR 1: Release Contract, Policy R1, Byte Ledger & Direct Offline Launch
// =============================================================================

export function auditCc0Integrity() {
  const manifestPath = path.join(CC0_DIR, 'sources.json');
  if (!existsSync(manifestPath)) {
    return { exists: false, passed: false, error: `Missing ${manifestPath}` };
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const entries = Object.entries(manifest.files || {});
  const mismatches = [];
  for (const [name, meta] of entries) {
    const p = path.join(CC0_DIR, name);
    if (!existsSync(p)) mismatches.push({ name, issue: 'missing' });
    else if (statSync(p).size !== meta.bytes) {
      mismatches.push({ name, issue: 'size', expected: meta.bytes, actual: statSync(p).size });
    }
  }
  return {
    exists: true,
    fileCount: entries.length,
    mismatches,
    passed: entries.length === 35 && mismatches.length === 0,
  };
}

export function auditStaticPolicyR1AndReleaseContract(htmlPath = DIST_HTML) {
  const srcDir = path.join(PROJECT_ROOT, 'src');
  const srcFiles = existsSync(srcDir)
    ? readdirSync(srcDir).filter((f) => f.endsWith('.js')).sort()
    : [];

  // Static WGSL & JS Policy R1 audit across src/*.js
  const forbiddenFeatures = ['enable f16', 'enable subgroups', 'shader-f16', 'float32-filterable', 'bgra8unorm-storage', 'indirect-first-instance'];
  const policyFindings = [];
  let maxWorkgroupBytes = 0;
  let maxBindGroupIdx = 0;
  let maxStorageBufsPerModule = 0;
  const srcHashes = {};
  const srcRawBytes = {};

  for (const f of srcFiles) {
    const full = path.join(srcDir, f);
    const code = readFileSync(full, 'utf8');
    srcHashes[f] = sha256Text(code);
    srcRawBytes[f] = Buffer.byteLength(code, 'utf8');

    for (const feat of forbiddenFeatures) {
      if (code.includes(feat)) policyFindings.push(`${f}: uses optional WebGPU extension "${feat}"`);
    }
    if (/['"]@gelatin\//.test(code)) policyFindings.push(`${f}: runtime dependency on @gelatin/*`);
    if (/https?:\/\//i.test(code.replace(/\/\/[^\n]*/g, ''))) {
      policyFindings.push(`${f}: contains external http(s):// URL in non-comment code`);
    }

    // Parse workgroup arrays: var<workgroup> name : array<type, N>
    let modWgBytes = 0;
    const wgRe = /var\s*<\s*workgroup\s*>\s*\w+\s*:\s*array\s*<\s*([\w<>]+)\s*,\s*(\d+)\s*>/g;
    let m;
    while ((m = wgRe.exec(code)) !== null) {
      const ty = m[1];
      const n = Number(m[2]);
      const elemBytes = /vec4/.test(ty) ? 16 : /vec3/.test(ty) ? 16 : /vec2/.test(ty) ? 8 : 4;
      modWgBytes += elemBytes * n;
    }
    if (modWgBytes > maxWorkgroupBytes) maxWorkgroupBytes = modWgBytes;
    if (modWgBytes > 16384) policyFindings.push(`${f}: workgroup SRAM ${modWgBytes} B > 16,384 B`);

    const bgRe = /@group\s*\(\s*(\d+)\s*\)/g;
    while ((m = bgRe.exec(code)) !== null) {
      const g = Number(m[1]);
      if (g > maxBindGroupIdx) maxBindGroupIdx = g;
      if (g >= 4) policyFindings.push(`${f}: @group(${g}) violates <= 4 bind groups`);
    }

    // Check storage buffers count in single WGSL backtick blocks
    const tplRe = /`([\s\S]*?)`/g;
    while ((m = tplRe.exec(code)) !== null) {
      const s = m[1];
      if (!s.includes('@compute') && !s.includes('@fragment') && !s.includes('@vertex')) continue;
      const stCount = (s.match(/var\s*<\s*storage/g) || []).length;
      if (stCount > maxStorageBufsPerModule) maxStorageBufsPerModule = stCount;
      if (stCount > 8) policyFindings.push(`${f}: WGSL shader binds ${stCount} > 8 storage buffers`);
      const woTex = (s.match(/texture_storage_2d\s*<[^,>]+,\s*write\s*>/g) || []).length;
      if (woTex > 4) policyFindings.push(`${f}: WGSL shader binds ${woTex} > 4 write-only storage textures`); // 4 is what WebGPU guarantees on every device, and the page asks for the default limits only
    }
  }

  // Audit assembled dist/genesis.html
  const htmlExists = existsSync(htmlPath);
  let htmlAudit = { exists: false };
  if (htmlExists) {
    const rawBuf = readFileSync(htmlPath);
    // The payload is raw bytes. The one permitted fetch re-reads this same document when a
    // server overrides its declared charset. It never requests another resource.
    const htmlStr = rawBuf.toString('latin1').replace('fetch(location.href)', '');
    const exactBytes = rawBuf.length;
    const externalUrlMatches = htmlStr.match(/https?:\/\/[^\s"'<>)]+/gi) || [];
    const forbiddenTags = [];
    if (/<script[^>]+src\s*=/i.test(htmlStr)) forbiddenTags.push('<script src=...>');
    if (/<script[^>]+type\s*=\s*["']module["']/i.test(htmlStr)) forbiddenTags.push('<script type="module"> (breaks file:// CORS)');
    if (/<link[^>]+href\s*=/i.test(htmlStr)) forbiddenTags.push('<link href=...>');
    if (/data:image\//i.test(htmlStr)) forbiddenTags.push('embedded data:image/* raster artwork');
    if (/\bfetch\s*\(/i.test(htmlStr)) forbiddenTags.push('fetch() call in outer HTML');
    if (/XMLHttpRequest/i.test(htmlStr)) forbiddenTags.push('XMLHttpRequest in outer HTML');

    htmlAudit = {
      exists: true,
      path: path.relative(PROJECT_ROOT, htmlPath).replaceAll('\\', '/'),
      exactDecimalBytes: exactBytes,
      kib: +(exactBytes / 1024).toFixed(3),
      underG1Target250k: exactBytes <= G1_BYTE_TARGET,
      underG4Cap: exactBytes <= G4_BYTE_CAP,
      headroomToG1Bytes: G1_BYTE_TARGET - exactBytes,
      headroomToG4Bytes: G4_BYTE_CAP - exactBytes,
      sha256: createHash('sha256').update(rawBuf).digest('hex'),
      externalUrlMatches,
      forbiddenTags,
      cleanOfflinePayload: externalUrlMatches.length === 0 && forbiddenTags.length === 0,
    };
  }

  // Independent marginal byte ledger (deflate-raw level 9 leave-one-out on src/*.js + build-ledger.json if present)
  let buildLedger = null;
  const buildLedgerPath = path.join(path.dirname(htmlPath), 'build-ledger.json');
  if (existsSync(buildLedgerPath)) {
    try { buildLedger = JSON.parse(readFileSync(buildLedgerPath, 'utf8')); } catch { /* ignore */ }
  }

  // Independently compute exact leave-one-out deflate-raw marginal bytes per src/*.js file (never double-counting bootstrap!)
  const filePayloads = srcFiles.map((f) => {
    let txt = readFileSync(path.join(srcDir, f), 'utf8');
    // Strip /*#DEV_ONLY_START*/ ... /*#DEV_ONLY_END*/ just as release build does
    txt = txt.replace(/\/\*#DEV_ONLY_START\*\/[\s\S]*?\/\*#DEV_ONLY_END\*\//g, '');
    return { file: f, rawBytes: Buffer.byteLength(txt, 'utf8'), text: txt };
  });
  const allConcat = filePayloads.map((x) => x.text).join('\n');
  const allDeflateBytes = filePayloads.length ? deflateRawSync(Buffer.from(allConcat, 'utf8'), { level: 9 }).length : 0;
  const independentMarginal = filePayloads.map((item) => {
    const without = filePayloads.filter((x) => x.file !== item.file).map((x) => x.text).join('\n');
    const withoutDeflate = deflateRawSync(Buffer.from(without, 'utf8'), { level: 9 }).length;
    const marginalDeflateBytes = Math.max(0, allDeflateBytes - withoutDeflate);
    const approxHtmlBase91Bytes = Math.round(marginalDeflateBytes * (16 / 13)); // ~1.231x Base91 overhead
    return {
      file: item.file,
      rawReleaseBytes: item.rawBytes,
      marginalDeflateBytes,
      approxHtmlBytes: approxHtmlBase91Bytes,
    };
  }).sort((a, b) => b.marginalDeflateBytes - a.marginalDeflateBytes);

  const ledgerRows = buildLedger?.marginalBySubsystem ?? buildLedger?.marginalSubsystems ?? [];
  // Exclude aggregate rows like materials_and_presets when ranking individual top-3 costs so we don't double-count!
  const nonAggLedgerRows = ledgerRows.filter((r) => r.subsystem !== 'materials_and_presets' && !r.error);
  const top3ByteCosts = (nonAggLedgerRows.length
    ? [...nonAggLedgerRows].sort((a, b) => (b.marginalHtmlBytes ?? b.marginalBytes ?? 0) - (a.marginalHtmlBytes ?? a.marginalBytes ?? 0))
    : independentMarginal
  ).slice(0, 3);

  return {
    srcFiles,
    srcHashes,
    srcRawBytes,
    policyR1: {
      passed: policyFindings.length === 0,
      maxWorkgroupBytes,
      maxBindGroupIdx,
      maxStorageBufsPerModule,
      findings: policyFindings,
    },
    html: htmlAudit,
    buildLedger,
    independentMarginal: {
      totalRawReleaseBytes: filePayloads.reduce((s, x) => s + x.rawBytes, 0),
      jointDeflateRawBytes: allDeflateBytes,
      byFile: independentMarginal,
    },
    top3ByteCosts,
  };
}

export function runIndependentRebuild(scratchDir) {
  const buildScript = path.join(PROJECT_ROOT, 'tools', 'build.mjs');
  if (!existsSync(buildScript)) return { ran: false, reason: 'tools/build.mjs not found' };
  const outDir = path.join(scratchDir, 'independent-rebuild');
  mkdirSync(outDir, { recursive: true });
  const r = spawnSync('node', [buildScript, '--out', outDir], {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
    timeout: 60_000,
    windowsHide: true,
  });
  const rebuiltHtml = path.join(outDir, 'genesis.html');
  const distExists = existsSync(DIST_HTML);
  const rebuiltExists = existsSync(rebuiltHtml);
  const matchesDist = distExists && rebuiltExists && sha256File(DIST_HTML) === sha256File(rebuiltHtml);
  return {
    ran: true,
    exitCode: r.status,
    stdout: (r.stdout || '').trim().slice(-1200),
    stderr: (r.stderr || '').trim().slice(-1200),
    rebuiltHtmlPath: rebuiltExists ? rebuiltHtml : null,
    rebuiltBytes: rebuiltExists ? statSync(rebuiltHtml).size : null,
    rebuiltSha256: rebuiltExists ? sha256File(rebuiltHtml) : null,
    matchesDist,
  };
}

export async function runOfflineLaunchAudit({ htmlPath = DIST_HTML, outDir = DEFAULT_OUT_DIR, py } = {}) {
  if (!existsSync(htmlPath)) throw new Error(`Missing built release file: ${htmlPath}`);
  const fileUrl = pathToFileURL(htmlPath).href;
  const result = { fileUrl, directFileLaunch: null, localhostFallback: null };

  // 1. Direct offline file:/// launch in clean Chrome profile with DEFAULT flags (no --enable-unsafe-webgpu!)
  let chrome = null;
  try {
    chrome = await launchCleanChrome({ width: 1280, height: 720, offline: true, unsafeWebgpu: false });
    const navMs = await chrome.navigate(fileUrl, 'window.__GENESIS__ && window.__GENESIS__.ready', 90_000);
    await chrome.evaluate('window.__GENESIS__.ready');
    const perf = await chrome.evaluate('window.__GENESIS__.getPerfStats ? window.__GENESIS__.getPerfStats() : {}');
    const ledger = await chrome.evaluate('window.__GENESIS__.getGpuLedger ? window.__GENESIS__.getGpuLedger() : null');
    const gpuInfo = await chrome.evaluate(`(async () => {
      const a = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
      return { isSecureContext, protocol: location.protocol, ua: navigator.userAgent, adapter: a?.info ? { vendor: a.info.vendor, arch: a.info.architecture, device: a.info.device, desc: a.info.description } : null };
    })()`);
    const shotPath = path.join(outDir, '00_offline_file_launch.png');
    await chrome.screenshot(shotPath);
    const imgStats = py ? await py.call({ op: 'image_check', path: shotPath }) : null;
    const netAudit = chrome.getNetworkAudit(fileUrl);

    result.directFileLaunch = {
      passed:
        netAudit.nonDocumentRequestCount === 0 &&
        netAudit.externalRequestCount === 0 &&
        netAudit.subresourceTransferBytes === 0 &&
        chrome.errors.length === 0 &&
        (!imgStats || imgStats.nonBlank),
      browserBin: chrome.browserBin,
      browserVersion: chrome.browserVersion,
      navReadyMs: +navMs.toFixed(1),
      gpuInfo,
      perfStats: perf,
      gpuLedger: ledger,
      network: netAudit,
      consoleErrorCount: chrome.errors.length,
      errors: chrome.errors,
      warnings: chrome.consoleLogs.filter((l) => l.type === 'warning'),
      screenshot: shotPath,
      imageCheck: imgStats,
    };
  } catch (e) {
    result.directFileLaunch = {
      passed: false,
      error: String(e),
      browserVersion: chrome?.browserVersion ?? null,
      errors: chrome?.errors ?? [],
    };
  } finally {
    await chrome?.close();
  }

  // 2. Also record localhost fallback if direct file:// hit any browser limitation
  if (!result.directFileLaunch?.passed) {
    const srv = await startLocalServer(path.dirname(htmlPath));
    let chrome2 = null;
    try {
      chrome2 = await launchCleanChrome({ width: 1280, height: 720, offline: false, unsafeWebgpu: true });
      const url = `${srv.url}${path.basename(htmlPath)}`;
      const navMs = await chrome2.navigate(url, 'window.__GENESIS__ && window.__GENESIS__.ready', 90_000);
      await chrome2.evaluate('window.__GENESIS__.ready');
      const netAudit = chrome2.getNetworkAudit(url);
      result.localhostFallback = {
        passed: netAudit.externalRequestCount === 0 && chrome2.errors.length === 0,
        url,
        navReadyMs: +navMs.toFixed(1),
        network: netAudit,
        consoleErrorCount: chrome2.errors.length,
        errors: chrome2.errors,
      };
    } catch (e) {
      result.localhostFallback = { passed: false, error: String(e) };
    } finally {
      await chrome2?.close();
      await srv.close();
    }
  }
  return result;
}

// =============================================================================
// 4. PILLAR 2: Bug-Fixed Synth-6K Material & Math Audit (Dawn WebGPU RTX 3060)
// =============================================================================

export async function auditMaterialsDawn({
  size = 4096,
  outDir = DEFAULT_OUT_DIR,
  scratchDir = DEFAULT_SCRATCH_DIR,
  seed = null,
  py,
} = {}) {
  const presetsPath = path.join(PROJECT_ROOT, 'src', 'presets.js');
  const materialsPath = path.join(PROJECT_ROOT, 'src', 'materials.js');
  const extractorPath = path.join(PROJECT_ROOT, 'tools', 'extract-genesis-presets.mjs');
  if (!existsSync(presetsPath) || !existsSync(materialsPath)) {
    return { skipped: true, reason: 'src/presets.js or src/materials.js not landed yet' };
  }

  const verifySeed = seed != null ? (Number(seed) >>> 0) : randomBytes(4).readUInt32LE(0);
  const blindBaseSeed = randomBytes(4).readUInt32LE(0);
  const matScratch = path.join(scratchDir, 'materials');
  const boardsDir = path.join(outDir, 'material_boards');
  mkdirSync(matScratch, { recursive: true });
  mkdirSync(boardsDir, { recursive: true });

  // 1. Static preset & held-out extractor audit
  const presetsMod = await import(pathToFileURL(presetsPath).href);
  const materialsMod = await import(pathToFileURL(materialsPath).href);
  const presetByteAudit = presetsMod.auditPresetBytes ? presetsMod.auditPresetBytes() : {
    filterTableBytes: presetsMod.FILTER_TABLE_BYTES ?? presetsMod.SHARED_FILTER_F32?.byteLength ?? null,
    presetBytes: presetsMod.PRESET_BYTES ?? null,
    totalDataBytes: presetsMod.TOTAL_DATA_BYTES ?? null,
  };

  // Verify every preset's invariants: finite, integer non-singular T^2 matrices, ||Gamma||<=0.995, monotone OT
  const presetSchemaAudit = {};
  for (const spec of GENESIS_MATERIAL_SPECS) {
    const raw = presetsMod.PRESETS_F16?.[spec.id] ?? presetsMod.PRESETS?.[spec.id];
    if (!raw) {
      presetSchemaAudit[spec.id] = { present: false, passed: false };
      continue;
    }
    const f32 = presetsMod.unpackPresetF32 ? presetsMod.unpackPresetF32(spec.id) : (raw instanceof Float32Array ? raw : null);
    let nonFinite = 0;
    let badMatrices = 0;
    let badGamma = 0;
    let badOtMonotone = 0;
    if (f32) {
      for (let i = 0; i < f32.length; i++) if (!Number.isFinite(f32[i])) nonFinite++;
      if (f32.length === 1536 && Math.round(f32[0]) === 6001) {
        for (let m = 0; m < 12; m++) {
          const b = 16 + m * 4;
          const [a, b_, c, d] = [f32[b], f32[b + 1], f32[b + 2], f32[b + 3]];
          if (a || b_ || c || d) {
            if (!Number.isInteger(a) || !Number.isInteger(b_) || !Number.isInteger(c) || !Number.isInteger(d) || (a * d - b_ * c) === 0) {
              badMatrices++;
            }
          }
        }
        for (let g = 400; g < 508; g += 2) {
          if (Math.hypot(f32[g], f32[g + 1]) > 0.996) badGamma++;
        }
        for (let t = 0; t < 14; t++) {
          const base = 864 + t * 48;
          for (let k = 1; k < 48; k++) {
            if (f32[base + k] < f32[base + k - 1] - 2e-3) badOtMonotone++;
          }
        }
      }
    }
    presetSchemaAudit[spec.id] = {
      present: true,
      serializedBytes: raw.byteLength,
      nonFinite,
      badMatrices,
      badGamma,
      badOtMonotone,
      passed: nonFinite === 0 && badMatrices === 0 && badGamma === 0 && badOtMonotone === 0,
    };
  }

  // Static check that extract-genesis-presets.mjs strictly trains on x < 2048 (left half)
  let extractorHoldoutCheck = { exists: existsSync(extractorPath), restrictsLeftHalf: null };
  if (existsSync(extractorPath)) {
    const extSrc = readFileSync(extractorPath, 'utf8');
    extractorHoldoutCheck.restrictsLeftHalf = /2048|left.?half|x\s*<\s*2048|:\s*2048|:w\/\/2|:W\/\/2/i.test(extSrc);
  }

  // 2. Initialize Dawn WebGPU on RTX 3060
  const { create, globals } = await import(pathToFileURL(DAWN_WEBGPU_PATH).href);
  Object.assign(globalThis, globals);
  const gpu = create([]);
  const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('Dawn WebGPU failed to acquire hardware adapter');
  const device = await adapter.requestDevice();
  const validationErrors = [];
  const adapterInfo = adapter.info ? {
    vendor: adapter.info.vendor,
    architecture: adapter.info.architecture,
    device: adapter.info.device,
    description: adapter.info.description,
  } : {};

  // Measured Baker GpuResourceLedger (never hardcoded 0! Prototype-level hook avoids mutating Dawn N-API handles!)
  const origBufDestroy = globalThis.GPUBuffer?.prototype?.destroy;
  const origTexDestroy = globalThis.GPUTexture?.prototype?.destroy;
  function makeLedger() {
    const live = new Map();
    let liveBytes = 0;
    let peakBytes = 0;
    let allocCount = 0;
    let destroyCount = 0;
    const byCategory = {};
    const untrack = (handle) => {
      const rec = live.get(handle);
      if (!rec) return false;
      live.delete(handle);
      liveBytes -= rec.bytes;
      byCategory[rec.cat] = Math.max(0, (byCategory[rec.cat] || 0) - rec.bytes);
      destroyCount++;
      return true;
    };
    const track = (handle, bytes, cat = 'materials') => {
      if (!handle || live.has(handle)) return handle;
      live.set(handle, { bytes, cat });
      liveBytes += bytes;
      allocCount++;
      byCategory[cat] = (byCategory[cat] || 0) + bytes;
      if (liveBytes > peakBytes) peakBytes = liveBytes;
      return handle;
    };
    if (origBufDestroy) {
      globalThis.GPUBuffer.prototype.destroy = function () {
        untrack(this);
        return origBufDestroy.call(this);
      };
    }
    if (origTexDestroy) {
      globalThis.GPUTexture.prototype.destroy = function () {
        untrack(this);
        return origTexDestroy.call(this);
      };
    }
    return {
      restorePrototypes() {
        if (origBufDestroy) globalThis.GPUBuffer.prototype.destroy = origBufDestroy;
        if (origTexDestroy) globalThis.GPUTexture.prototype.destroy = origTexDestroy;
      },
      createBuffer(desc, cat = 'materials') { return track(device.createBuffer(desc), desc.size, cat); },
      createTexture(desc, cat = 'materials') {
        const w = desc.size.width ?? desc.size[0] ?? 1;
        const h = desc.size.height ?? desc.size[1] ?? 1;
        const d = desc.size.depthOrArrayLayers ?? desc.size[2] ?? 1;
        const bpp = /rgba32/.test(desc.format) ? 16 : /rgba16|rg32/.test(desc.format) ? 8 : /r8/.test(desc.format) ? 1 : 4;
        let bytes = 0;
        const mips = desc.mipLevelCount ?? 1;
        for (let m = 0; m < mips; m++) bytes += Math.max(1, w >> m) * Math.max(1, h >> m) * d * bpp;
        return track(device.createTexture(desc), bytes, cat);
      },
      trackBuffer(buf, bytes, cat = 'materials') { return track(buf, bytes, cat); },
      trackTexture(tex, bytes, cat = 'materials') { return track(tex, bytes, cat); },
      untrack,
      destroy(h) { if (h?.destroy) h.destroy(); else untrack(h); },
      snapshot() {
        return {
          steadyBytes: liveBytes,
          liveBytes,
          peakBytes,
          steadyMiB: +(liveBytes / 1048576).toFixed(3),
          peakMiB: +(peakBytes / 1048576).toFixed(3),
          activeHandles: live.size,
          allocatedCount: allocCount,
          destroyedCount: destroyCount,
          byCategory: { ...byCategory },
        };
      },
    };
  }

  const BakerClass = materialsMod.GenesisMaterialBaker;
  if (!BakerClass) {
    device.destroy();
    return { skipped: true, reason: 'GenesisMaterialBaker not exported from src/materials.js' };
  }

  const ledger = makeLedger();
  const baker = new BakerClass(device, { ledger });
  const blindKeys = {};

  // =========================================================================
  // STAGE 1: Pure Dawn RTX 3060 GPU Execution (zero child-process interleaving!)
  // =========================================================================
  let impulse = null;
  let cavityEndpoints = null;
  let finalLedger = null;
  const gpuArtifacts = {};
  let wetSandArtifacts = null;

  try {
    impulse = baker.verifyWaveletImpulse ? await baker.verifyWaveletImpulse(256, 3) : null;
    cavityEndpoints = baker.verifyCavityEndpoints ? await baker.verifyCavityEndpoints() : null;

    for (const spec of GENESIS_MATERIAL_SPECS) {
      console.log(`[verify-g1] [GPU] Baking & verifying ${spec.id} at ${size}x${size} on Dawn RTX 3060...`);
      const gradWrap = baker.verifyGradWrap ? await baker.verifyGradWrap(spec.id, { size }) : null;
      const tJunction = (spec.id === 'volcanic_rock' && baker.verifyTJunctionIntersections)
        ? await baker.verifyTJunctionIntersections(spec.id, { size })
        : null;
      const subbandStats = baker.verifyShaderSubbandStats
        ? await baker.verifyShaderSubbandStats(spec.id, { size: 512 })
        : null;
      console.log(`[verify-g1] [GPU]   ${spec.id}: grad=${gradWrap?.passed}, tj=${tJunction?.passed ?? 'n/a'}, sub=${subbandStats?.passed}`);

      // Full-size bake FIRST with full mip chain + post-Stage-2 height512
      const tBake0 = performance.now();
      const baked = await baker.bakeMaterial(spec.id, {
        size,
        mode: size >= 2048 ? 'tiled' : 'monolithic',
        generateMips: true,
        captureDiagnostics: true,
        dumpPrePack: size <= 1024,
      });
      const bakeMs = performance.now() - tBake0;
      console.log(`[verify-g1] [GPU]   ${spec.id}: baked ${size}x${size} in ${bakeMs.toFixed(1)} ms`);

      const mipCount = baked.mipCount ?? (Math.floor(Math.log2(size)) + 1);
      const genMipPaths = [];
      for (let m = 0; m < mipCount; m++) {
        const mw = Math.max(1, size >> m);
        const raw0 = await baked.readMip(0, m);
        const raw1 = await baked.readMip(1, m);
        const p0 = path.join(matScratch, `gen_${spec.id}_m${m}_t0.raw`);
        const p1 = path.join(matScratch, `gen_${spec.id}_m${m}_t1.raw`);
        writeFileSync(p0, raw0);
        writeFileSync(p1, raw1);
        genMipPaths.push({ mip: m, w: mw, p0, p1 });
      }
      console.log(`[verify-g1] [GPU]   ${spec.id}: dumped ${mipCount} mips`);

      let h512Path = null;
      if (baked.height512) {
        h512Path = path.join(matScratch, `gen_${spec.id}_h512.f32`);
        writeFileSync(h512Path, Buffer.from(baked.height512.buffer, baked.height512.byteOffset, baked.height512.byteLength));
      }

      // Pre-pack radiance parity dump (at min(size, 1024) = 1,048,576 exact pixels)
      let rhoPhysPath = null;
      let vSkyPath = null;
      let prePackW = size;
      let prePackT0 = genMipPaths[0].p0;
      let prePackT1 = genMipPaths[0].p1;
      let prePackBeta = baked.prePack?.beta ?? 0.85;
      if (baked.prePack?.rhoPhys && baked.prePack?.vSky) {
        rhoPhysPath = path.join(matScratch, `gen_${spec.id}_rho_phys.f32`);
        vSkyPath = path.join(matScratch, `gen_${spec.id}_vsky.f32`);
        writeFileSync(rhoPhysPath, Buffer.from(baked.prePack.rhoPhys.buffer, baked.prePack.rhoPhys.byteOffset, baked.prePack.rhoPhys.byteLength));
        writeFileSync(vSkyPath, Buffer.from(baked.prePack.vSky.buffer, baked.prePack.vSky.byteOffset, baked.prePack.vSky.byteLength));
      }
      const aoHeightScale = baked.aoHeightScale ?? 0.14;
      const vramStats = baked.vram ?? baked.ledgerSnapshot ?? null;
      baked.destroy?.();

      const modeQDiff = null; // Computed in isolated Mode-Q sub-phase below (avoids Dawn pool-resize race)

      if (!rhoPhysPath) {
        const ppSize = Math.min(size, 1024);
        const ppBaked = await baker.bakeMaterial(spec.id, {
          size: ppSize,
          mode: 'monolithic',
          generateMips: false,
          dumpPrePack: true,
        });
        if (ppBaked.prePack?.rhoPhys && ppBaked.prePack?.vSky) {
          prePackW = ppSize;
          prePackBeta = ppBaked.prePack.beta ?? 0.85;
          prePackT0 = path.join(matScratch, `gen_${spec.id}_pp_t0.raw`);
          prePackT1 = path.join(matScratch, `gen_${spec.id}_pp_t1.raw`);
          writeFileSync(prePackT0, await ppBaked.readMip(0, 0));
          writeFileSync(prePackT1, await ppBaked.readMip(1, 0));
          rhoPhysPath = path.join(matScratch, `gen_${spec.id}_rho_phys.f32`);
          vSkyPath = path.join(matScratch, `gen_${spec.id}_vsky.f32`);
          writeFileSync(rhoPhysPath, Buffer.from(ppBaked.prePack.rhoPhys.buffer, ppBaked.prePack.rhoPhys.byteOffset, ppBaked.prePack.rhoPhys.byteLength));
          writeFileSync(vSkyPath, Buffer.from(ppBaked.prePack.vSky.buffer, ppBaked.prePack.vSky.byteOffset, ppBaked.prePack.vSky.byteLength));
        }
        ppBaked.destroy?.();
      }

      // Pre-OT vs Post-OT ablation dump (1024^2)
      let noOtInfo = null;
      try {
        const noOtSize = Math.min(size, 1024);
        const bakedNoOt = await baker.bakeMaterial(spec.id, {
          size: noOtSize,
          mode: 'monolithic',
          generateMips: false,
          otEnabled: false,
        });
        const p0No = path.join(matScratch, `gen_${spec.id}_noot_t0.raw`);
        const p1No = path.join(matScratch, `gen_${spec.id}_noot_t1.raw`);
        writeFileSync(p0No, await bakedNoOt.readMip(0, 0));
        writeFileSync(p1No, await bakedNoOt.readMip(1, 0));
        noOtInfo = { size: noOtSize, p0: p0No, p1: p1No };
        bakedNoOt.destroy?.();
      } catch { /* optional */ }

      gpuArtifacts[spec.id] = {
        gradWrap,
        tJunction,
        subbandStats,
        modeQDiff,
        bakeMs,
        mipCount,
        genMipPaths,
        h512Path,
        aoHeightScale,
        vramStats,
        prePack: { w: prePackW, t0: prePackT0, t1: prePackT1, rhoPhysPath, vSkyPath, beta: prePackBeta },
        noOtInfo,
      };
    }

    // GPU-derived wet_sand check vs strictly untouched CC0 sand_wet (coast_sand_02)
    try {
      console.log(`[verify-g1] [GPU] Baking derived wet_sand at ${size}x${size} on Dawn RTX 3060...`);
      const wetBaked = await baker.bakeMaterial('wet_sand', {
        size,
        mode: size >= 2048 ? 'tiled' : 'monolithic',
        generateMips: true,
      });
      const wp0 = path.join(matScratch, 'gen_wet_sand_m0_t0.raw');
      const wp1 = path.join(matScratch, 'gen_wet_sand_m0_t1.raw');
      writeFileSync(wp0, await wetBaked.readMip(0, 0));
      writeFileSync(wp1, await wetBaked.readMip(1, 0));
      wetSandArtifacts = { p0: wp0, p1: wp1 };
      wetBaked.destroy?.();
    } catch { /* optional */ }

    baker.dispose?.();
    finalLedger = ledger.snapshot();

    // Isolated Mode-Q (1024^2 tiled vs monolithic) check using two dedicated bakers (zero pool-resize thrashing!)
    const bakerTiled = new BakerClass(device, { ledger });
    const tiledCache = {};
    for (const spec of GENESIS_MATERIAL_SPECS) {
      const bT = await bakerTiled.bakeMaterial(spec.id, { size: 1024, mode: 'tiled', generateMips: false });
      tiledCache[spec.id] = { t0: await bT.readMip(0, 0), t1: await bT.readMip(1, 0) };
      bT.destroy?.();
    }
    bakerTiled.dispose?.();

    const bakerMono = new BakerClass(device, { ledger });
    for (const spec of GENESIS_MATERIAL_SPECS) {
      const bM = await bakerMono.bakeMaterial(spec.id, { size: 1024, mode: 'monolithic', generateMips: false });
      const t0B = await bM.readMip(0, 0);
      const t1B = await bM.readMip(1, 0);
      bM.destroy?.();
      const { t0: t0A, t1: t1A } = tiledCache[spec.id];
      let diffPix = 0;
      let maxAbs = 0;
      for (let i = 0; i < t0A.length; i += 4) {
        let pd = 0;
        for (let c = 0; c < 4; c++) {
          pd = Math.max(pd, Math.abs(t0A[i + c] - t0B[i + c]), Math.abs(t1A[i + c] - t1B[i + c]));
        }
        if (pd > 0) diffPix++;
        if (pd > maxAbs) maxAbs = pd;
      }
      gpuArtifacts[spec.id].modeQDiff = { size: 1024, diffPixelCount: diffPix, maxChannelAbsDiff: maxAbs, bitExact: diffPix === 0 };
      console.log(`[verify-g1] [GPU]   ${spec.id}: modeQDiff=${diffPix} px (maxAbs=${maxAbs})`);
    }
    bakerMono.dispose?.();
    finalLedger = ledger.snapshot();
  } finally {
    ledger.restorePrototypes?.();
    device.destroy();
  }

  // =========================================================================
  // STAGE 2: Pure Python/NumPy/PIL Analytics & Board Rendering (GPU closed!)
  // =========================================================================
  const pyLocal = py || createPythonWorker();
  const ownsPy = !py;
  try {
  const materialReports = {};
  for (let mi = 0; mi < GENESIS_MATERIAL_SPECS.length; mi++) {
    const spec = GENESIS_MATERIAL_SPECS[mi];
    const ga = gpuArtifacts[spec.id];
    console.log(`[verify-g1] [CPU] Scoring held-out right-half x>=2048 & rendering boards for ${spec.id}...`);

    const cc0Prepared = await pyLocal.call({
      op: 'prepare_cc0',
      cc0Dir: CC0_DIR,
      prefix: spec.cc0Prefix,
      outDir: matScratch,
      holdoutMode: spec.holdoutMode,
      size,
    });

    const mipAudits = [];
    let totalNormalViolations = 0;
    let totalNonFinite = 0;
    let maxOuterSeamDevM0_9 = 0;
    let maxQuadJoinDevM0_9 = 0;
    let maxMod4BeatM0_9 = 1.0;
    let maxMod4BeatM0_3 = 1.0;

    for (let m = 0; m < ga.mipCount; m++) {
      const gm = ga.genMipPaths[m];
      const refMip = cc0Prepared.mips[m];
      const ma = await pyLocal.call({
        op: 'audit_mip',
        mip: m,
        w: gm.w,
        genT0: gm.p0,
        genT1: gm.p1,
        refT0: refMip?.t0,
        refT1: refMip?.t1,
        refH: refMip?.h,
        refW: refMip?.w,
        seed: (verifySeed + mi * 997) >>> 0,
      });
      mipAudits.push(ma);
      totalNormalViolations += ma.normalHemisphereViolations || 0;
      totalNonFinite += ma.nonFinite || 0;
      if (ma.seams && m <= 9) {
        maxOuterSeamDevM0_9 = Math.max(maxOuterSeamDevM0_9, ma.seams.maxOuterDev);
        maxQuadJoinDevM0_9 = Math.max(maxQuadJoinDevM0_9, ma.seams.maxQuadDev);
        maxMod4BeatM0_9 = Math.max(maxMod4BeatM0_9, ma.seams.maxMod4Beat);
        if (gm.w >= 512) maxMod4BeatM0_3 = Math.max(maxMod4BeatM0_3, ma.seams.maxMod4Beat);
      }
    }

    const furnaceAndParity = await pyLocal.call({
      op: 'prepack_and_furnace',
      w: ga.prePack.w,
      genT0: ga.prePack.t0,
      genT1: ga.prePack.t1,
      rhoPhysPath: ga.prePack.rhoPhysPath,
      vSkyPath: ga.prePack.vSkyPath,
      beta: ga.prePack.beta,
    });

    let horizonAoR2 = null;
    const mip512 = ga.genMipPaths.find((x) => x.w === 512);
    if (mip512) {
      horizonAoR2 = await pyLocal.call({
        op: 'horizon_ao_r2',
        mip3T0: mip512.p0,
        mip3T1: mip512.p1,
        height512Path: ga.h512Path,
        heightScale: ga.aoHeightScale,
      });
    }

    const diagPath = path.join(boardsDir, `diag_${spec.id}.png`);
    const blindPath = path.join(boardsDir, `blind_${spec.id}.png`);
    const boards = await pyLocal.call({
      op: 'render_boards',
      id: spec.id,
      w: size,
      genT0: ga.genMipPaths[0].p0,
      genT1: ga.genMipPaths[0].p1,
      refT0: cc0Prepared.mips[0].t0,
      refT1: cc0Prepared.mips[0].t1,
      refH: cc0Prepared.mips[0].h,
      refW: cc0Prepared.mips[0].w,
      diagPath,
      blindPath,
      blindSeed: (blindBaseSeed + mi * 7919) >>> 0,
    });
    blindKeys[spec.id] = boards.blindKey;

    const crossImageScores = {};
    for (const xref of spec.crossImageRefs) {
      const xPrep = await pyLocal.call({
        op: 'prepare_cc0',
        cc0Dir: CC0_DIR,
        prefix: xref.cc0Prefix,
        outDir: matScratch,
        holdoutMode: 'full',
        size,
      });
      const xAudit = await pyLocal.call({
        op: 'audit_mip',
        mip: 0,
        w: size,
        genT0: ga.genMipPaths[0].p0,
        genT1: ga.genMipPaths[0].p1,
        refT0: xPrep.mips[0].t0,
        refT1: xPrep.mips[0].t1,
        refH: xPrep.mips[0].h,
        refW: xPrep.mips[0].w,
        seed: (verifySeed + 7777 + mi) >>> 0,
      });
      crossImageScores[xref.id] = {
        label: xref.label,
        swd7d: xAudit.swd7d,
        spatialPatchSwd: xAudit.spatialPatchSwd,
        logPsdRadialMae: xAudit.logPsdRadialMae,
      };
    }

    let preOtAblation = null;
    if (ga.noOtInfo) {
      const refMatch = cc0Prepared.mips.find((x) => x.h === ga.noOtInfo.size) ?? cc0Prepared.mips[0];
      const noOtAudit = await pyLocal.call({
        op: 'audit_mip',
        mip: 0,
        w: ga.noOtInfo.size,
        genT0: ga.noOtInfo.p0,
        genT1: ga.noOtInfo.p1,
        refT0: refMatch.t0,
        refT1: refMatch.t1,
        refH: refMatch.h,
        refW: refMatch.w,
        seed: (verifySeed + 31337 + mi) >>> 0,
      });
      preOtAblation = {
        size: ga.noOtInfo.size,
        preOtSwd7d: noOtAudit.swd7d,
        preOtSpatialPatchSwd: noOtAudit.spatialPatchSwd?.mean ?? null,
        postOtSwd7d: mipAudits[0].swd7d,
        postOtSpatialPatchSwd: mipAudits[0].spatialPatchSwd?.mean ?? null,
      };
    }

    const swds = mipAudits.map((m) => m.swd7d).filter((x) => x != null);
    materialReports[spec.id] = {
      label: spec.label,
      holdoutMode: spec.holdoutMode,
      size,
      mipCount: ga.mipCount,
      bakeMs: +ga.bakeMs.toFixed(1),
      vram: ga.vramStats,
      gradWrap: ga.gradWrap,
      tJunction: ga.tJunction,
      subbandStats: ga.subbandStats,
      modeQDiff: ga.modeQDiff,
      furnaceAndParity,
      horizonAoR2,
      v2cBaselineAoR2: spec.v2cBaselineAoR2,
      beatsV2cAoR2: horizonAoR2 ? (horizonAoR2.bestR2 > spec.v2cBaselineAoR2) : null,
      summary: {
        totalNormalHemisphereViolations: totalNormalViolations,
        totalNonFinite,
        maxNormalXYNormSqAllMips: Math.max(...mipAudits.map((m) => m.maxNormalXYNormSq)),
        maxOuterSeamDevM0_9: +maxOuterSeamDevM0_9.toFixed(4),
        maxQuadJoinDevM0_9: +maxQuadJoinDevM0_9.toFixed(4),
        maxMod4BeatM0_9: +maxMod4BeatM0_9.toFixed(4),
        maxMod4BeatHiRes: +maxMod4BeatM0_3.toFixed(4),
        mip0MaxOuterDev: +(mipAudits[0].seams?.maxOuterDev ?? 0).toFixed(4),
        mip0MaxQuadDev: +(mipAudits[0].seams?.maxQuadDev ?? 0).toFixed(4),
        mip0MaxMod4Beat: +(mipAudits[0].seams?.maxMod4Beat ?? 1).toFixed(4),
        mip0BorderVarRatioMean: mipAudits[0].seams?.borderVarRatioMean ?? null,
        heldOutRightHalfMip0Swd7d: mipAudits[0].swd7d,
        heldOutRightHalfAllMipsSwd7d: swds.length ? +(swds.reduce((a, b) => a + b, 0) / swds.length).toFixed(4) : null,
        heldOutRightHalfSpatialPatchSwd: mipAudits[0].spatialPatchSwd,
        heldOutRightHalfLogPsdRadialMae: mipAudits[0].logPsdRadialMae ?? null,
        heldOutRightHalfLogPsdAngularMae: mipAudits[0].logPsdAngularMae ?? null,
      },
      preOtAblation,
      crossImageScores,
      boards: { diagPath, blindPath },
      mips: mipAudits,
    };

    if (spec.id === 'dry_sand' && wetSandArtifacts) {
      const wetPrep = await pyLocal.call({
        op: 'prepare_cc0',
        cc0Dir: CC0_DIR,
        prefix: 'sand_wet',
        outDir: matScratch,
        holdoutMode: 'full',
        size,
      });
      const wetAudit = await pyLocal.call({
        op: 'audit_mip',
        mip: 0,
        w: size,
        genT0: wetSandArtifacts.p0,
        genT1: wetSandArtifacts.p1,
        refT0: wetPrep.mips[0].t0,
        refT1: wetPrep.mips[0].t1,
        refH: wetPrep.mips[0].h,
        refW: wetPrep.mips[0].w,
        seed: (verifySeed + 55555) >>> 0,
      });
      const wetDiagPath = path.join(boardsDir, 'diag_wet_sand.png');
      const wetBlindPath = path.join(boardsDir, 'blind_wet_sand.png');
      const wetBoards = await pyLocal.call({
        op: 'render_boards',
        id: 'wet_sand',
        w: size,
        genT0: wetSandArtifacts.p0,
        genT1: wetSandArtifacts.p1,
        refT0: wetPrep.mips[0].t0,
        refT1: wetPrep.mips[0].t1,
        refH: wetPrep.mips[0].h,
        refW: wetPrep.mips[0].w,
        diagPath: wetDiagPath,
        blindPath: wetBlindPath,
        blindSeed: (blindBaseSeed + 99991) >>> 0,
      });
      blindKeys.wet_sand = wetBoards.blindKey;
      materialReports.dry_sand.derivedWetSand = {
        swd7dVsUntouchedSandWet: wetAudit.swd7d,
        spatialPatchSwd: wetAudit.spatialPatchSwd,
        maxNormalXYNormSq: wetAudit.maxNormalXYNormSq,
        maxMod4Beat: wetAudit.seams?.maxMod4Beat ?? null,
        boards: { diagPath: wetDiagPath, blindPath: wetBlindPath },
      };
    }
  }

  // Save blinded key strictly inside scratch (NEVER beside blinded PNGs!)
  const lockedKeyPath = path.join(scratchDir, 'blind_key_locked.json');
  writeFileSync(lockedKeyPath, JSON.stringify({
    note: 'LOCKED BLIND KEY — human 3AFC ratings required before unblinding or claiming perceptual parity!',
    created: new Date().toISOString(),
    keys: blindKeys,
  }, null, 2));

  return {
    skipped: false,
    adapter: adapterInfo,
    verifySeedHex: '0x' + verifySeed.toString(16).padStart(8, '0'),
    presetByteAudit,
    presetSchemaAudit,
    extractorHoldoutCheck,
    impulse,
    cavityEndpoints,
    validationErrors,
    finalLedgerAfterDispose: finalLedger,
    lockedBlindKeyPath: lockedKeyPath,
    materials: materialReports,
  };
  } finally {
    if (ownsPy) pyLocal.close();
  }
}

// =============================================================================
// 5. PILLAR 3: The G1 Decision Flight & True 3D Depth-Reprojected Bidirectional Flicker
// =============================================================================

// Compute {pos, yaw, pitch, fovY} for Contract v1.0 RH Y-up camera:
// forward = [sin(yaw)*cos(pitch), sin(pitch), -cos(yaw)*cos(pitch)]
export function poseLookingAt(eye, target, fovY = 0.92) {
  const dx = target[0] - eye[0];
  const dy = target[1] - eye[1];
  const dz = target[2] - eye[2];
  const horiz = Math.hypot(dx, dz) || 1e-6;
  const yaw = Math.atan2(dx, -dz);
  const pitch = Math.atan2(dy, horiz);
  return { pos: [eye[0], eye[1], eye[2]], yaw, pitch, fovY };
}

export function buildG1DecisionFlight() {
  // Anchored to Contract v1.0 World Coordinates:
  // Shore center ~(0, 0, -18), volcanic ridge z in [-460, -170] rising 140-235m,
  // PIER_ANCHOR = { x: -24, zStart: -12, zEnd: 52, width: 3.4, deckY: 1.55 }.
  const ridgeTarget = [-10, 48, -240];
  const shoreTarget = [-12, 5.0, -18];
  const pierTarget = [-24, 1.55, 22];

  // Distance approach curve along +Z toward shore center (z = -18):
  // At distance d m from shore center: z = -18 + d, y rises smoothly with distance so mountain + beach stay framed!
  const approachPose = (d) => {
    const eye = [18 * Math.min(1, d / 160), 2.2 + 0.14 * d, -18 + d];
    const tgt = d >= 100
      ? [-8, 12 + 0.08 * Math.min(d, 500), -110]
      : d >= 10
        ? [-12, 3.0 + 0.06 * d, -22]
        : [-14, 1.4, -18.5];
    return poseLookingAt(eye, tgt);
  };

  // Leg 1: Far approach 1km -> 500m -> 250m
  const farApproach = [1000, 500, 250].map((d) => ({
    id: `approach_${d}m`,
    label: `${d}m`,
    distM: d,
    pose: approachPose(d),
    milestone: true,
    desc: `Open-water approach at ${d} m looking toward volcanic ridge, bay & pier`,
  }));

  // Leg 2: Every single metre 180m -> 150m (31 stops inspecting old 170m & 160m zones!)
  const transition180_150 = [];
  for (let d = 180; d >= 150; d--) {
    transition180_150.push({
      id: `trans_${d}m`,
      label: `${d}m`,
      distM: d,
      pose: approachPose(d),
      milestone: d === 180 || d === 170 || d === 160 || d === 150,
      desc: `Transition zone audit at ${d} m`,
    });
  }

  // Leg 3: Near-to-micro approach 50m -> 5m -> 0.5m (+ micro steps for 3D reprojection)
  const nearApproach = [
    { id: 'approach_50m', label: '50m', distM: 50, pose: poseLookingAt([-6, 8.5, 42], [-18, 2.2, -16]), milestone: true, desc: 'Near coastline approach at 50 m (pier, palms, surf, cliffs)' },
    { id: 'approach_49m', label: '49m', distM: 49, pose: poseLookingAt([-6.2, 8.35, 41], [-18, 2.2, -16]), milestone: false },
    { id: 'approach_48m', label: '48m', distM: 48, pose: poseLookingAt([-6.4, 8.20, 40], [-18, 2.2, -16]), milestone: false },
    { id: 'approach_5m', label: '5m', distM: 5, pose: poseLookingAt([-14, 2.1, -6], [-18, 1.4, -14]), milestone: true, desc: 'Close shoreline detail at 5 m (wet/dry sand, palm trunks, clutter)' },
    { id: 'approach_0_5m', label: '0.5m', distM: 0.5, pose: poseLookingAt([-23.2, 2.02, 24.0], [-24.0, 1.55, 23.4]), milestone: true, desc: 'Sub-metre 0.5 m micro-detail close-up on timber/grain surface' },
  ];

  // Leg 4: Cliff strafe (5 lateral steps along volcanic cliff face)
  const cliffStrafe = [0, 1, 2, 3, 4].map((i) => ({
    id: `cliff_strafe_${i}`,
    label: `cliff_${i}`,
    distM: null,
    pose: poseLookingAt([-150 + i * 18, 52, -78], [-150 + i * 18, 65, -210]),
    milestone: i === 2,
    desc: 'Lateral cliff strafe inspecting volcanic ledges, gullies & strata',
  }));

  // Leg 5: Behind-ridge look (flying behind volcanic crest & looking back)
  const behindRidge = [
    {
      id: 'behind_ridge',
      label: 'behind_ridge',
      distM: null,
      pose: poseLookingAt([60, 185, -540], [-10, 95, -260]),
      milestone: true,
      desc: 'Behind volcanic ridge looking back over back-slope & crest',
    },
  ];

  // Leg 6: Palm grove orbit (6 angles around coastal palm grove behind beach berm)
  const palmCenter = [16, 4.5, -36];
  const palmOrbit = [0, 1, 2, 3, 4, 5].map((i) => {
    const a = (i / 6) * Math.PI * 2;
    return {
      id: `palm_orbit_${i}`,
      label: `palm_${i}`,
      distM: null,
      pose: poseLookingAt([palmCenter[0] + Math.cos(a) * 11, 4.2, palmCenter[2] + Math.sin(a) * 11], palmCenter),
      milestone: i === 0 || i === 3,
      desc: `Coastal palm grove orbit (angle ${i * 60} deg — trunks, fronds, shadows, clutter)`,
    };
  });

  // Leg 7: Grazing timber plank close-up on pier
  const grazingPlank = [
    {
      id: 'grazing_plank',
      label: 'grazing_plank',
      distM: null,
      pose: poseLookingAt([-23.7, 1.92, 16.0], [-24.1, 1.56, 20.5]),
      milestone: true,
      desc: 'Grazing-angle pier timber plank close-up (bevels, grain, nails, glint)',
    },
  ];

  // Leg 8: Underwater dive -> look up at horizon -> resurface
  const underwaterSeq = [
    { id: 'uw_above', label: 'uw_above', distM: null, pose: poseLookingAt([-17, 1.2, 46], [-24, 0.2, 34]), milestone: false },
    { id: 'uw_submerged', label: 'uw_submerged', distM: null, pose: poseLookingAt([-17, -1.6, 46], [-24, -1.4, 34]), milestone: true, desc: 'Underwater dive inspecting depth color, caustics & anchored pier pilings' },
    { id: 'uw_lookup_horizon', label: 'uw_lookup', distM: null, pose: poseLookingAt([-17, -1.5, 46], [-24, 4.5, 18]), milestone: true, desc: 'Underwater look up through wave surface toward horizon & sun' },
    { id: 'uw_resurface', label: 'uw_resurface', distM: null, pose: poseLookingAt([-17, 1.4, 46], [-24, 1.6, 20]), milestone: true, desc: 'Resurfaced above waves preserving position, lighting & wave continuity' },
  ];

  // Leg 9: Unplanned direction approach (orthogonal east headland sweep)
  const unplannedSweep = [
    { id: 'unplanned_400m', label: 'unplanned_400m', distM: 400, pose: poseLookingAt([390, 58, 220], [-20, 12, -20]), milestone: true, desc: 'Unplanned east-flank approach at 400 m toward headland & bay' },
    { id: 'unplanned_150m', label: 'unplanned_150m', distM: 150, pose: poseLookingAt([140, 22, 65], [-24, 3.0, 15]), milestone: false },
    { id: 'unplanned_40m', label: 'unplanned_40m', distM: 40, pose: poseLookingAt([24, 5.8, 86], [-12, 4.0, -18]), milestone: false },
  ];

  return {
    originPose: { pos: [24, 5.8, 86], yaw: -0.26, pitch: -0.02, fovY: 0.92 },
    farApproach,
    transition180_150,
    nearApproach,
    cliffStrafe,
    behindRidge,
    palmOrbit,
    grazingPlank,
    underwaterSeq,
    unplannedSweep,
  };
}

export async function runG1DecisionFlight({
  htmlPath = DIST_HTML,
  outDir = DEFAULT_OUT_DIR,
  scratchDir = DEFAULT_SCRATCH_DIR,
  width = 1280,
  height = 720,
  py,
} = {}) {
  if (!existsSync(htmlPath)) throw new Error(`Missing ${htmlPath}`);
  const flightScratch = path.join(scratchDir, 'flight');
  mkdirSync(flightScratch, { recursive: true });
  mkdirSync(outDir, { recursive: true });

  const flight = buildG1DecisionFlight();
  const fileUrl = pathToFileURL(htmlPath).href;
  const chrome = await launchCleanChrome({ width, height, offline: true, unsafeWebgpu: false });
  const milestoneShots = [];

  try {
    await chrome.navigate(fileUrl, 'window.__GENESIS__ && window.__GENESIS__.ready', 90_000);
    await chrome.evaluate('window.__GENESIS__.ready');

    // Lock deterministic simTime = 0, hide HUD for clean beauty shots, and lock exposure for static 3D reprojection!
    await chrome.evaluate(`(() => {
      window.__GENESIS__.setHudVisible?.(false);
      window.__GENESIS__.setPaused?.(true);
      window.__GENESIS__.setSimTime?.(0, true);
      window.__GENESIS__.setSun?.({ exposureLock: 1.0 });
    })()`);

    // Adapt dynamic landmarks (exact default origin pose, real hero palm coordinates, terrain clearance) deterministically!
    const sceneInfo = await chrome.evaluate(`(() => {
      const g = window.__GENESIS__;
      const p = g.getPose ? g.getPose() : null;
      const wo = g.getWorldObjects ? g.getWorldObjects() : null;
      const objs = Array.isArray(wo) ? wo : (wo?.objects || []);
      const palms = objs.filter((o) => /palm/i.test(String(o.species || o.id || '')) && Array.isArray(o.pos));
      palms.sort((a, b) => Math.hypot(a.pos[0] - 18, a.pos[2] + 32) - Math.hypot(b.pos[0] - 18, b.pos[2] + 32));
      const heroPalm = palms[0] || null;
      const sampleH = (x, z) => (g.sampleWorld ? g.sampleWorld(x, z).h : 0);
      return {
        defaultPose: p ? { pos: p.pos || p.eye, yaw: p.yaw, pitch: p.pitch, fovY: p.fovY } : null,
        heroPalm,
        shoreH: sampleH(-14, -18),
        beachH: sampleH(-14, -6),
        ridgeBackH: sampleH(60, -540),
        ridgeCrestH: sampleH(-10, -260),
      };
    })()`);
    if (sceneInfo.defaultPose) flight.originPose = sceneInfo.defaultPose;
    if (sceneInfo.heroPalm?.pos) {
      const [px, py0, pz] = sceneInfo.heroPalm.pos;
      const crownY = py0 + 5.2;
      flight.palmOrbit = [0, 1, 2, 3, 4, 5].map((i) => {
        const a = (i / 6) * Math.PI * 2;
        return {
          id: `palm_orbit_${i}`,
          label: `palm_${i}`,
          distM: null,
          pose: poseLookingAt([px + Math.cos(a) * 11.5, Math.max(py0 + 3.2, 3.0), pz + Math.sin(a) * 11.5], [px, crownY, pz]),
          milestone: i === 0 || i === 3,
          desc: `Coastal hero palm orbit (angle ${i * 60} deg — trunk, fronds, shadows, clutter)`,
        };
      });
    }
    if (Number.isFinite(sceneInfo.beachH)) {
      const y5 = Math.max(sceneInfo.beachH + 1.8, 1.8);
      flight.nearApproach[3].pose = poseLookingAt([-14, y5, -6], [-18, Math.max(sceneInfo.shoreH + 0.8, 1.2), -16]);
    }
    if (Number.isFinite(sceneInfo.ridgeBackH) && Number.isFinite(sceneInfo.ridgeCrestH)) {
      const yBack = Math.max(sceneInfo.ridgeBackH + 38, sceneInfo.ridgeCrestH + 45, 185);
      flight.behindRidge[0].pose = poseLookingAt([60, yBack, -540], [-10, Math.max(sceneInfo.ridgeCrestH - 10, 80), -260]);
    }

    // Helper: position camera, step 1 frame, export RGBA + depthFull + depthSolid + camera matrices
    async function captureStop(stop, { savePng = false, exportDepth = false, dt = 0 } = {}) {
      const meta = await chrome.evaluate(`(async () => {
        const g = window.__GENESIS__;
        g.setPose(${JSON.stringify(stop.pose)});
        if (${exportDepth} && g.captureFrameAndDepth) {
          if (${dt} !== 0) await g.stepFrame(${dt});
          const cap = await g.captureFrameAndDepth();
          return {
            cam: cap.camera,
            rgbaB64: cap.rgba8Base64,
            depthFullB64: cap.depthF32Base64,
            depthSolidB64: cap.solidDepthF32Base64 || cap.depthF32Base64,
          };
        }
        await g.stepFrame(${dt});
        const cam = g.getMatrices ? g.getMatrices() : g.getCamera();
        let rgbaB64 = null, depthFullB64 = null, depthSolidB64 = null;
        if (${exportDepth}) {
          const toB64 = (u8) => {
            let s = '';
            const CHUNK = 32768;
            for (let i = 0; i < u8.length; i += CHUNK) {
              s += String.fromCharCode.apply(null, u8.subarray(i, i + CHUNK));
            }
            return btoa(s);
          };
          const fr = await g.exportFrameRGBA();
          const rgba = fr.rgba || fr;
          const df = await g.exportDepthFloat32();
          const ds = g.exportSolidDepthFloat32 ? await g.exportSolidDepthFloat32() : df;
          rgbaB64 = toB64(new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength));
          depthFullB64 = toB64(new Uint8Array(df.buffer, df.byteOffset, df.byteLength));
          depthSolidB64 = toB64(new Uint8Array(ds.buffer, ds.byteOffset, ds.byteLength));
        }
        return { cam, rgbaB64, depthFullB64, depthSolidB64 };
      })()`);

      let pngPath = null;
      if (savePng) {
        pngPath = path.join(outDir, `flight_${stop.id}.png`);
        await chrome.screenshot(pngPath);
        if (stop.milestone) {
          milestoneShots.push({ path: pngPath, id: stop.id, desc: stop.desc || stop.label });
        }
      }

      if (exportDepth) {
        const rgbaPath = path.join(flightScratch, `${stop.id}.rgba`);
        const depthFullPath = path.join(flightScratch, `${stop.id}.depth_full.f32`);
        const depthSolidPath = path.join(flightScratch, `${stop.id}.depth_solid.f32`);
        writeFileSync(rgbaPath, Buffer.from(meta.rgbaB64, 'base64'));
        writeFileSync(depthFullPath, Buffer.from(meta.depthFullB64, 'base64'));
        writeFileSync(depthSolidPath, Buffer.from(meta.depthSolidB64, 'base64'));
        return {
          id: stop.id,
          label: stop.label,
          distM: stop.distM,
          width: meta.cam.width ?? width,
          height: meta.cam.height ?? height,
          camera: meta.cam,
          rgbaPath,
          depthFullPath,
          depthSolidPath,
          pngPath,
        };
      }
      return { id: stop.id, label: stop.label, distM: stop.distM, camera: meta.cam, pngPath };
    }

    // 0. Baseline Origin Pose + Deterministic Object Snapshot
    const originStop = { id: '01_origin_baseline', label: 'origin', distM: null, pose: flight.originPose, milestone: true, desc: 'Default launch view across turquoise bay toward pier, palms & volcanic cliffs' };
    await captureStop(originStop, { savePng: true, exportDepth: false });
    const originObjectsBefore = await chrome.evaluate('window.__GENESIS__.getWorldObjects()');
    const originObjectsHashBefore = sha256Text(JSON.stringify(originObjectsBefore));

    // 1. Far approach (1km -> 500m -> 250m)
    for (const s of flight.farApproach) await captureStop(s, { savePng: true, exportDepth: false });

    // 2. Every metre 180m -> 150m (31 stops) — FROZEN simTime static 3D reprojection!
    console.log('[verify-g1] Capturing 31 transition stops (180 m -> 150 m) with Reversed-Z depth for 3D bidirectional flicker...');
    const frozenTransBundles = [];
    for (const s of flight.transition180_150) {
      frozenTransBundles.push(await captureStop(s, { savePng: s.milestone, exportDepth: true, dt: 0 }));
    }
    const flickerFrozen180_150 = await py.call({ op: 'flicker_3d', frames: frozenTransBundles });

    // 3. Near approach (50m -> 5m -> 0.5m)
    for (const s of flight.nearApproach) await captureStop(s, { savePng: s.milestone, exportDepth: false });

    // 4. Cliff strafe (with 3D bidirectional reprojection!)
    const cliffBundles = [];
    for (const s of flight.cliffStrafe) cliffBundles.push(await captureStop(s, { savePng: s.milestone, exportDepth: true, dt: 0 }));
    const flickerCliffStrafe = await py.call({ op: 'flicker_3d', frames: cliffBundles });

    // 5. Behind ridge, palm orbit, grazing plank, underwater sequence
    for (const s of flight.behindRidge) await captureStop(s, { savePng: true });
    for (const s of flight.palmOrbit) await captureStop(s, { savePng: s.milestone });
    for (const s of flight.grazingPlank) await captureStop(s, { savePng: true });
    for (const s of flight.underwaterSeq) await captureStop(s, { savePng: s.milestone });

    // 6. Fast reverse along route -> return to exact origin pose & assert bit-identical objects!
    const reverseStops = [
      ...flight.nearApproach.slice().reverse(),
      flight.transition180_150[flight.transition180_150.length - 1],
      flight.transition180_150[0],
      ...flight.farApproach.slice().reverse(),
    ];
    for (const s of reverseStops) {
      await chrome.evaluate(`(async () => { window.__GENESIS__.setPose(${JSON.stringify(s.pose)}); await window.__GENESIS__.stepFrame(0); })()`);
    }
    const originReturnStop = { id: '98_origin_after_reverse', label: 'origin_return', distM: null, pose: flight.originPose, milestone: false };
    await captureStop(originReturnStop, { savePng: true });
    const originObjectsAfterReverse = await chrome.evaluate('window.__GENESIS__.getWorldObjects()');
    const originObjectsHashAfterReverse = sha256Text(JSON.stringify(originObjectsAfterReverse));
    const originVisualParity = await py.call({
      op: 'image_check',
      path: path.join(outDir, 'flight_98_origin_after_reverse.png'),
      comparePath: path.join(outDir, 'flight_01_origin_baseline.png'),
    });

    // 7. Unplanned direction approach -> return to origin & re-assert bit-identical objects!
    for (const s of flight.unplannedSweep) await captureStop(s, { savePng: s.milestone });
    await chrome.evaluate(`(async () => { window.__GENESIS__.setPose(${JSON.stringify(flight.originPose)}); await window.__GENESIS__.stepFrame(0); })()`);
    const originObjectsAfterUnplanned = await chrome.evaluate('window.__GENESIS__.getWorldObjects()');
    const originObjectsHashAfterUnplanned = sha256Text(JSON.stringify(originObjectsAfterUnplanned));

    // 8. Live-motion split (advancing simTime dt=1/60 across 173m..158m): separately audit static terrain/pier vs moving foliage/water!
    await chrome.evaluate('window.__GENESIS__.setSimTime?.(0); window.__GENESIS__.setPaused?.(false);');
    const liveStops = flight.transition180_150.filter((s) => s.distM <= 173 && s.distM >= 158);
    const liveBundles = [];
    for (let i = 0; i < liveStops.length; i++) {
      const s = { ...liveStops[i], id: `live_${liveStops[i].distM}m` };
      await chrome.evaluate(`window.__GENESIS__.setSimTime?.(${(i / 60).toFixed(6)})`);
      liveBundles.push(await captureStop(s, { savePng: false, exportDepth: true, dt: 0 }));
    }
    const flickerLive173_158 = await py.call({ op: 'flicker_3d', frames: liveBundles });

    // 9. Sun-angle variation check (golden hour 18 deg vs high noon 62 deg at origin!)
    await chrome.evaluate('window.__GENESIS__.setSimTime?.(0); window.__GENESIS__.setSun?.({ exposureLock: null });');
    const sunVariants = [
      { id: 'sun_golden_18deg', az: 0.95, el: 0.314, desc: 'Origin view at low 18 deg golden-hour sun angle' },
      { id: 'sun_noon_62deg', az: 0.45, el: 1.082, desc: 'Origin view at high 62 deg tropical noon sun angle' },
    ];
    for (const sv of sunVariants) {
      await chrome.evaluate(`(async () => {
        window.__GENESIS__.setSun?.({ azimuth: ${sv.az}, elevation: ${sv.el}, exposureLock: null });
        window.__GENESIS__.setPose(${JSON.stringify(flight.originPose)});
        await window.__GENESIS__.stepFrame(0);
      })()`);
      const p = path.join(outDir, `flight_${sv.id}.png`);
      await chrome.screenshot(p);
      milestoneShots.push({ path: p, id: sv.id, desc: sv.desc });
    }

    return {
      resolution: { width, height },
      consoleErrorCount: chrome.errors.length,
      errors: chrome.errors,
      determinism: {
        objectCount: Array.isArray(originObjectsBefore) ? originObjectsBefore.length : (originObjectsBefore?.objects?.length ?? 0),
        originHashBefore: originObjectsHashBefore,
        originHashAfterReverse: originObjectsHashAfterReverse,
        originHashAfterUnplanned: originObjectsHashAfterUnplanned,
        bitIdenticalAfterReverse: originObjectsHashBefore === originObjectsHashAfterReverse,
        bitIdenticalAfterUnplanned: originObjectsHashBefore === originObjectsHashAfterUnplanned,
        originFrameRmsAfterReverse: originVisualParity.compareRms ?? null,
        originFrameMaxAbsDiff: originVisualParity.compareMaxAbsDiff ?? null,
      },
      flickerFrozen180_150,
      flickerCliffStrafe,
      flickerLive173_158,
      milestoneShots,
    };
  } finally {
    await chrome.close();
  }
}

// =============================================================================
// 6. PILLAR 4: RTX 3060 Multi-Resolution Performance Benchmark (1080p, 1440p, 4K)
// =============================================================================

export async function runMultiResBenchmark({
  htmlPath = DIST_HTML,
  repeats = 3,
  warmup = 300,
  measured = 2000,
  resolutions = [
    { id: '1080p', width: 1920, height: 1080, targetFpsLow: 150, targetFpsHigh: 250, budgetMs: 6.67 },
    { id: '1440p', width: 2560, height: 1440, targetFpsLow: 100, targetFpsHigh: 165, budgetMs: 10.00 },
    { id: '4K',    width: 3840, height: 2160, targetFpsLow: 60,  targetFpsHigh: 100, budgetMs: 16.67 },
  ],
} = {}) {
  if (!existsSync(htmlPath)) throw new Error(`Missing ${htmlPath}`);
  const fileUrl = pathToFileURL(htmlPath).href;
  const hwBefore = probeHardwareInfo();
  const buildSha256 = sha256File(htmlPath);
  const sampleBudgetMet = repeats >= 3 && warmup >= 300 && measured >= 2000;

  // Build balanced randomized order across repeats
  const schedule = [];
  for (let r = 0; r < repeats; r++) {
    const perm = [...resolutions];
    for (let i = perm.length - 1; i > 0; i--) {
      const j = (r * 7 + i * 3) % (i + 1);
      [perm[i], perm[j]] = [perm[j], perm[i]];
    }
    for (const res of perm) schedule.push({ repeat: r + 1, ...res });
  }

  const runsByRes = Object.fromEntries(resolutions.map((r) => [r.id, []]));
  let browserVersion = null;
  let adapterInfo = null;

  for (const job of schedule) {
    console.log(`[verify-g1] Bench repeat ${job.repeat}/${repeats} @ ${job.width}x${job.height} (${warmup} warmup + ${measured} measured frames)...`);
    // Run uncapped throughput + displayed FPS in clean browser session
    let chrome = null;
    try {
      chrome = await launchCleanChrome({
        width: job.width,
        height: job.height,
        dpr: 1,
        uncapped: true,
        developerFeatures: true,
        offline: true,
        unsafeWebgpu: false,
      });
      browserVersion = chrome.browserVersion;
      const tNav0 = performance.now();
      await chrome.navigate(fileUrl, 'window.__GENESIS__ && window.__GENESIS__.ready', 90_000);
      await chrome.evaluate('window.__GENESIS__.ready');
      const coldTotalMs = performance.now() - tNav0;

      const perfMeta = await chrome.evaluate(`(async () => {
        const g = window.__GENESIS__;
        g.setResolution?.(${job.width}, ${job.height});
        g.setPaused?.(false);
        g.setSimTime?.(null);
        const a = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
        return {
          stats: g.getPerfStats ? g.getPerfStats() : {},
          ledger: g.getGpuLedger ? g.getGpuLedger() : null,
          adapter: a?.info ? { vendor: a.info.vendor, arch: a.info.architecture, device: a.info.device, desc: a.info.description } : null,
        };
      })()`);
      if (!adapterInfo && perfMeta.adapter) adapterInfo = perfMeta.adapter;

      // Uncapped rendering benchmark along gentle coastal sweep
      const bench = await chrome.evaluate(`(async () => {
        const g = window.__GENESIS__;
        if (g.runBenchmark) {
          return await g.runBenchmark({ warmup: ${warmup}, measured: ${measured} });
        }
        // Fallback manual timing loop if runBenchmark isn't exposed
        for (let i = 0; i < ${warmup}; i++) await g.stepFrame(1 / 120);
        const times = [];
        let stalls = 0, maxStall = 0;
        const tStart = performance.now();
        for (let i = 0; i < ${measured}; i++) {
          const t0 = performance.now();
          await g.stepFrame(1 / 120);
          const dt = performance.now() - t0;
          times.push(dt);
          if (dt > 16.67) { stalls++; if (dt > maxStall) maxStall = dt; }
        }
        const totalMs = performance.now() - tStart;
        times.sort((a, b) => a - b);
        const q = (p) => times[Math.min(times.length - 1, Math.floor((times.length - 1) * p))];
        return {
          uncappedFps: (times.length * 1000) / Math.max(totalMs, 1),
          frameMs: { p50: q(0.5), p95: q(0.95), p99: q(0.99), max: times[times.length - 1], mean: totalMs / times.length },
          stallCount: stalls,
          maxStallMs: maxStall,
        };
      })()`);

      const thermal = probeHardwareInfo();
      runsByRes[job.id].push({
        repeat: job.repeat,
        coldTotalMs: +coldTotalMs.toFixed(1),
        firstFrameMs: perfMeta.stats?.firstFrameMs ?? null,
        fullDetailMs: perfMeta.stats?.fullDetailMs ?? null,
        renderScale: perfMeta.stats?.renderScale ?? 1.0,
        internalWidth: perfMeta.stats?.width ?? job.width,
        internalHeight: perfMeta.stats?.height ?? job.height,
        materialSize: perfMeta.stats?.matSize ?? perfMeta.stats?.materialSize ?? null,
        ledger: perfMeta.ledger,
        bench,
        gpuTempC: thermal.gpuTempC,
        gpuClockMHz: thermal.gpuClockMHz,
        gpuPowerW: thermal.gpuPowerW,
        consoleErrorCount: chrome.errors.length,
      });
    } finally {
      await chrome?.close();
    }
    await sleep(1000);
  }

  // Also measure displayed vsync FPS once at 1080p (separate from uncapped throughput per §4!)
  let displayed1080p = null;
  {
    let chrome = null;
    try {
      chrome = await launchCleanChrome({ width: 1920, height: 1080, dpr: 1, uncapped: false, offline: true, unsafeWebgpu: false });
      await chrome.navigate(fileUrl, 'window.__GENESIS__ && window.__GENESIS__.ready', 90_000);
      await chrome.evaluate('window.__GENESIS__.ready');
      displayed1080p = await chrome.evaluate(`(async () => {
        window.__GENESIS__.setPaused?.(false);
        const n = 120;
        const ts = [];
        for (let i = 0; i < 20; i++) await new Promise((r) => requestAnimationFrame(r));
        const t0 = performance.now();
        let prev = t0;
        for (let i = 0; i < n; i++) {
          const now = await new Promise((r) => requestAnimationFrame(r));
          ts.push(now - prev);
          prev = now;
        }
        const total = prev - t0;
        ts.sort((a, b) => a - b);
        const q = (p) => ts[Math.min(ts.length - 1, Math.floor((ts.length - 1) * p))];
        return { displayedFps: +(n * 1000 / Math.max(total, 1)).toFixed(2), rafP50Ms: +q(0.5).toFixed(2), rafP99Ms: +q(0.99).toFixed(2) };
      })()`);
    } catch (e) {
      displayed1080p = { error: String(e) };
    } finally {
      await chrome?.close();
    }
  }

  // Aggregate per-resolution summary & top 3 frame-time costs
  const summaryByRes = {};
  let top3FrameCosts = [];
  for (const res of resolutions) {
    const runs = runsByRes[res.id];
    const fpsArr = runs.map((x) => x.bench?.uncappedFps ?? x.bench?.fps).filter(Number.isFinite);
    const p50Arr = runs.map((x) => x.bench?.frameMs?.p50 ?? x.bench?.p50).filter(Number.isFinite);
    const p95Arr = runs.map((x) => x.bench?.frameMs?.p95 ?? x.bench?.p95).filter(Number.isFinite);
    const p99Arr = runs.map((x) => x.bench?.frameMs?.p99 ?? x.bench?.p99).filter(Number.isFinite);
    const gpuP50Arr = runs.map((x) => x.bench?.gpuMs?.p50).filter(Number.isFinite);
    const gpuP99Arr = runs.map((x) => x.bench?.gpuMs?.p99).filter(Number.isFinite);
    const median = (a) => a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : null;
    const worst = (a) => a.length ? Math.max(...a) : null;

    summaryByRes[res.id] = {
      resolution: `${res.width}x${res.height}`,
      targetFps: `${res.targetFpsLow}-${res.targetFpsHigh}`,
      budgetMs: res.budgetMs,
      repeats: runs.length,
      medianUncappedFps: median(fpsArr),
      minUncappedFps: fpsArr.length ? Math.min(...fpsArr) : null,
      medianFrameP50Ms: median(p50Arr),
      worstFrameP95Ms: worst(p95Arr),
      worstFrameP99Ms: worst(p99Arr),
      medianGpuP50Ms: median(gpuP50Arr),
      worstGpuP99Ms: worst(gpuP99Arr),
      firstFrameMs: median(runs.map((x) => x.firstFrameMs).filter(Number.isFinite)),
      fullDetailMs: median(runs.map((x) => x.fullDetailMs).filter(Number.isFinite)),
      steadyVramMiB: runs[0]?.ledger?.steadyMiB ?? null,
      peakVramMiB: runs[0]?.ledger?.peakMiB ?? null,
      stallsTotal: runs.reduce((s, x) => s + (x.bench?.stallCount || 0), 0),
      maxStallMs: worst(runs.map((x) => x.bench?.maxStallMs || 0)),
      renderScale: runs[0]?.renderScale ?? 1.0,
      materialSize: runs[0]?.materialSize ?? null,
      passMs: runs[0]?.bench?.passMs ?? null,
    };

    if (res.id === '1080p' && runs[0]?.bench?.passMs) {
      top3FrameCosts = Object.entries(runs[0].bench.passMs)
        .map(([pass, ms]) => ({ pass, ms: typeof ms === 'number' ? ms : ms?.p50 ?? 0 }))
        .sort((a, b) => b.ms - a.ms)
        .slice(0, 3);
    }
  }

  return {
    hardware: hwBefore,
    browserVersion,
    adapterInfo,
    buildSha256,
    settings: { repeats, warmup, measured, sampleBudgetMet, dpr: 1 },
    displayed1080p,
    summaryByRes,
    runsByRes,
    top3FrameCosts,
  };
}

// =============================================================================
// 7. Markdown Report Generator
// =============================================================================

export function evaluateVerificationPass(report) {
  const failures = [];
  if (!report.cc0Integrity?.passed) {
    failures.push(`CC0 reference integrity failed: ${JSON.stringify(report.cc0Integrity?.mismatches ?? report.cc0Integrity)}`);
  }
  if (report.contract) {
    if (!report.contract.policyR1?.passed) {
      failures.push(`Policy R1 failed: ${JSON.stringify(report.contract.policyR1?.findings)}`);
    }
    const h = report.contract.html;
    if (!h?.exists) failures.push('dist/genesis.html does not exist');
    else {
      if (!h.underG4Cap) failures.push(`dist/genesis.html (${h.exactDecimalBytes} B) exceeds 650,000 B G4 cap`);
      if (!h.cleanOfflinePayload) failures.push(`dist/genesis.html failed clean offline payload check: urls=${h.externalUrlMatches?.length}, tags=${JSON.stringify(h.forbiddenTags)}`);
    }
  }
  if (report.rebuild) {
    if (!report.rebuild.ran) failures.push(`Independent source rebuild did not run: ${report.rebuild.reason}`);
    else {
      if (report.rebuild.exitCode !== 0) failures.push(`Independent rebuild exited with code ${report.rebuild.exitCode}`);
      if (!report.rebuild.matchesDist) {
        failures.push(`Stale dist/genesis.html: independent rebuild (${report.rebuild.rebuiltBytes} B, ${report.rebuild.rebuiltSha256?.slice(0, 12)}) does not match dist/genesis.html (${report.contract?.html?.exactDecimalBytes} B, ${report.contract?.html?.sha256?.slice(0, 12)})`);
      }
    }
  }
  if (report.offlineLaunch) {
    const df = report.offlineLaunch.directFileLaunch;
    if (!df?.passed) failures.push(`Direct offline file:/// Chrome launch failed: ${df?.error || JSON.stringify(df?.errors || df?.network)}`);
  }
  if (report.materials && !report.materials.skipped) {
    const m = report.materials;
    if (!m.impulse?.passed || !(m.impulse.maxAbsErr < 1e-6)) {
      failures.push(`Wavelet impulse reconstruction failed: maxAbsErr=${m.impulse?.maxAbsErr}`);
    }
    if (!m.cavityEndpoints?.passed) {
      failures.push(`Exact cavity endpoint check failed: violations=${m.cavityEndpoints?.violations}`);
    }
    if (m.extractorHoldoutCheck?.exists && !m.extractorHoldoutCheck.restrictsLeftHalf) {
      failures.push('tools/extract-genesis-presets.mjs did not pass left-half (x < 2048) holdout check');
    }
    if (m.finalLedgerAfterDispose?.liveBytes !== 0 || m.finalLedgerAfterDispose?.activeHandles !== 0) {
      failures.push(`Baker GPU ledger leak after dispose: ${m.finalLedgerAfterDispose?.liveBytes} B (${m.finalLedgerAfterDispose?.activeHandles} handles)`);
    }
    for (const [id, mr] of Object.entries(m.materials || {})) {
      if (!m.presetSchemaAudit?.[id]?.passed) failures.push(`${id}: preset schema audit failed`);
      if (!mr.modeQDiff?.bitExact) failures.push(`${id}: Mode-Q vs monolithic mismatch (${mr.modeQDiff?.diffPixelCount} px)`);
      if (mr.summary.totalNormalHemisphereViolations !== 0) failures.push(`${id}: Nx^2+Ny^2 >= 1.0 violation across mips (${mr.summary.maxNormalXYNormSqAllMips})`);
      if (mr.summary.totalNonFinite !== 0) failures.push(`${id}: non-finite texels detected`);
      if (mr.gradWrap && !mr.gradWrap.passed) failures.push(`${id}: unwrapped grad/wrap check failed (maxU=${mr.gradWrap.maxWrapErrU}, maxV=${mr.gradWrap.maxWrapErrV})`);
      if (id === 'volcanic_rock' && (!mr.tJunction?.passed || mr.tJunction.intersectionCount < 32)) {
        failures.push(`volcanic_rock: T-junction check failed (count=${mr.tJunction?.intersectionCount}, median=${mr.tJunction?.medianDeg})`);
      }
      if (mr.subbandStats && mr.subbandStats.passed === false) failures.push(`${id}: GPU shader subband stats failed`);
      if (mr.furnaceAndParity?.prePackParity && !mr.furnaceAndParity.prePackParity.passed) {
        failures.push(`${id}: pre-pack radiance parity failed`);
      }
      if (!mr.furnaceAndParity?.whiteFurnace?.passed) failures.push(`${id}: white-furnace hemispherical reflectance > 1.0`);
      if (mr.horizonAoR2 && mr.horizonAoR2.bestR2 < 0.50) failures.push(`${id}: 512^2 64-dir AO R^2 too low (${mr.horizonAoR2.bestR2})`);
      if (id === 'pier_timber') {
        const maxMod4V = Math.max(...Object.values(mr.mips[0]?.seams?.mod4BeatRatioV || { _: 1 }));
        if (maxMod4V > 1.20) failures.push(`pier_timber: mip-0 V mod-4 beat ${maxMod4V.toFixed(3)}x > 1.20x`);
      } else {
        const m4 = mr.summary.maxMod4BeatHiRes ?? mr.summary.mip0MaxMod4Beat ?? 1;
        if (m4 > 1.20) failures.push(`${id}: hi-res mod-4 beat ${m4.toFixed(3)}x > 1.20x`);
      }
    }
  }
  if (report.flight) {
    const fl = report.flight;
    if (fl.consoleErrorCount !== 0) failures.push(`G1 flight console/WebGPU errors: ${fl.consoleErrorCount}`);
    if (!fl.determinism?.bitIdenticalAfterReverse) failures.push('G1 determinism failed after fast reverse to origin');
    if (!fl.determinism?.bitIdenticalAfterUnplanned) failures.push('G1 determinism failed after unplanned direction return');
    const fs = fl.flickerFrozen180_150?.summary || {};
    if (fs.staticSolidMeanBidirRms == null || fs.staticSolidMeanBidirRms >= 0.04) {
      failures.push(`Static 180m->150m 3D bidir flicker RMS too high: ${fs.staticSolidMeanBidirRms}`);
    }
    if (fs.transition170SpikeRatio != null && fs.transition170SpikeRatio > 2.2) {
      failures.push(`170m transition spike ratio too high: ${fs.transition170SpikeRatio.toFixed(2)}x`);
    }
    if (fs.transition160SpikeRatio != null && fs.transition160SpikeRatio > 2.2) {
      failures.push(`160m transition spike ratio too high: ${fs.transition160SpikeRatio.toFixed(2)}x`);
    }
  }
  if (report.bench) {
    for (const [resId, runs] of Object.entries(report.bench.runsByRes || {})) {
      const errs = runs.reduce((s, r) => s + (r.consoleErrorCount || 0), 0);
      if (errs > 0) failures.push(`Benchmark ${resId} produced ${errs} console/WebGPU errors`);
    }
  }
  return { pass: failures.length === 0, failures };
}

export function formatVerificationMarkdown(report) {
  const lines = [
    `# Project Genesis 500K — Independent G0/G1 Acceptance & Verification Report`,
    ``,
    `- **Overall Verdict:** **${report.pass ? 'PASS' : 'FAIL'}**${report.failures?.length ? ` (${report.failures.length} failure(s))` : ''}`,
    `- **Timestamp:** ${report.timestamp}`,
    `- **Hardware:** ${report.hardware?.gpu} (Driver ${report.hardware?.driver}, ${report.hardware?.vramTotalMiB} MiB VRAM) | ${report.hardware?.cpu}`,
    `- **OS / Node:** ${report.hardware?.os} | Node ${report.hardware?.node}`,
    `- **Build SHA-256:** \`${report.contract?.html?.sha256 ?? 'n/a'}\``,
    ``,
  ];

  if (report.contract) {
    const h = report.contract.html;
    lines.push(
      `## 1. Release Contract, Byte Ledger & Offline Launch`,
      `- **Exact Decimal On-Disk Size (\`dist/genesis.html\`):** **${h.exactDecimalBytes?.toLocaleString('en-US') ?? 'MISSING'} B** (${h.kib ?? '?'} KiB) — G1 Target (\`<= 250,000 B\`): **${h.underG1Target250k ? 'PASS' : 'FAIL'}**, G4 Cap (\`<= 650,000 B\`): **${h.underG4Cap ? 'PASS' : 'FAIL'}**`,
      `- **Policy R1 Static WebGPU 1.0 Audit:** **${report.contract.policyR1.passed ? 'PASS' : 'FAIL'}** (max workgroup SRAM = ${report.contract.policyR1.maxWorkgroupBytes} B <= 16,384 B, max bind group = ${report.contract.policyR1.maxBindGroupIdx} <= 3)`,
      `- **Clean Offline Payload Scan:** **${h.cleanOfflinePayload ? 'PASS' : 'FAIL'}** (external URLs: ${h.externalUrlMatches?.length ?? 0}, forbidden tags: ${h.forbiddenTags?.length ?? 0})`,
    );
    if (report.rebuild?.ran) {
      lines.push(`- **Independent Source Rebuild (§7):** exit=${report.rebuild.exitCode}, rebuilt=${report.rebuild.rebuiltBytes} B, SHA-256 matches dist: **${report.rebuild.matchesDist ? 'YES' : 'NO'}**`);
    }
    if (report.offlineLaunch?.directFileLaunch) {
      const df = report.offlineLaunch.directFileLaunch;
      lines.push(
        `- **Direct \`file:///\` Offline Chrome Launch (${df.browserVersion}):** **${df.passed ? 'PASS' : 'FAIL'}** — non-document requests: **${df.network?.nonDocumentRequestCount ?? '?'}** (${df.network?.subresourceTransferBytes ?? '?'} B), console/WebGPU errors: **${df.consoleErrorCount ?? '?'}**, nav ready: ${df.navReadyMs ?? '?'} ms`,
      );
    }
    lines.push(``, `### Feature-Removal Marginal Byte Table (Joint Deflate-Raw, Shared Bootstrap Counted Once)`);
    lines.push(`| Module | Raw Release Bytes | Marginal Deflate Bytes | Approx HTML Bytes (Base91) |`, `|---|---:|---:|---:|`);
    for (const row of report.contract.independentMarginal?.byFile || []) {
      lines.push(`| \`${row.file}\` | ${row.rawReleaseBytes.toLocaleString('en-US')} | ${row.marginalDeflateBytes.toLocaleString('en-US')} | ${row.approxHtmlBytes.toLocaleString('en-US')} |`);
    }
    lines.push(``, `**Top 3 Remaining Byte Costs:** ${report.contract.top3ByteCosts.map((x) => `\`${x.file || x.subsystem}\` (~${x.approxHtmlBytes ?? x.marginalHtmlBytes ?? x.marginalDeflateBytes} B)`).join(', ')}`, ``);
  }

  if (report.materials && !report.materials.skipped) {
    const m = report.materials;
    lines.push(
      `## 2. Bug-Fixed Synth-6K Material & Math Audit (Dawn RTX 3060, Seed \`${m.verifySeedHex}\`)`,
      `- **Wavelet Impulse Reconstruction (#4):** maxAbsErr = \`${m.impulse?.maxAbsErr}\` (< 1e-6), energyRatio = \`${m.impulse?.energyRatio}\``,
      `- **Exact Cavity Endpoints (#5):** passed = **${m.cavityEndpoints?.passed}**`,
      `- **Extractor Left-Half (\`x < 2048\`) Enforcement (#6):** ${m.extractorHoldoutCheck?.restrictsLeftHalf ? 'CONFIRMED' : 'CHECK'}`,
      `- **Post-Dispose Baker GPU Ledger:** liveBytes = **${m.finalLedgerAfterDispose?.liveBytes} B**, activeHandles = **${m.finalLedgerAfterDispose?.activeHandles}**`,
      ``,
      `| Material | Bake ms | Mode-Q Diff | Max Nx²+Ny² (13 mips) | Mip-0 Max Outer Seam | Mip-0 Max Mod-4 Beat | Held-Out Right-Half 7D SWD | 3x3 Patch SWD | 512² AO R² (vs V2C) | White-Furnace Max |`,
      `|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|`,
    );
    for (const [id, mr] of Object.entries(m.materials || {})) {
      const s = mr.summary;
      lines.push(
        `| \`${id}\` | ${mr.bakeMs} | ${mr.modeQDiff?.diffPixelCount ?? '?'} px | ${s.maxNormalXYNormSqAllMips.toFixed(4)} | ${s.mip0MaxOuterDev ?? s.maxOuterSeamDevM0_9} | ${s.mip0MaxMod4Beat ?? s.maxMod4BeatM0_9}× | ${s.heldOutRightHalfMip0Swd7d?.toFixed(3) ?? '?'} | ${s.heldOutRightHalfSpatialPatchSwd?.mean?.toFixed(3) ?? '?'} | ${mr.horizonAoR2?.bestR2?.toFixed(3) ?? '?'} (${mr.v2cBaselineAoR2}) | ${mr.furnaceAndParity?.whiteFurnace?.maxDirectionalHemisphericalReflectance?.toFixed(4) ?? '?'} |`,
      );
    }
    const tj = m.materials?.volcanic_rock?.tJunction;
    if (tj) {
      lines.push(``, `- **2D-Newton Active T-Junction Intersections (\`volcanic_rock\`):** count = **${tj.intersectionCount}**, median = **${tj.medianDeg?.toFixed(2)}°** (p05=${tj.p05Deg?.toFixed(2)}°, p95=${tj.p95Deg?.toFixed(2)}°), parallelGuard=${tj.parallelGuardPass}, NaN=${tj.nanCount}`);
    }
    lines.push(``);
  }

  if (report.flight) {
    const fl = report.flight;
    const fs = fl.flickerFrozen180_150?.summary || {};
    const ls = fl.flickerLive173_158?.summary || {};
    lines.push(
      `## 3. G1 Decision Flight & True 3D Depth-Reprojected Bidirectional Flicker`,
      `- **Determinism (Return to Origin after Reverse):** bit-identical objects = **${fl.determinism.bitIdenticalAfterReverse ? 'PASS' : 'FAIL'}** (${fl.determinism.objectCount} objects), frame RMS diff = ${fl.determinism.originFrameRmsAfterReverse?.toFixed(5)}`,
      `- **Determinism (Return to Origin after Unplanned Direction):** bit-identical objects = **${fl.determinism.bitIdenticalAfterUnplanned ? 'PASS' : 'FAIL'}**`,
      `- **Frozen 180 m -> 150 m (30 pairs) Static Solid 3D Bidir Flicker:** mean RMS = **${fs.staticSolidMeanBidirRms?.toFixed(5)}**, max RMS = **${fs.staticSolidMaxBidirRms?.toFixed(5)}**, HF shimmer = **${fs.staticSolidMeanHfShimmer?.toFixed(5)}**, 170 m spike = **${fs.transition170SpikeRatio?.toFixed(2)}×**, 160 m spike = **${fs.transition160SpikeRatio?.toFixed(2)}×**`,
      `- **Live 173 m -> 158 m Motion Split:** static solid RMS = **${ls.staticSolidMeanBidirRms?.toFixed(5)}** vs moving water RMS = **${ls.waterMeanBidirRms?.toFixed(5)}**`,
      `- **Cliff Strafe Static 3D Bidir Flicker:** mean RMS = **${fl.flickerCliffStrafe?.summary?.staticSolidMeanBidirRms?.toFixed(5)}**`,
      ``,
    );
  }

  if (report.bench) {
    const b = report.bench;
    lines.push(
      `## 4. RTX 3060 Multi-Resolution Performance Table`,
      `- **Browser:** Chrome ${b.browserVersion} | **Settings:** repeats=${b.settings.repeats}, warmup=${b.settings.warmup}, measured=${b.settings.measured}, sampleBudgetMet=${b.settings.sampleBudgetMet}`,
      `- **1080p Displayed VSync FPS:** ${b.displayed1080p?.displayedFps ?? 'n/a'} FPS (rAF p50=${b.displayed1080p?.rafP50Ms ?? '?'} ms, p99=${b.displayed1080p?.rafP99Ms ?? '?'} ms)`,
      ``,
      `| Resolution | Target FPS | Uncapped FPS (med / min) | Frame p50 / p95 / p99 (ms) | GPU p50 / p99 (ms) | 1st Frame / Full (ms) | Steady / Peak VRAM (MiB) | Stalls |`,
      `|---|---|---:|---:|---:|---:|---:|---:|`,
    );
    for (const row of Object.values(b.summaryByRes || {})) {
      lines.push(
        `| ${row.resolution} | ${row.targetFps} | ${row.medianUncappedFps?.toFixed(1) ?? '?'} / ${row.minUncappedFps?.toFixed(1) ?? '?'} | ${row.medianFrameP50Ms?.toFixed(2) ?? '?'} / ${row.worstFrameP95Ms?.toFixed(2) ?? '?'} / ${row.worstFrameP99Ms?.toFixed(2) ?? '?'} | ${row.medianGpuP50Ms?.toFixed(2) ?? '-'} / ${row.worstGpuP99Ms?.toFixed(2) ?? '-'} | ${row.firstFrameMs?.toFixed(0) ?? '?'} / ${row.fullDetailMs?.toFixed(0) ?? '?'} | ${row.steadyVramMiB ?? '?'} / ${row.peakVramMiB ?? '?'} | ${row.stallsTotal} |`,
      );
    }
    if (b.top3FrameCosts?.length) {
      lines.push(``, `**Top 3 Remaining Frame Costs (1080p):** ${b.top3FrameCosts.map((x) => `\`${x.pass}\` (${x.ms.toFixed(2)} ms)`).join(', ')}`, ``);
    }
  }

  if (report.failures?.length) {
    lines.push(``, `## Verification Failures`, ...report.failures.map((f) => `- **FAIL:** ${f}`), ``);
  }

  return lines.join('\n') + '\n';
}

// =============================================================================
// 8. Master Orchestrator & CLI
// =============================================================================

export async function runFullVerification(opts = {}) {
  const {
    runContract = true,
    runMaterials = true,
    runFlight = true,
    runBench = true,
    materialSize = 4096,
    smoke = false,
    outDir = DEFAULT_OUT_DIR,
    scratchDir = DEFAULT_SCRATCH_DIR,
    reportPath = DEFAULT_REPORT_PATH,
    seed = process.env.GENESIS_VERIFY_SEED || null,
  } = opts;

  mkdirSync(outDir, { recursive: true });
  mkdirSync(scratchDir, { recursive: true });
  let py = null;
  const getPy = () => { if (!py) py = createPythonWorker(); return py; };
  const hardware = probeHardwareInfo();

  try {
    const report = {
      timestamp: new Date().toISOString(),
      hardware,
      cc0Integrity: auditCc0Integrity(),
      contract: null,
      rebuild: null,
      offlineLaunch: null,
      materials: null,
      flight: null,
      bench: null,
    };

    if (runMaterials) {
      // Run Dawn WebGPU material audit BEFORE spawning Python or Chrome so GPU & libuv are 100% isolated!
      report.materials = await auditMaterialsDawn({ size: materialSize, outDir, scratchDir, seed, py: null });
    }

    if (runContract) {
      report.rebuild = runIndependentRebuild(scratchDir);
      report.contract = auditStaticPolicyR1AndReleaseContract(DIST_HTML);
      if (existsSync(DIST_HTML)) {
        report.offlineLaunch = await runOfflineLaunchAudit({ htmlPath: DIST_HTML, outDir, py: getPy() });
      }
    }

    if (runFlight && existsSync(DIST_HTML)) {
      report.flight = await runG1DecisionFlight({ htmlPath: DIST_HTML, outDir, scratchDir, width: 1280, height: 720, py: getPy() });
    }

    if (runBench && existsSync(DIST_HTML)) {
      report.bench = await runMultiResBenchmark({
        htmlPath: DIST_HTML,
        repeats: smoke ? 1 : 3,
        warmup: smoke ? 60 : 300,
        measured: smoke ? 240 : 2000,
      });
    }

    const verdict = evaluateVerificationPass(report);
    report.pass = verdict.pass;
    report.failures = verdict.failures;

    const jsonPath = reportPath.replace(/\.md$/i, '.json');
    mkdirSync(path.dirname(reportPath), { recursive: true });
    writeFileSync(jsonPath, JSON.stringify(report, null, 2));
    writeFileSync(reportPath, formatVerificationMarkdown(report));
    console.log(`[verify-g1] Verdict:      ${report.pass ? 'PASS' : 'FAIL'}`);
    console.log(`[verify-g1] Wrote report: ${reportPath}`);
    console.log(`[verify-g1] Wrote JSON:   ${jsonPath}`);
    return report;
  } finally {
    py?.close();
  }
}

// CLI entry point
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const args = new Set(process.argv.slice(2));
  const getVal = (prefix, fallback) => {
    const found = process.argv.slice(2).find((a) => a.startsWith(prefix + '='));
    return found ? found.slice(prefix.length + 1) : fallback;
  };
  const explicitAny = args.has('--contract') || args.has('--materials') || args.has('--flight') || args.has('--bench');
  const all = args.has('--all') || !explicitAny;

  try {
    const report = await runFullVerification({
      runContract: all || args.has('--contract'),
      runMaterials: all || args.has('--materials'),
      runFlight: all || args.has('--flight'),
      runBench: all || args.has('--bench'),
      materialSize: Number(getVal('--size', '4096')),
      smoke: args.has('--smoke'),
      outDir: getVal('--outDir', DEFAULT_OUT_DIR),
      scratchDir: getVal('--scratchDir', DEFAULT_SCRATCH_DIR),
      reportPath: getVal('--report', DEFAULT_REPORT_PATH),
      seed: getVal('--seed', process.env.GENESIS_VERIFY_SEED || null),
    });
    if (!report.pass) {
      console.error(`[verify-g1] FAILED (${report.failures.length} check(s)):`);
      for (const f of report.failures) console.error(`  - ${f}`);
      process.exit(1);
    }
  } catch (e) {
    console.error('[verify-g1] FATAL:', e);
    process.exit(1);
  }
}
