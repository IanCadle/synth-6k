#!/usr/bin/env node
// Synth-6K v7.1.4 Zero-Dependency Multi-Device WebGPU Probe Runner (tools/browserstack/run-matrix.mjs)
// Modes:
//   --local          Start viewer/serve.mjs on 127.0.0.1:0 & run /viewer/probe.html in local headless Chrome/Edge via CDP (0 BS mins!)
//   --local-inject   Navigate local headless Chrome/Edge to https://example.com/ & inject local PR-branch ESM Blob bundle (0 BS mins!)
//   --inject-branch  Run local unmerged PR-branch ESM Blob bundle on BrowserStack Automate targets via https://example.com/ (0 CSP, CA HTTPS!)
//   --url <https>    Run a hosted HTTPS viewer/probe.html URL on BrowserStack Automate targets
//   --dry-run        Build & validate the PR-branch payload, chunks, and target configs without launching any browser or network session
//
// Security: Reads BROWSERSTACK_USERNAME & BROWSERSTACK_ACCESS_KEY strictly from process.env;
// NEVER logs, prints, or serializes credentials or Basic Auth headers to console, errors, or JSON reports.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { createViewerServer } from '../../viewer/serve.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const INJECT_HOST_URL = 'https://example.com/';
export const DEFAULT_BS_HUB = 'https://hub-cloud.browserstack.com/wd/hub';
export const DEFAULT_CHUNK_CHARS = 196608;
export const DEFAULT_TIMEOUT_MS = 120000;
export const MAX_FREE_CONCURRENCY = 5;

// Topological leaf-first browser src/ module DAG (100% browser-safe, zero static node:* imports)
export const BROWSER_SRC_MODULES = Object.freeze([
  's6k-schema.js',
  's6k-ledger.js',
  's6k-micro-detail-wgsl.js',
  's6k-pack-planner.js',
  'compiled-wgsl.js',
  's6k-schedules.js',
  's6k-codec.js',
  's6k-micro-detail.js',
  's6k-decode-worker-entry.js',
  's6k-worker-decode.js',
  's6k-baker.js',
  's6k-virtual-cache.js',
  'gelatin-synth6k.js',
]);

export const PROBE_PRESET_PATHS = Object.freeze({
  redBrick: 'presets/blueprint/red_brick.s6k',
  chainlinkFence: 'presets/blueprint/chainlink_fence.s6k',
  skinFine: 'presets/skin/skin_fine_young.s6k',
});

