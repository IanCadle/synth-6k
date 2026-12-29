// Synth-6K v7.1.4 Pure-CPU Browser Portability, Probe Bundle & BrowserStack Harness Test Suite
// ZERO GPU runs and ZERO live network/BrowserStack calls.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

import { decodeS6k } from '../src/s6k-codec.js';
import { createDecodeWorkerPool } from '../src/s6k-worker-decode.js';
import { createViewerServer } from '../viewer/serve.mjs';
import {
  BROWSER_SRC_MODULES,
  BROWSERSTACK_TARGETS,
  DEFAULT_MATRIX_TARGETS,
  INJECT_BOOTSTRAP_SCRIPT,
  INJECT_HOST_URL,
  buildInjectBranchPayload,
  buildW3cSessionBody,
  extractProbeCoreSource,
  parseArgs,
  rewriteRelativeImports,
  runWebDriverSession,
  sanitizeReport,
  sanitizeText,
} from '../tools/browserstack/run-matrix.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function syntaxCheckJs(code, label) {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-probe-syntax-'));
  const file = path.join(tmpDir, `${label}.mjs`);
  try {
    writeFileSync(file, code, 'utf8');
    const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    assert.equal(res.status, 0, `Syntax check failed for ${label}:\n${res.stderr}`);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

test('1. viewer/probe.html: valid browser ESM syntax, zero node:* APIs, valid static refs & HTTP 200 via viewer/serve.mjs', async () => {
  const htmlPath = path.join(ROOT, 'viewer', 'probe.html');
  assert.ok(existsSync(htmlPath), 'viewer/probe.html must exist');
  const html = readFileSync(htmlPath, 'utf8');
  const m = html.match(/<script\s+type="module"\s+id="s6k-probe-module">([\s\S]*?)<\/script>/);
  assert.ok(m, 'viewer/probe.html must contain <script type="module" id="s6k-probe-module">');
  const js = m[1];

  // Browser safety: zero node:*, require(), process., or host paths
  assert.equal(/(?:from|import)\s*\(?\s*['"]node:/.test(js), false, 'probe.html must not import node:*');
  assert.equal(/\brequire\s*\(/.test(js), false, 'probe.html must not call require()');
  assert.equal(/\bprocess\./.test(js), false, 'probe.html must not reference process.*');
  assert.equal(/C:\\Users|C:\/Users/i.test(html), false, 'probe.html must not contain host paths');

  // Verify every static ESM import and preset fetch target exists on disk
  const imports = [...js.matchAll(/import\s+[\s\S]*?\s+from\s+['"]([^'"]+)['"]/g)].map((x) => x[1]);
  assert.ok(imports.length >= 6, `Expected >= 6 relative imports in viewer/probe.html, got ${imports.length}`);
  for (const spec of imports) {
    assert.ok(spec.startsWith('../src/'), `Unexpected import in probe.html: ${spec}`);
    assert.ok(existsSync(path.resolve(ROOT, 'viewer', spec)), `Missing imported file: ${spec}`);
  }
  for (const presetRel of [
    '../presets/blueprint/red_brick.s6k',
    '../presets/blueprint/chainlink_fence.s6k',
    '../presets/skin/skin_fine_young.s6k',
  ]) {
    assert.ok(js.includes(presetRel), `viewer/probe.html must reference ${presetRel}`);
    assert.ok(existsSync(path.resolve(ROOT, 'viewer', presetRel)), `Missing preset file: ${presetRel}`);
  }

  // Verify all 11 checks are wired in probe core
  const core = extractProbeCoreSource(htmlPath);
  for (const chk of [
    'adapterAndCaps', 'workerDecode', 'pipelineCompile', 'uncompressedBakeAndMeso',
    'hardwareCompressedSampling', 'cutoutS1', 'antiRepeatF1Roll', 'antiRepeatF2ExternalFlow',
    'atomicPairF3', 'canvasRender', 'cleanDisposal',
  ]) {
    assert.ok(core.includes(`'${chk}'`), `viewer/probe.html core missing check "${chk}"`);
  }

  syntaxCheckJs(js, 'probe-full');
  syntaxCheckJs(core, 'probe-core');

  // Verify viewer/serve.mjs serves /viewer/probe.html with HTTP 200 & COOP/COEP
  const server = createViewerServer({ rootDir: ROOT });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const res = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/viewer/probe.html', method: 'GET' }, (r) => {
        const chunks = [];
        r.on('data', (c) => chunks.push(c));
        r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: Buffer.concat(chunks).toString('utf8') }));
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /^text\/html/);
    assert.equal(res.headers['cross-origin-opener-policy'], 'same-origin');
    assert.equal(res.headers['cross-origin-embedder-policy'], 'require-corp');
    assert.ok(res.body.includes('runSynth6kProbe'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('2. viewer/index.html & .github/workflows/pages.yml: v7.1.4 cross-browser portability & all-8-tier Pages staging', () => {
  const html = readFileSync(path.join(ROOT, 'viewer', 'index.html'), 'utf8');
  assert.match(html, /let\s+vdh\s*=\s*clamp\(dot\(V,\s*H\),\s*1e-3,\s*1\.0\);/, 'vdh must be clamped <= 1.0 before pow(1 - vdh, 5)');
  assert.match(html, /pow\(max\(1\.0\s*-\s*vdh,\s*0\.0\),\s*5\.0\)/, 'Fresnel pow base must be clamped >= 0.0');
  assert.match(html, /pow\(max\(\(x\s*\+\s*0\.055\)\s*\/\s*1\.055,\s*vec3f\(0\.0\)\),\s*vec3f\(2\.4\)\)/, 'srgb_to_lin pow base must be clamped >= 0.0');
  assert.match(html, /if\s*\(!adapter\)\s*adapter\s*=\s*await\s+navigator\.gpu\.requestAdapter\(\);/, 'Studio must fall back to requestAdapter() without powerPreference');
  assert.match(html, /if\s*\(!ctx\)\s*\{/, 'Studio must guard missing WebGPU canvas context');
  assert.match(html, /Safari 26\+/, 'Studio WebGPU notice must include Safari & Firefox');
  assert.match(html, /new URLSearchParams\(window\.location\.search\)/, 'Studio must support ?tier=&mat=&size=&fmt= URL overrides');
  assert.match(html, /Math\.min\(maxTexDim,\s*Math\.floor\(canvas\.clientWidth\s*\*\s*dpr\)\)/, 'Studio canvas dimensions must clamp to maxTextureDimension2D');

  const pagesYml = readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');
  const manifest = JSON.parse(readFileSync(path.join(ROOT, 'viewer', 'presets-manifest.json'), 'utf8'));
  const loopLine = pagesYml.match(/for\s+tier\s+in\s+([^;]+);/);
  assert.ok(loopLine, 'pages.yml must stage preset tiers in a loop');
  const stagedTiers = new Set(loopLine[1].trim().split(/\s+/));
  for (const tier of manifest.tierOrder) {
    assert.ok(stagedTiers.has(tier), `.github/workflows/pages.yml is missing tier "${tier}" from viewer/presets-manifest.json`);
  }
});

test('3. src/s6k-worker-decode.js: async module-worker load error falls back when fallbackMainThread=true & rejects when false', async () => {
  const presetBytes = new Uint8Array(readFileSync(path.join(ROOT, 'presets', 'blueprint', 'red_brick.s6k')));
  const syncRef = decodeS6k(presetBytes);
  const prevDesc = Object.getOwnPropertyDescriptor(globalThis, 'Worker');

  class AsyncLoadFailWorker {
    constructor() {
      this.onmessage = null;
      this.onerror = null;
      this.terminated = false;
      this.receivedTransfers = [];
    }
    postMessage(_msg, transfer) {
      this.receivedTransfers.push(transfer);
      // Simulate real browser transfer detachment if caller passed transferables
      if (Array.isArray(transfer) && transfer.length > 0) {
        this.detached = true;
      }
      setTimeout(() => {
        if (!this.terminated) {
          this.onerror?.({ message: '' }); // Empty-message Event fired on real browser CSP/MIME/404 module load failure
        }
      }, 5);
    }
    terminate() { this.terminated = true; }
  }

  Object.defineProperty(globalThis, 'Worker', { value: AsyncLoadFailWorker, writable: true, configurable: true });
  try {
    // 1. fallbackMainThread: true -> falls back seamlessly to main-thread decode without detaching input
    const poolFallback = createDecodeWorkerPool({ maxWorkers: 1, fallbackMainThread: true });
    try {
      const dec = await poolFallback.decode(presetBytes);
      assert.equal(dec.slug, syncRef.slug);
      assert.deepEqual(dec.coreF32, syncRef.coreF32);
      assert.equal(poolFallback.stats().mode, 'main-thread-fallback');
    } finally {
      poolFallback.terminate();
    }

    // 2. fallbackMainThread: false -> rejects so callers know worker decode did not execute
    const poolStrict = createDecodeWorkerPool({ maxWorkers: 1, fallbackMainThread: false });
    try {
      await assert.rejects(() => poolStrict.decode(presetBytes), /Web Worker error/);
    } finally {
      poolStrict.terminate();
    }
  } finally {
    if (prevDesc) Object.defineProperty(globalThis, 'Worker', prevDesc);
    else delete globalThis.Worker;
  }
});

test('4. tools/browserstack/run-matrix.mjs: PR-branch payload DAG, gzip/chunking, CLI args, redaction & W3C session teardown', async () => {
  // 4A. Build PR-branch payload & verify gzip decompression, topological DAG, rewritten module syntax & bootstrap syntax
  const payload = buildInjectBranchPayload(ROOT);
  assert.equal(payload.stats.moduleCount, BROWSER_SRC_MODULES.length);
  assert.ok(payload.chunks.length >= 1, 'Expected at least 1 base64 chunk');
  assert.ok(payload.chunks.every((c) => c.length <= 196608), 'Every chunk must stay <= 196608 chars');

  const rawJson = gunzipSync(Buffer.from(payload.chunks.join(''), 'base64')).toString('utf8');
  const parsed = JSON.parse(rawJson);
  assert.equal(parsed.modules.length, BROWSER_SRC_MODULES.length);
  assert.ok(parsed.presets.redBrick && parsed.presets.chainlinkFence && parsed.presets.skinFine);

  // Rewrite all relative imports to synthetic blob: URLs and verify every module stays syntax-valid
  const fakeBlobMap = Object.create(null);
  for (const m of parsed.modules) {
    const rewritten = rewriteRelativeImports(m.code, fakeBlobMap);
    assert.equal(/(?:^|\n)\s*(?:import|export)\b[^;]*?\bfrom\s*['"]\.\//.test(rewritten), false, `Unrewritten relative import in ${m.name}`);
    fakeBlobMap[`./${m.name}`] = `blob:https://example.com/${m.name}`;
  }
  syntaxCheckJs(INJECT_BOOTSTRAP_SCRIPT, 'inject-bootstrap');

  // 4B. CLI arg parser & target matrix validation
  const pDefault = parseArgs([]);
  assert.equal(pDefault.mode, 'local');
  const pInject = parseArgs(['--inject-branch', '--targets', 'macos-safari,ios-safari', '--concurrency', '2', '--dry-run']);
  assert.equal(pInject.mode, 'inject-branch');
  assert.deepEqual(pInject.targets, ['macos-safari', 'ios-safari']);
  assert.equal(pInject.concurrency, 2);
  assert.equal(pInject.dryRun, true);
  assert.throws(() => parseArgs(['--targets', 'nonexistent-device']), /Unknown BrowserStack target/);
  assert.throws(() => parseArgs(['--concurrency', '9']), /--concurrency/);

  // Verify all 6 default targets (+ explicit win11-firefox / win11-edge) produce valid W3C capabilities with idleTimeout <= 90
  assert.deepEqual(
    [...DEFAULT_MATRIX_TARGETS],
    ['macos-safari', 'macos-firefox', 'macos-chrome', 'ios-safari', 'android-adreno', 'android-mali'],
  );
  for (const id of [...DEFAULT_MATRIX_TARGETS, 'win11-firefox', 'win11-edge']) {
    const body = buildW3cSessionBody(BROWSERSTACK_TARGETS[id], {
      buildName: 'Test Build',
      projectName: 'Synth-6K',
      mode: 'inject-branch',
    });
    assert.ok(body.capabilities.alwaysMatch.browserName);
    assert.ok(body.capabilities.alwaysMatch['bstack:options'].idleTimeout <= 90);
  }

  // 4C. Secret redaction
  const fakeUser = 'demo_bs_user_999';
  const fakeKey = 'super_secret_access_key_xyz';
  const fakeBasic = `Basic ${Buffer.from(`${fakeUser}:${fakeKey}`).toString('base64')}`;
  const leaked = `err ${fakeUser} ${fakeKey} header=${fakeBasic} url=https://${fakeUser}:${fakeKey}@hub-cloud.browserstack.com/wd/hub`;
  const redacted = sanitizeText(leaked, [fakeUser, fakeKey]);
  assert.equal(redacted.includes(fakeUser), false);
  assert.equal(redacted.includes(fakeKey), false);
  assert.equal(redacted.includes('super_secret'), false);
  assert.ok(redacted.includes('[REDACTED]'));
  const redactedObj = sanitizeReport({ msg: leaked }, [fakeUser, fakeKey]);
  assert.equal(JSON.stringify(redactedObj).includes(fakeKey), false);

  // 4D. Mock W3C WebDriver lifecycle (success + guaranteed DELETE /session/:id on error!)
  {
    const calls = [];
    let pollCount = 0;
    const mockFetch = async (url, init = {}) => {
      calls.push({ method: init.method || 'GET', url, body: init.body ? JSON.parse(init.body) : null });
      if (url.endsWith('/session') && init.method === 'POST') {
        return { ok: true, status: 200, async text() { return JSON.stringify({ value: { sessionId: 'sess-ok-1' } }); } };
      }
      if (url.endsWith('/session/sess-ok-1/url')) {
        return { ok: true, status: 200, async text() { return JSON.stringify({ value: null }); } };
      }
      if (url.endsWith('/session/sess-ok-1/execute/sync')) {
        const script = JSON.parse(init.body).script;
        if (script.includes('window.__S6K_PROBE_DONE__ ?')) {
          pollCount++;
          const val = pollCount >= 2 ? JSON.stringify({ allPassed: true, totalMs: 420, checks: { adapterAndCaps: { passed: true } } }) : null;
          return { ok: true, status: 200, async text() { return JSON.stringify({ value: val }); } };
        }
        return { ok: true, status: 200, async text() { return JSON.stringify({ value: true }); } };
      }
      if (url.endsWith('/session/sess-ok-1') && init.method === 'DELETE') {
        return { ok: true, status: 200, async text() { return JSON.stringify({ value: null }); } };
      }
      return { ok: false, status: 404, async text() { return 'not found'; } };
    };

    const run = await runWebDriverSession({
      hubUrl: 'https://mock-hub.local/wd/hub',
      authHeader: fakeBasic,
      target: BROWSERSTACK_TARGETS['macos-safari'],
      mode: 'inject-branch',
      probeUrl: INJECT_HOST_URL,
      payload: { chunks: ['chunkA', 'chunkB'] },
      timeoutMs: 5000,
      pollIntervalMs: 10,
      fetchImpl: mockFetch,
    });
    assert.equal(run.passed, true);
    assert.equal(run.sessionDeleted, true, 'Successful WebDriver session must always DELETE /session/:id');
    assert.equal(calls.some((c) => c.method === 'POST' && c.url.endsWith('/url') && c.body.url === INJECT_HOST_URL), true);
    assert.equal(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/session/sess-ok-1')), true);
  }

  // Error path: mid-session HTTP 500 leaking Basic auth -> must STILL DELETE /session/:id & redact secrets!
  {
    let deleted = false;
    const mockFailFetch = async (url, init = {}) => {
      if (url.endsWith('/session') && init.method === 'POST') {
        return { ok: true, status: 200, async text() { return JSON.stringify({ value: { sessionId: 'sess-err-2' } }); } };
      }
      if (url.endsWith('/session/sess-err-2/url')) {
        return { ok: false, status: 500, async text() { return JSON.stringify({ value: { message: `Proxy boom ${fakeBasic}` } }); } };
      }
      if (url.endsWith('/session/sess-err-2') && init.method === 'DELETE') {
        deleted = true;
        return { ok: true, status: 200, async text() { return JSON.stringify({ value: null }); } };
      }
      return { ok: false, status: 404, async text() { return 'not found'; } };
    };

    const run = await runWebDriverSession({
      hubUrl: 'https://mock-hub.local/wd/hub',
      authHeader: fakeBasic,
      target: BROWSERSTACK_TARGETS['ios-safari'],
      mode: 'inject-branch',
      probeUrl: INJECT_HOST_URL,
      payload: { chunks: ['chunkA'] },
      timeoutMs: 5000,
      pollIntervalMs: 10,
      fetchImpl: mockFailFetch,
    });
    assert.equal(run.passed, false);
    assert.equal(deleted, true, 'Failing WebDriver session MUST still DELETE /session/:id in finally');
    assert.equal(run.sessionDeleted, true);
    assert.equal(run.sessionError.includes(fakeBasic), false, 'Session error must never leak Basic Auth credentials');
    assert.ok(run.sessionError.includes('[REDACTED]'));
  }
});