// High-signal BrowserStack Automate target matrix (W3C capabilities)
export const BROWSERSTACK_TARGETS = Object.freeze({
  'macos-safari': {
    id: 'macos-safari',
    label: 'macOS Tahoe + Safari (Apple Silicon Metal, BC + ASTC)',
    capabilities: {
      browserName: 'Safari',
      browserVersion: 'latest',
      'bstack:options': {
        os: 'OS X',
        osVersion: 'Tahoe',
        idleTimeout: 120,
      },
    },
  },
  'macos-firefox': {
    id: 'macos-firefox',
    label: 'macOS Tahoe + Firefox (Apple Silicon Metal, Naga WGSL)',
    capabilities: {
      browserName: 'Firefox',
      browserVersion: 'latest',
      'moz:firefoxOptions': {
        prefs: {
          'dom.webgpu.enabled': true,
        },
      },
      'bstack:options': {
        os: 'OS X',
        osVersion: 'Tahoe',
        idleTimeout: 120,
      },
    },
  },
  'macos-chrome': {
    id: 'macos-chrome',
    label: 'macOS Tahoe + Chrome (Apple Silicon Metal, Dawn)',
    capabilities: {
      browserName: 'Chrome',
      browserVersion: 'latest',
      'bstack:options': {
        os: 'OS X',
        osVersion: 'Tahoe',
        idleTimeout: 120,
      },
    },
  },
  'win11-firefox': {
    id: 'win11-firefox',
    label: 'Windows 11 + Firefox (D3D12, Naga WGSL)',
    capabilities: {
      browserName: 'Firefox',
      browserVersion: 'latest',
      'moz:firefoxOptions': {
        prefs: {
          'dom.webgpu.enabled': true,
        },
      },
      'bstack:options': {
        os: 'Windows',
        osVersion: '11',
        idleTimeout: 120,
      },
    },
  },
  'win11-edge': {
    id: 'win11-edge',
    label: 'Windows 11 + Edge (D3D12, Dawn)',
    capabilities: {
      browserName: 'Edge',
      browserVersion: 'latest',
      'bstack:options': {
        os: 'Windows',
        osVersion: '11',
        idleTimeout: 120,
      },
    },
  },
  'ios-safari': {
    id: 'ios-safari',
    label: 'iPhone 16 Pro Max + iOS Safari (Apple A18 Pro, HW ASTC)',
    capabilities: {
      browserName: 'safari',
      'bstack:options': {
        deviceName: 'iPhone 16 Pro Max',
        osVersion: '27',
        realMobile: true,
        idleTimeout: 120,
      },
    },
  },
  'android-adreno': {
    id: 'android-adreno',
    label: 'Samsung Galaxy S25 Ultra + Android Chrome (Qualcomm Adreno, HW ASTC)',
    capabilities: {
      browserName: 'chrome',
      'bstack:options': {
        deviceName: 'Samsung Galaxy S25 Ultra',
        osVersion: '15.0',
        realMobile: true,
        idleTimeout: 120,
      },
    },
  },
  'android-mali': {
    id: 'android-mali',
    label: 'Google Pixel 9 Pro XL + Android Chrome (ARM Mali, HW ASTC)',
    capabilities: {
      browserName: 'chrome',
      'bstack:options': {
        deviceName: 'Google Pixel 9 Pro XL',
        osVersion: '15.0',
        realMobile: true,
        idleTimeout: 120,
      },
    },
  },
});

// Default real-hardware BrowserStack matrix.
// Headless cloud Windows 11 VMs expose no GPU adapter to Firefox (requestAdapter() === null),
// so macos-chrome is included by default while win11-firefox & win11-edge remain available via --targets.
export const DEFAULT_MATRIX_TARGETS = Object.freeze([
  'macos-safari',
  'macos-firefox',
  'macos-chrome',
  'ios-safari',
  'android-adreno',
  'android-mali',
]);

export function sanitizeText(input, secrets = []) {
  let out = String(input ?? '');
  const list = [
    ...secrets,
    process.env.BROWSERSTACK_USERNAME || '',
    process.env.BROWSERSTACK_ACCESS_KEY || '',
  ].filter((s) => typeof s === 'string' && s.length >= 4);
  for (const s of list) {
    out = out.split(s).join('[REDACTED]');
  }
  out = out.replace(/Basic\s+[A-Za-z0-9+/=]{8,}/gi, 'Basic [REDACTED]');
  out = out.replace(/(https?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi, '$1[REDACTED]:[REDACTED]@');
  return out;
}

export function sanitizeReport(obj, secrets = []) {
  const json = JSON.stringify(obj);
  return JSON.parse(sanitizeText(json, secrets));
}

export function parseArgs(argv) {
  const opts = {
    mode: null, // 'local' | 'local-inject' | 'inject-branch' | 'url'
    url: null,
    injectHost: INJECT_HOST_URL,
    targets: [...DEFAULT_MATRIX_TARGETS],
    concurrency: 1,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    browserPath: null,
    outPath: null,
    buildName: 'Synth-6K v7.1.4 Hardware Probe',
    projectName: 'Synth-6K',
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--local') opts.mode = 'local';
    else if (a === '--local-inject') opts.mode = 'local-inject';
    else if (a === '--inject-branch') opts.mode = 'inject-branch';
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--url' && argv[i + 1]) { opts.mode = 'url'; opts.url = argv[++i]; }
    else if (a === '--inject-host' && argv[i + 1]) { opts.injectHost = argv[++i]; }
    else if (a === '--targets' && argv[i + 1]) {
      opts.targets = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    } else if (a === '--concurrency' && argv[i + 1]) {
      const c = Number(argv[++i]);
      if (!Number.isSafeInteger(c) || c < 1 || c > MAX_FREE_CONCURRENCY) {
        throw new RangeError(`--concurrency must be an integer in 1..${MAX_FREE_CONCURRENCY}, got ${c}`);
      }
      opts.concurrency = c;
    } else if (a === '--timeout-ms' && argv[i + 1]) {
      const t = Number(argv[++i]);
      if (!Number.isFinite(t) || t < 5000 || t > 300000) {
        throw new RangeError(`--timeout-ms must be in 5000..300000, got ${t}`);
      }
      opts.timeoutMs = Math.round(t);
    } else if (a === '--browser' && argv[i + 1]) { opts.browserPath = argv[++i]; }
    else if (a === '--out' && argv[i + 1]) { opts.outPath = argv[++i]; }
    else if (a === '--build-name' && argv[i + 1]) { opts.buildName = argv[++i]; }
    else if (a === '--project-name' && argv[i + 1]) { opts.projectName = argv[++i]; }
    else if (a === '--help' || a === '-h') { opts.help = true; }
    else { throw new Error(`Unknown argument: ${a}`); }
  }
  if (!opts.mode && !opts.help) opts.mode = 'local';
  for (const tid of opts.targets) {
    if (!BROWSERSTACK_TARGETS[tid]) {
      throw new Error(`Unknown BrowserStack target "${tid}". Valid targets: ${Object.keys(BROWSERSTACK_TARGETS).join(', ')}`);
    }
  }
  return opts;
}

export function extractProbeCoreSource(probeHtmlPath = path.join(ROOT, 'viewer', 'probe.html')) {
  const html = readFileSync(probeHtmlPath, 'utf8');
  const startMarker = '// __S6K_PROBE_CORE_START__';
  const endMarker = '// __S6K_PROBE_CORE_END__';
  const i0 = html.indexOf(startMarker);
  const i1 = html.indexOf(endMarker, i0 + startMarker.length);
  if (i0 < 0 || i1 < 0) {
    throw new Error(`Missing probe core markers in ${probeHtmlPath}`);
  }
  return html.slice(i0 + startMarker.length, i1).trim();
}

export function rewriteRelativeImports(code, specifierMap) {
  return code.replace(
    /((?:^|\n)\s*(?:import|export)\b[^;]*?\bfrom\s*['"])(\.\/[a-zA-Z0-9_.-]+\.js)(['"])/g,
    (full, pre, spec, quote) => {
      const mapped = specifierMap[spec];
      if (!mapped) {
        throw new Error(`Unresolved relative module specifier "${spec}" during Blob graph rewrite`);
      }
      return `${pre}${mapped}${quote}`;
    },
  );
}

export function buildInjectBranchPayload(rootDir = ROOT, { chunkChars = DEFAULT_CHUNK_CHARS } = {}) {
  const srcDir = path.join(rootDir, 'src');
  const seen = new Set();
  const modules = [];

  for (const fileName of BROWSER_SRC_MODULES) {
    const abs = path.join(srcDir, fileName);
    const code = readFileSync(abs, 'utf8');
    // Verify strict topological DAG & zero static node:* imports
    if (/(?:from|import)\s*\(?\s*['"]node:/.test(code)) {
      throw new Error(`Browser module src/${fileName} contains static node:* import`);
    }
    const deps = [...code.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;]*?\bfrom\s*['"](\.\/[a-zA-Z0-9_.-]+\.js)['"]/g)]
      .map((m) => m[1]);
    for (const dep of deps) {
      const depName = dep.slice(2);
      if (!seen.has(depName)) {
        throw new Error(`Topological order error: src/${fileName} imports ${dep} before it appears in BROWSER_SRC_MODULES`);
      }
    }
    seen.add(fileName);
    modules.push({ name: fileName, code });
  }

  const probeCore = extractProbeCoreSource(path.join(rootDir, 'viewer', 'probe.html'));
  const presets = {};
  let presetsRawBytes = 0;
  for (const [key, rel] of Object.entries(PROBE_PRESET_PATHS)) {
    const buf = readFileSync(path.join(rootDir, rel));
    presetsRawBytes += buf.byteLength;
    presets[key] = buf.toString('base64');
  }

  const bundleJson = JSON.stringify({ modules, probeCore, presets });
  const gzipped = gzipSync(Buffer.from(bundleJson, 'utf8'), { level: 9 });
  const b64 = gzipped.toString('base64');
  const chunks = [];
  for (let i = 0; i < b64.length; i += chunkChars) {
    chunks.push(b64.slice(i, i + chunkChars));
  }
  return {
    chunks,
    stats: {
      moduleCount: modules.length,
      presetsRawBytes,
      bundleRawBytes: Buffer.byteLength(bundleJson, 'utf8'),
      gzipBytes: gzipped.byteLength,
      base64Chars: b64.length,
      chunkCount: chunks.length,
      chunkChars,
    },
  };
}

// Browser-side bootstrap script executed after chunks are pushed into window.__S6K_B64_CHUNKS__
export const INJECT_BOOTSTRAP_SCRIPT = `
(async () => {
  const createdUrls = [];
  try {
    const b64 = (window.__S6K_B64_CHUNKS__ || []).join('');
    window.__S6K_B64_CHUNKS__ = [];
    const binStr = atob(b64);
    const gz = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) gz[i] = binStr.charCodeAt(i);
    if (typeof DecompressionStream !== 'function') {
      throw new Error('DecompressionStream("gzip") unavailable in this browser');
    }
    const ds = new DecompressionStream('gzip');
    const jsonText = await new Response(new Response(gz).body.pipeThrough(ds)).text();
    const bundle = JSON.parse(jsonText);

    const blobMap = Object.create(null);
    const rewrite = (code) => code.replace(
      /((?:^|\\n)\\s*(?:import|export)\\b[^;]*?\\bfrom\\s*['"])(\\.\\/[a-zA-Z0-9_.-]+\\.js)(['"])/g,
      (full, pre, spec, q) => {
        const mapped = blobMap[spec];
        if (!mapped) throw new Error('Missing injected module ' + spec);
        return pre + mapped + q;
      }
    );
    for (const m of bundle.modules) {
      const rewritten = rewrite(m.code);
      const url = URL.createObjectURL(new Blob([rewritten], { type: 'text/javascript' }));
      blobMap['./' + m.name] = url;
      createdUrls.push(url);
    }
    const probeUrl = URL.createObjectURL(new Blob([bundle.probeCore], { type: 'text/javascript' }));
    createdUrls.push(probeUrl);

    const [s6kMod, codecMod, workerMod, schemaMod, ledgerMod, microMod, probeMod] = await Promise.all([
      import(blobMap['./gelatin-synth6k.js']),
      import(blobMap['./s6k-codec.js']),
      import(blobMap['./s6k-worker-decode.js']),
      import(blobMap['./s6k-schema.js']),
      import(blobMap['./s6k-ledger.js']),
      import(blobMap['./s6k-micro-detail.js']),
      import(probeUrl),
    ]);

    const decodeB64 = (s) => {
      const raw = atob(s);
      const u8 = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) u8[i] = raw.charCodeAt(i);
      return u8;
    };
    const presets = {
      redBrick: decodeB64(bundle.presets.redBrick),
      chainlinkFence: decodeB64(bundle.presets.chainlinkFence),
      skinFine: decodeB64(bundle.presets.skinFine),
    };

    let canvas = document.getElementById('s6kProbeCanvas');
    if (!canvas && document.body) {
      canvas = document.createElement('canvas');
      canvas.id = 's6kProbeCanvas';
      canvas.width = 128;
      canvas.height = 128;
      document.body.appendChild(canvas);
    }

    const res = await probeMod.runSynth6kProbe({
      s6kMod,
      codecMod,
      workerMod,
      schemaMod,
      ledgerMod,
      microMod,
      presets,
      workerUrl: blobMap['./s6k-decode-worker-entry.js'],
      canvas,
      envMeta: { mode: 'inject-branch', host: location.origin },
    });
    window.__S6K_PROBE_RESULT__ = res;
    window.__S6K_PROBE_DONE__ = true;
  } catch (err) {
    window.__S6K_PROBE_RESULT__ = {
      schemaVersion: '1.0.0',
      allPassed: false,
      fatalError: { name: err?.name || 'Error', message: err?.message || String(err) },
    };
    window.__S6K_PROBE_DONE__ = true;
  } finally {
    for (const u of createdUrls) {
      try { URL.revokeObjectURL(u); } catch {}
    }
  }
})();
`;

export function buildW3cSessionBody(target, { buildName, projectName, mode }) {
  const base = target.capabilities;
  const bstack = {
    ...(base['bstack:options'] || {}),
    projectName,
    buildName,
    sessionName: `${target.id} (${mode})`,
    idleTimeout: Math.min(90, base['bstack:options']?.idleTimeout ?? 60),
    consoleLogs: 'errors',
  };
  const alwaysMatch = {
    ...base,
    'bstack:options': bstack,
  };
  return { capabilities: { alwaysMatch } };
}

async function wdReq(fetchImpl, baseUrl, authHeader, method, suffix, body = undefined) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8' };
  if (authHeader) headers.Authorization = authHeader;
  const resp = await fetchImpl(`${baseUrl}${suffix}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await resp.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { /* raw text */ }
  if (!resp.ok) {
    const errMsg = parsed?.value?.message || parsed?.message || text.slice(0, 300) || `HTTP ${resp.status}`;
    throw new Error(sanitizeText(`WebDriver ${method} ${suffix} failed (${resp.status}): ${errMsg}`));
  }
  return parsed;
}

export async function runWebDriverSession({
  hubUrl = DEFAULT_BS_HUB,
  authHeader,
  target,
  mode,
  probeUrl,
  payload = null,
  buildName = 'Synth-6K v7.1.4 Hardware Probe',
  projectName = 'Synth-6K',
  timeoutMs = DEFAULT_TIMEOUT_MS,
  pollIntervalMs = 1500,
  fetchImpl = globalThis.fetch,
}) {
  const t0 = Date.now();
  let sessionId = null;
  let probeResult = null;
  let sessionError = null;
  let deleted = false;

  try {
    const created = await wdReq(
      fetchImpl,
      hubUrl,
      authHeader,
      'POST',
      '/session',
      buildW3cSessionBody(target, { buildName, projectName, mode }),
    );
    sessionId = created?.value?.sessionId || created?.sessionId;
    if (!sessionId) {
      throw new Error('WebDriver /session response missing sessionId');
    }

    const navUrl = mode === 'inject-branch' ? probeUrl : probeUrl;
    await wdReq(fetchImpl, hubUrl, authHeader, 'POST', `/session/${sessionId}/url`, { url: navUrl });

    if (mode === 'inject-branch') {
      if (!payload || !Array.isArray(payload.chunks)) {
        throw new Error('inject-branch mode requires pre-built payload chunks');
      }
      await wdReq(fetchImpl, hubUrl, authHeader, 'POST', `/session/${sessionId}/execute/sync`, {
        script: 'window.__S6K_PROBE_DONE__ = false; window.__S6K_PROBE_RESULT__ = null; window.__S6K_B64_CHUNKS__ = []; return true;',
        args: [],
      });
      for (const chunk of payload.chunks) {
        await wdReq(fetchImpl, hubUrl, authHeader, 'POST', `/session/${sessionId}/execute/sync`, {
          script: 'window.__S6K_B64_CHUNKS__.push(arguments[0]); return window.__S6K_B64_CHUNKS__.length;',
          args: [chunk],
        });
      }
      await wdReq(fetchImpl, hubUrl, authHeader, 'POST', `/session/${sessionId}/execute/sync`, {
        script: `${INJECT_BOOTSTRAP_SCRIPT}\nreturn true;`,
        args: [],
      });
    }

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const poll = await wdReq(fetchImpl, hubUrl, authHeader, 'POST', `/session/${sessionId}/execute/sync`, {
        script: 'return window.__S6K_PROBE_DONE__ ? JSON.stringify(window.__S6K_PROBE_RESULT__) : null;',
        args: [],
      });
      const val = poll?.value;
      if (typeof val === 'string' && val.length > 0) {
        probeResult = JSON.parse(val);
        break;
      }
      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }

    if (!probeResult) {
      throw new Error(`Probe timed out after ${timeoutMs} ms on target ${target.id}`);
    }

    // Report pass/fail status to BrowserStack session dashboard (best-effort)
    try {
      const statusPayload = JSON.stringify({
        action: 'setSessionStatus',
        arguments: {
          status: probeResult.allPassed ? 'passed' : 'failed',
          reason: sanitizeText(
            probeResult.allPassed
              ? `All ${Object.keys(probeResult.checks || {}).length} WebGPU checks passed in ${probeResult.totalMs} ms`
              : (probeResult.fatalError?.message || 'One or more WebGPU checks failed'),
          ).slice(0, 240),
        },
      });
      await wdReq(fetchImpl, hubUrl, authHeader, 'POST', `/session/${sessionId}/execute/sync`, {
        script: `browserstack_executor: ${statusPayload}`,
        args: [],
      });
    } catch { /* non-fatal on non-BrowserStack WebDriver hubs */ }
  } catch (err) {
    sessionError = sanitizeText(err?.message || String(err));
  } finally {
    if (sessionId) {
      try {
        await wdReq(fetchImpl, hubUrl, authHeader, 'DELETE', `/session/${sessionId}`);
        deleted = true;
      } catch { /* best-effort teardown */ }
    }
  }

  return sanitizeReport({
    targetId: target.id,
    label: target.label,
    mode,
    sessionId,
    sessionDeleted: deleted,
    wallMs: Date.now() - t0,
    passed: Boolean(!sessionError && probeResult?.allPassed),
    sessionError,
    result: probeResult,
  });
}

export function locateLocalBrowser(explicitPath = null) {
  if (explicitPath) {
    if (!existsSync(explicitPath)) throw new Error(`Specified browser not found: ${explicitPath}`);
    return explicitPath;
  }
  const candidates = process.platform === 'win32'
    ? [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      ]
    : (process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        ]
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge']);
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error('Could not locate local Chrome/Edge binary. Pass --browser <path>.');
}

export async function runLocalCdpProbe({
  mode,
  probeUrl,
  payload = null,
  browserPath = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  const exe = locateLocalBrowser(browserPath);
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 's6k-cdp-profile-'));
  const t0 = Date.now();
  let child = null;
  let ws = null;
  let server = null;

  try {
    let targetUrl = probeUrl;
    if (mode === 'local') {
      server = createViewerServer({ rootDir: ROOT });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address();
      targetUrl = `http://127.0.0.1:${port}/viewer/probe.html`;
    }

    const args = [
      '--headless=new',
      '--remote-debugging-port=0',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--enable-unsafe-webgpu',
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ];
    child = spawn(exe, args, { stdio: ['ignore', 'pipe', 'pipe'] });

    // Parse DevTools port from stderr
    const wsPort = await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error('Timed out waiting for headless browser DevTools port')), 15000);
      const onData = (chunk) => {
        buf += chunk.toString('utf8');
        const m = buf.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
        if (m) {
          clearTimeout(timer);
          resolve(Number(m[1]));
        }
      };
      child.stderr.on('data', onData);
      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Headless browser exited prematurely (code=${code}): ${buf.slice(0, 400)}`));
      });
    });

    // Discover page target via /json/list
    let pageTarget = null;
    for (let i = 0; i < 20; i++) {
      const list = await (await fetch(`http://127.0.0.1:${wsPort}/json/list`)).json();
      pageTarget = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (pageTarget) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!pageTarget) throw new Error('Could not find DevTools page target');

    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', (e) => reject(new Error(`CDP WebSocket error: ${e?.message || 'failed'}`)), { once: true });
    });

    let cdpId = 1;
    const pending = new Map();
    const waitEvent = (methodName, ms = 15000) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); reject(new Error(`Timed out waiting for CDP event ${methodName}`)); }, ms);
      const onMsg = (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.method === methodName) {
          cleanup();
          resolve(msg.params);
        }
      };
      const cleanup = () => { clearTimeout(timer); ws.removeEventListener('message', onMsg); };
      ws.addEventListener('message', onMsg);
    });
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(`CDP error ${msg.error.code}: ${msg.error.message}`));
        else resolve(msg.result);
      }
    });
    const sendCdp = (method, params = {}) => new Promise((resolve, reject) => {
      const id = cdpId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

    await sendCdp('Page.enable');
    await sendCdp('Runtime.enable');
    const loadP = waitEvent('Page.loadEventFired', 20000);
    await sendCdp('Page.navigate', { url: targetUrl });
    await loadP;

    const evalJs = async (expression) => {
      const r = await sendCdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: false });
      if (r.exceptionDetails) {
        throw new Error(`Browser eval exception: ${r.exceptionDetails.text || r.exceptionDetails.exception?.description || 'unknown'}`);
      }
      return r.result?.value;
    };

    if (mode === 'local-inject') {
      await evalJs('window.__S6K_PROBE_DONE__ = false; window.__S6K_PROBE_RESULT__ = null; window.__S6K_B64_CHUNKS__ = []; true;');
      for (const chunk of payload.chunks) {
        await evalJs(`window.__S6K_B64_CHUNKS__.push(${JSON.stringify(chunk)}); window.__S6K_B64_CHUNKS__.length;`);
      }
      await evalJs(`${INJECT_BOOTSTRAP_SCRIPT}\ntrue;`);
    }

    let probeResult = null;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const raw = await evalJs('window.__S6K_PROBE_DONE__ ? JSON.stringify(window.__S6K_PROBE_RESULT__) : null');
      if (typeof raw === 'string' && raw.length > 0) {
        probeResult = JSON.parse(raw);
        break;
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    if (!probeResult) {
      throw new Error(`Local CDP probe timed out after ${timeoutMs} ms`);
    }

    return sanitizeReport({
      targetId: mode,
      label: `Local Headless ${path.basename(exe)} (${mode})`,
      mode,
      wallMs: Date.now() - t0,
      passed: Boolean(probeResult.allPassed),
      sessionError: null,
      result: probeResult,
    });
  } finally {
    try { ws?.close(); } catch {}
    if (child && !child.killed) {
      try { child.kill('SIGTERM'); } catch {}
      await new Promise((r) => setTimeout(r, 250));
      try { if (!child.killed) child.kill('SIGKILL'); } catch {}
    }
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    try { rmSync(profileDir, { recursive: true, force: true }); } catch {}
  }
}

async function runPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const i = nextIdx++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

function printUsage() {
  console.log([
    'Usage: node tools/browserstack/run-matrix.mjs [mode] [options]',
    '',
    'Modes:',
    '  --local                   Run viewer/probe.html on local headless Chrome/Edge via CDP (0 BrowserStack mins)',
    '  --local-inject            Test --inject-branch payload against https://example.com/ on local Chrome/Edge (0 BS mins)',
    '  --inject-branch           Run unmerged local PR-branch ESM Blob bundle on BrowserStack via https://example.com/',
    '  --url <https://...>       Run a hosted HTTPS probe.html URL on BrowserStack targets',
    '',
    'Options:',
    `  --targets <csv>           Targets (${Object.keys(BROWSERSTACK_TARGETS).join(', ')})`,
    `  --concurrency <1..${MAX_FREE_CONCURRENCY}>       Parallel BrowserStack sessions (default: 1)`,
    `  --timeout-ms <ms>         Per-session probe timeout (default: ${DEFAULT_TIMEOUT_MS})`,
    '  --browser <path>          Explicit local Chrome/Edge binary for --local / --local-inject',
    '  --out <file.json>         Write sanitized JSON report to file',
    '  --build-name <name>       BrowserStack build name',
    '  --dry-run                 Validate payload & target matrix without launching any browser or network session',
  ].join('\n'));
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    return;
  }

  const needsPayload = opts.mode === 'inject-branch' || opts.mode === 'local-inject';
  const payload = needsPayload ? buildInjectBranchPayload(ROOT) : null;

  if (opts.dryRun) {
    const drySummary = sanitizeReport({
      dryRun: true,
      mode: opts.mode,
      url: opts.mode === 'url' ? opts.url : (needsPayload ? opts.injectHost : 'http://127.0.0.1:<ephemeral>/viewer/probe.html'),
      targets: opts.mode.startsWith('local') ? [opts.mode] : opts.targets,
      concurrency: opts.concurrency,
      timeoutMs: opts.timeoutMs,
      payloadStats: payload?.stats ?? null,
    });
    console.log(JSON.stringify(drySummary, null, 2));
    return;
  }

  let runs = [];
  if (opts.mode === 'local' || opts.mode === 'local-inject') {
    const res = await runLocalCdpProbe({
      mode: opts.mode,
      probeUrl: opts.mode === 'local-inject' ? opts.injectHost : null,
      payload,
      browserPath: opts.browserPath,
      timeoutMs: opts.timeoutMs,
    });
    runs = [res];
  } else {
    const user = process.env.BROWSERSTACK_USERNAME;
    const key = process.env.BROWSERSTACK_ACCESS_KEY;
    if (!user || !key) {
      throw new Error('BROWSERSTACK_USERNAME and BROWSERSTACK_ACCESS_KEY environment variables are required for BrowserStack runs.');
    }
    const authHeader = `Basic ${Buffer.from(`${user}:${key}`, 'utf8').toString('base64')}`;
    const selectedTargets = opts.targets.map((id) => BROWSERSTACK_TARGETS[id]);
    const probeUrl = opts.mode === 'url' ? opts.url : opts.injectHost;
    runs = await runPool(selectedTargets, opts.concurrency, (target) => runWebDriverSession({
      hubUrl: DEFAULT_BS_HUB,
      authHeader,
      target,
      mode: opts.mode,
      probeUrl,
      payload,
      buildName: opts.buildName,
      projectName: opts.projectName,
      timeoutMs: opts.timeoutMs,
    }));
  }

  const allPassed = runs.length > 0 && runs.every((r) => r.passed);
  const finalReport = sanitizeReport({
    schemaVersion: '1.0.0',
    timestamp: new Date().toISOString(),
    mode: opts.mode,
    allPassed,
    passedCount: runs.filter((r) => r.passed).length,
    totalCount: runs.length,
    runs,
  });

  if (opts.outPath) {
    mkdirSync(path.dirname(path.resolve(opts.outPath)), { recursive: true });
    writeFileSync(opts.outPath, JSON.stringify(finalReport, null, 2));
  }

  for (const r of runs) {
    const a = r.result?.adapter;
    const comp = r.result?.checks?.hardwareCompressedSampling;
    const astcNote = comp?.astc ? ` | ASTC PSNR=${comp.astc.brickPsnrDb}dB nrm=${comp.astc.skinAstcNormalMeanDeg}deg` : '';
    const bcNote = comp?.bc ? ` | BC7 PSNR=${comp.bc.brickPsnrDb}dB BC5=${comp.bc.skinBc5NormalMeanDeg}deg` : '';
    console.log(
      `[${r.passed ? 'PASS' : 'FAIL'}] ${r.targetId} (${r.wallMs} ms) | adapter=${a?.vendor || '?'} ${a?.device || a?.description || ''} | BC=${Boolean(a?.supportsBC)} ASTC=${Boolean(a?.supportsASTC)}${bcNote}${astcNote}${r.sessionError ? ` | err=${r.sessionError}` : ''}`,
    );
  }
  if (!allPassed) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(sanitizeText(err?.stack || err?.message || String(err)));
    process.exit(1);
  });
}
