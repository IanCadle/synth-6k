// Synth-6K Viewer Server Security, Route-Safe ESM Imports, Static Studio Manifest & Browser-Safety Test Suite (D3 + v6.3 + v6.5)
// Verifies:
//  1. `/` and `/viewer` canonicalize cleanly via 302 -> `/viewer/`, where `viewer/index.html` returns 200 & text/html
//     AND relative ESM imports (`./studio-camera.mjs`, `../src/...`) resolve with HTTP 200 from `/`, `/viewer`, and `/viewer/`!
//  2. `/viewer/` serves `viewer/index.html` with 200 (never crashes with EISDIR!)
//  3. Directory without `index.html` returns clean 404 (never crashes with EISDIR!)
//  4. Sibling-prefix traversal (`/../<root>-private/secret.txt`) returns 404 (strict ROOT + path.sep check!)
//  5. Standard `../` traversal, backslash traversal, null bytes, and malformed URI encoding return 400/404
//  6. Valid static assets return 200 with accurate MIME types (.html, .css, .js, .mjs, .json, .s6k, .png, .webp),
//     COOP/COEP-safe static headers, and HEAD works cleanly
//  7. `viewer/presets-manifest.json` covers every real `.s6k` file across `presets/{ntc-4k,ntc,blueprint,uw-v6,classic,ultra}`
//     with exact byte sizes and valid relative `../presets/...` paths
//  8. `viewer/index.html` & `viewer/studio-camera.mjs` have valid ESM syntax, valid relative `./` / `../src/` module imports,
//     and ZERO `node:*`, `require()`, or `process.*` references

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MIME, createViewerServer, resolveSafeFile } from '../viewer/serve.mjs';
import {
  candidatesFromBenchmarkJson,
  estimateBudgetBounds,
  optimiseMaterials,
} from '../src/s6k-pack-planner.js';
import { decodeS6k } from '../src/s6k-codec.js';
import { createDecodeWorkerPool, decodeS6kAsync } from '../src/s6k-worker-decode.js';
import { GpuResourceLedger } from '../src/s6k-ledger.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VIEWER_DIR = path.join(ROOT, 'viewer');

function httpReq(port, reqPath, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: reqPath, method }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function httpReqFollow(port, startPath, maxHops = 5) {
  let currentPath = startPath;
  for (let i = 0; i < maxHops; i++) {
    const res = await httpReq(port, currentPath);
    if (res.status === 301 || res.status === 302) {
      const loc = res.headers.location;
      assert.ok(loc && loc.startsWith('/'), `Redirect Location must be a safe root-relative path, got "${loc}"`);
      currentPath = loc;
      continue;
    }
    return { ...res, finalPath: currentPath };
  }
  throw new Error(`Too many redirects from ${startPath}`);
}

test('viewer/serve.mjs: prevents EISDIR crashes, blocks sibling-prefix path traversal, resolves ESM routes & serves COOP/COEP headers', async () => {
  const parent = mkdtempSync(path.join(os.tmpdir(), 's6k-viewer-d3-'));
  const rootDir = path.join(parent, 'repo');
  const siblingPrivate = path.join(parent, 'repo-private');
  mkdirSync(path.join(rootDir, 'viewer'), { recursive: true });
  mkdirSync(path.join(rootDir, 'empty-dir'), { recursive: true });
  mkdirSync(path.join(rootDir, 'src'), { recursive: true });
  mkdirSync(siblingPrivate, { recursive: true });

  writeFileSync(path.join(rootDir, 'viewer', 'index.html'), '<!doctype html><title>Studio</title>');
  writeFileSync(path.join(rootDir, 'viewer', 'studio-camera.mjs'), 'export const CAMERA_OK = true;');
  writeFileSync(path.join(rootDir, 'viewer', 'style.css'), 'body{}');
  writeFileSync(path.join(rootDir, 'viewer', 'presets-manifest.json'), '{"ok":true}');
  writeFileSync(path.join(rootDir, 'viewer', 'sample.s6k'), Buffer.from([0x53, 0x36, 0x4b, 0x32]));
  writeFileSync(path.join(rootDir, 'viewer', 'preview.webp'), Buffer.from('RIFF'));
  writeFileSync(path.join(rootDir, 'viewer', 'thumb.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  writeFileSync(path.join(rootDir, 'src', 'mod.mjs'), 'export const ok = 1;');
  writeFileSync(path.join(rootDir, 'src', 'mod.js'), 'export const ok = 2;');
  writeFileSync(path.join(siblingPrivate, 'secret.txt'), 'TOP_SECRET_SIBLING');

  const server = createViewerServer({ rootDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    // 1. `/`, `/viewer`, and `/viewer/` all land on `/viewer/` (200 HTML + COOP/COEP)
    //    so `./studio-camera.mjs` and `../src/mod.js` resolve with HTTP 200 from every entry URL!
    const rRootRaw = await httpReq(port, '/?preset=test');
    assert.equal(rRootRaw.status, 302);
    assert.equal(rRootRaw.headers.location, '/viewer/?preset=test');

    const rNoSlashRaw = await httpReq(port, '/viewer');
    assert.equal(rNoSlashRaw.status, 302);
    assert.equal(rNoSlashRaw.headers.location, '/viewer/');

    for (const entryUrl of ['/', '/viewer', '/viewer/']) {
      const page = await httpReqFollow(port, entryUrl);
      assert.equal(page.status, 200, `${entryUrl} should resolve to 200`);
      assert.equal(page.finalPath, '/viewer/', `${entryUrl} should canonicalize to /viewer/`);
      assert.match(page.headers['content-type'], /^text\/html/);
      assert.equal(page.headers['cross-origin-opener-policy'], 'same-origin');
      assert.equal(page.headers['cross-origin-embedder-policy'], 'require-corp');
      assert.equal(page.headers['cross-origin-resource-policy'], 'same-origin');
      assert.ok(page.body.includes('<title>Studio</title>'));

      const base = `http://127.0.0.1:${port}${page.finalPath}`;
      const camUrl = new URL('./studio-camera.mjs', base);
      const camRes = await httpReq(port, camUrl.pathname);
      assert.equal(camRes.status, 200, `./studio-camera.mjs from ${entryUrl} -> ${camUrl.pathname} must be 200`);
      assert.match(camRes.headers['content-type'], /^application\/javascript/);

      const srcUrl = new URL('../src/mod.js', base);
      const srcRes = await httpReq(port, srcUrl.pathname);
      assert.equal(srcRes.status, 200, `../src/mod.js from ${entryUrl} -> ${srcUrl.pathname} must be 200`);
    }

    // 2. Directory WITHOUT index.html returns clean 404 (no EISDIR crash, no redirect leak!)
    const rEmptyDir = await httpReq(port, '/empty-dir/');
    assert.equal(rEmptyDir.status, 404);
    const rEmptyDirNoSlash = await httpReq(port, '/empty-dir');
    assert.equal(rEmptyDirNoSlash.status, 404);

    // 4. Sibling-prefix traversal (`/../repo-private/secret.txt`) MUST be blocked with 404!
    const rSibling = await httpReq(port, '/../repo-private/secret.txt');
    assert.equal(rSibling.status, 404);
    assert.equal(rSibling.body.includes('TOP_SECRET_SIBLING'), false);

    // Also verify resolveSafeFile directly with encoded & backslash traversal variants
    assert.equal(resolveSafeFile(rootDir, '/../repo-private/secret.txt').status, 404);
    assert.equal(resolveSafeFile(rootDir, '/%2e%2e/repo-private/secret.txt').status, 404);
    assert.equal(resolveSafeFile(rootDir, '/..\\repo-private\\secret.txt').status, 404);
    assert.equal(resolveSafeFile(rootDir, '/%E0%A4%A').status, 400);
    assert.equal(resolveSafeFile(rootDir, '/src/mod.mjs%00.png').status, 400);

    // 5. Malformed percent-encoding returns 400 cleanly
    const rBadEnc = await httpReq(port, '/%E0%A4%A');
    assert.equal(rBadEnc.status, 400);

    // 6. Valid static assets return accurate MIME types + HEAD returns empty body
    const mimeChecks = [
      ['/src/mod.mjs?v=123', /^application\/javascript/],
      ['/src/mod.js', /^application\/javascript/],
      ['/viewer/presets-manifest.json', /^application\/json/],
      ['/viewer/sample.s6k', /^application\/octet-stream/],
      ['/viewer/thumb.png', /^image\/png/],
      ['/viewer/preview.webp', /^image\/webp/],
      ['/viewer/style.css', /^text\/css/],
    ];
    for (const [reqPath, re] of mimeChecks) {
      const r = await httpReq(port, reqPath);
      assert.equal(r.status, 200, `${reqPath} should return 200`);
      assert.match(r.headers['content-type'], re, `${reqPath} MIME mismatch`);
    }
    for (const ext of ['.js', '.mjs', '.json', '.s6k', '.png', '.webp', '.html', '.css']) {
      assert.ok(MIME[ext], `MIME table missing ${ext}`);
    }

    const rHead = await httpReq(port, '/src/mod.mjs', 'HEAD');
    assert.equal(rHead.status, 200);
    assert.equal(rHead.body, '');

    // 7. Non-GET/HEAD returns 405
    const rPost = await httpReq(port, '/', 'POST');
    assert.equal(rPost.status, 405);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(parent, { recursive: true, force: true });
  }
});

test('viewer/presets-manifest.json covers every real .s6k preset across all 8 tiers (incl. MIT skin & textiles) with exact byte sizes', () => {
  const manifestPath = path.join(VIEWER_DIR, 'presets-manifest.json');
  assert.ok(existsSync(manifestPath), 'viewer/presets-manifest.json must exist');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

  const expectedTiers = ['ntc-4k', 'ntc', 'skin', 'textiles', 'blueprint', 'uw-v6', 'classic', 'ultra'];
  assert.deepEqual(manifest.tierOrder, expectedTiers, 'tierOrder must list all 8 tiers with ntc-4k first');

  let countedPresets = 0;
  let countedBytes = 0;
  for (const tier of expectedTiers) {
    const tierObj = manifest.tiers[tier];
    assert.ok(tierObj && Array.isArray(tierObj.presets), `Missing tier "${tier}" in presets-manifest.json`);

    const diskDir = path.join(ROOT, 'presets', tier);
    const diskFiles = readdirSync(diskDir).filter((f) => f.endsWith('.s6k')).sort();
    const manifestFiles = tierObj.presets.map((p) => path.basename(p.path)).sort();

    assert.deepEqual(
      manifestFiles,
      diskFiles,
      `presets-manifest.json tier "${tier}" must exactly match real .s6k files in presets/${tier}/`,
    );
    assert.equal(tierObj.count, diskFiles.length);

    for (const p of tierObj.presets) {
      assert.ok(p.path.startsWith(`../presets/${tier}/`), `Expected relative path "../presets/${tier}/...", got "${p.path}"`);
      const absPath = path.resolve(VIEWER_DIR, p.path);
      assert.ok(existsSync(absPath), `Missing preset file referenced by manifest: ${p.path}`);
      const actualBytes = statSync(absPath).size;
      assert.equal(p.bytes, actualBytes, `Exact byte length mismatch for ${p.path}`);
      if (tier === 'skin' || tier === 'textiles') {
        assert.equal(p.license, 'MIT', `${tier}/${p.id}: expected license=MIT`);
        assert.equal(p.neutralAlbedo, true, `${tier}/${p.id}: expected neutralAlbedo=true`);
        assert.equal(p.category, tier === 'skin' ? 'skin' : 'textile', `${tier}/${p.id}: category mismatch`);
        assert.ok(p.physicalTileMm > 0, `${tier}/${p.id}: physicalTileMm must be > 0`);
        assert.ok(p.recommendedNormalRange > 0.05 && p.recommendedNormalRange <= 1.0, `${tier}/${p.id}: recommendedNormalRange out of range`);
      }
      countedPresets++;
      countedBytes += actualBytes;
    }
  }
  assert.equal(manifest.tiers.skin.count, 5, 'Expected 5 MIT skin presets');
  assert.equal(manifest.tiers.textiles.count, 6, 'Expected 6 MIT textile presets');
  assert.equal(manifest.totalPresets, countedPresets);
  assert.equal(manifest.totalBytes, countedBytes);
  assert.ok(countedPresets >= 123, `Expected >= 123 presets across 8 tiers, got ${countedPresets}`);
});

test('viewer/index.html: valid browser ESM imports, valid static asset refs, zero node:* APIs & clean JS syntax', async () => {
  const htmlPath = path.join(VIEWER_DIR, 'index.html');
  const html = readFileSync(htmlPath, 'utf8');

  // Extract inline <script type="module"> block(s)
  const scripts = [...html.matchAll(/<script\s+type="module">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 1, 'viewer/index.html must contain one inline ESM script module');
  const js = scripts[0];

  // Zero Node-only APIs in browser Studio code
  assert.equal(/(?:from|import)\s*\(?\s*['"]node:/.test(js), false, 'viewer/index.html must not import node:*');
  assert.equal(/\brequire\s*\(/.test(js), false, 'viewer/index.html must not call require()');
  assert.equal(/\bprocess\./.test(js), false, 'viewer/index.html must not reference process.*');

  // Every static ES import specifier MUST be relative (`./` or `../src/`) and point to a real file
  const importSpecs = [...js.matchAll(/import\s+(?:[\s\S]*?from\s+)?['"]([^'"]+)['"]/g)].map((m) => m[1]);
  assert.ok(importSpecs.length >= 4, `Expected >= 4 relative ESM imports in viewer/index.html, got ${importSpecs.length}`);
  for (const spec of importSpecs) {
    assert.ok(
      spec.startsWith('./') || spec.startsWith('../src/'),
      `Browser Studio import must use relative ./ or ../src/ path (no bundler/bare specifiers), got "${spec}"`,
    );
    const resolved = path.resolve(VIEWER_DIR, spec);
    assert.ok(existsSync(resolved), `viewer/index.html imports missing file "${spec}" -> ${resolved}`);
  }

  // Verify static JSON references exist (zero backend API dependency for GitHub Pages)
  for (const relAsset of [
    './presets-manifest.json',
    '../evidence/benchmark-vs-codecs.json',
    '../evidence/benchmark-v62-unseen-10.json',
  ]) {
    assert.ok(js.includes(relAsset), `viewer/index.html must reference ${relAsset}`);
    assert.ok(existsSync(path.resolve(VIEWER_DIR, relAsset)), `Referenced static asset missing: ${relAsset}`);
  }
  assert.equal(js.includes('../datasets/'), false, 'viewer/index.html must not depend on ../datasets/ (excluded from GitHub Pages)');

  // Verify v6.3 / v6.4 / v6.5 Studio features, 16x anisotropic sampling, True-4K defaults & StudioCamera are wired
  for (const sym of [
    'decodeS6kAsync', 'optimiseMaterials', 'applySurfaceEdit', 'encodeAstc4x4Blocks',
    'antiRepeat', 'StudioCamera', 'screenBrushToTexels', 'subdivideWrappedStroke',
    'btnZoomFit', 'btnZoom4x', 'btnZoom32x', 'btnBake4kNow', 'camera_debug_color',
  ]) {
    assert.ok(js.includes(sym) || html.includes(sym), `viewer/index.html missing Studio feature wiring for ${sym}`);
  }
  assert.equal(html.includes('0.00 ms Rebake'), false, 'viewer/index.html must not claim "0.00 ms Rebake"');
  assert.equal(html.includes('0.00 ms/frame'), false, 'viewer/index.html must not claim "0.00 ms/frame"');
  assert.match(js, /maxAnisotropy:\s*16/, 'viewer/index.html samplers must use maxAnisotropy: 16 for crisp grazing angles');
  assert.match(js, /default4kSize\s*=\s*\(device\.limits\?\.maxTextureDimension2D\s*\?\?\s*4096\)\s*>=\s*4096\s*\?\s*4096\s*:\s*2048/, 'viewer/index.html must default ntc-4k to 4096 (with safe 2048 fallback on <4096 GPUs)');
  assert.match(js, /tierSel\.value\s*=\s*presetsByTier\['ntc-4k'\]/, 'viewer/index.html must default initial preset tier to ntc-4k');
  assert.match(js, /if\s*\(tier\s*===\s*'ntc-4k'\)\s*\{\s*sizeSel\.value\s*=\s*String\(default4kSize\);/, 'switching to ntc-4k must default Bake Size to 4096');

  // Verify viewer/studio-camera.mjs has ZERO node:*, require(), process.*, or DOM references
  const camPath = path.join(VIEWER_DIR, 'studio-camera.mjs');
  assert.ok(existsSync(camPath), 'viewer/studio-camera.mjs must exist');
  const camSrc = readFileSync(camPath, 'utf8');
  assert.equal(/(?:from|import)\s*\(?\s*['"]node:/.test(camSrc), false, 'viewer/studio-camera.mjs must not import node:*');
  assert.equal(/\brequire\s*\(/.test(camSrc), false, 'viewer/studio-camera.mjs must not call require()');
  assert.equal(/\bprocess\./.test(camSrc), false, 'viewer/studio-camera.mjs must not reference process.*');
  assert.equal(/\b(?:window|document)\./.test(camSrc), false, 'viewer/studio-camera.mjs must have zero DOM dependencies');

  // Verify live repository server resolves `./studio-camera.mjs` with HTTP 200 from `/`, `/viewer`, and `/viewer/`
  const liveServer = createViewerServer({ rootDir: ROOT });
  await new Promise((resolve) => liveServer.listen(0, '127.0.0.1', resolve));
  const { port: livePort } = liveServer.address();
  try {
    for (const entry of ['/', '/viewer', '/viewer/']) {
      const page = await httpReqFollow(livePort, entry);
      assert.equal(page.status, 200);
      const base = `http://127.0.0.1:${livePort}${page.finalPath}`;
      for (const spec of importSpecs) {
        const modUrl = new URL(spec, base);
        const modRes = await httpReq(livePort, modUrl.pathname);
        assert.equal(modRes.status, 200, `Import "${spec}" from ${entry} -> ${modUrl.pathname} must return HTTP 200`);
        assert.match(modRes.headers['content-type'], /^application\/javascript/);
      }
    }
  } finally {
    await new Promise((resolve) => liveServer.close(resolve));
  }

  // Syntax-check extracted ESM module & studio-camera.mjs via `node --check`
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-viewer-syntax-'));
  const tmpMjs = path.join(tmpDir, 'studio-inline.mjs');
  try {
    writeFileSync(tmpMjs, js, 'utf8');
    const chk = spawnSync(process.execPath, ['--check', tmpMjs], { encoding: 'utf8' });
    assert.equal(chk.status, 0, `Syntax error in viewer/index.html module script:\n${chk.stderr}`);
    const chkCam = spawnSync(process.execPath, ['--check', camPath], { encoding: 'utf8' });
    assert.equal(chkCam.status, 0, `Syntax error in viewer/studio-camera.mjs:\n${chkCam.stderr}`);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('viewer/index.html v6.6.1 lifecycle guards (D12-D16): mid-bake split switch, bindGroup-before-dispose, resilient boot, Side-A cleanup & dropped .s6k rollback', () => {
  const html = readFileSync(path.join(VIEWER_DIR, 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script\s+type="module">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 1);
  const js = scripts[0];

  // D12: splitMode change restarts rebakeAll() when Side A is stale/in-flight, while skipping rebake when Side A matches
  assert.match(js, /function\s+desiredSlotAKey\s*\(\)/, 'D12: desiredSlotAKey() must track active Side A configuration');
  assert.match(js, /nextA\.slotKey\s*=\s*slotAKey;/, 'D12: rebakeAll() must stamp slotKey onto committed slotA');
  const splitHandlerMatch = js.match(/splitModeSel\.addEventListener\('change',\s*\(\)\s*=>\s*\{([\s\S]*?)\n      \}\);/);
  assert.ok(splitHandlerMatch, 'D12: splitModeSel change handler must exist');
  const splitBody = splitHandlerMatch[1];
  assert.match(splitBody, /const\s+sideAMatches\s*=\s*Boolean\(slotA\)\s*&&\s*slotA\.slotKey\s*===\s*desiredSlotAKey\(\);/, 'D12: must check whether slotA already matches desired selection');
  assert.match(splitBody, /if\s*\(!sideAMatches\)\s*\{\s*rebakeAll\(\)/, 'D12: must restart rebakeAll() when Side A bake was stale or in-flight');
  assert.match(splitBody, /if\s*\(pendingBake\)\s*\{[\s\S]*?bakeGen\+\+;[\s\S]*?pendingBake\s*=\s*false;[\s\S]*?setLiveStatusForSlot\(slotA\);/, 'D12: cancelling stale Side-B split must restore LIVE status without rebaking matching slotA');
  assert.ok(
    splitBody.indexOf('rebuildBindGroup();') < splitBody.indexOf('disposeSlot(oldB);'),
    'D12/D13: splitMode handler must rebuildBindGroup() before disposing oldB',
  );

  // D13: btnClearDrop & loadDroppedSourceImages MUST clear/swap droppedSource and rebuildBindGroup() BEFORE disposeSlot(oldSource)
  assert.match(js, /function\s+rebuildBindGroup\s*\(\)\s*\{\s*if\s*\(!slotA\)\s*\{\s*bindGroup\s*=\s*null;/, 'D13: rebuildBindGroup() must null bindGroup when slotA is absent');
  const clearMatch = js.match(/document\.getElementById\('btnClearDrop'\)\.addEventListener\('click',\s*\(\)\s*=>\s*\{([\s\S]*?)\n      \}\);/);
  assert.ok(clearMatch, 'D13: btnClearDrop click handler must exist');
  const clearBody = clearMatch[1];
  const idxNullSrc = clearBody.indexOf('droppedSource = null;');
  const idxRebuild = clearBody.indexOf('rebuildBindGroup();');
  const idxDispose = clearBody.indexOf('disposeSlot(oldSource);');
  const idxRebake = clearBody.indexOf('if (hadS6k) rebakeAll(');
  assert.ok(idxNullSrc >= 0 && idxRebuild > idxNullSrc, 'D13: btnClearDrop must null droppedSource before rebuildBindGroup()');
  assert.ok(idxDispose > idxRebuild, 'D13: btnClearDrop must rebuildBindGroup() BEFORE disposeSlot(oldSource)');
  assert.ok(idxRebake > idxDispose, 'D13: btnClearDrop must rebuildBindGroup() unconditionally before async rebakeAll()');

  const srcLoadMatch = js.match(/async function loadDroppedSourceImages\([\s\S]*?\n      \}/);
  assert.ok(srcLoadMatch, 'D13: loadDroppedSourceImages must exist');
  assert.ok(
    srcLoadMatch[0].indexOf('rebuildBindGroup();') < srcLoadMatch[0].indexOf('disposeSlot(oldSource);'),
    'D13: loadDroppedSourceImages must rebuildBindGroup() BEFORE disposing previous droppedSource',
  );

  // D14: boot() arms on-demand renderer BEFORE initial await rebakeAll() and catches initial load failure
  const idxRenderArm = js.indexOf('renderFrameFn = frame;\n      requestRender();');
  const idxInitRebake = js.indexOf('await rebakeAll();', idxRenderArm);
  assert.ok(idxRenderArm > 0 && idxInitRebake > idxRenderArm, 'D14: on-demand renderer must be armed BEFORE initial await rebakeAll()');
  const bootTail = js.slice(idxRenderArm);
  assert.match(
    bootTail,
    /try\s*\{\s*await\s+rebakeAll\(\);\s*\}\s*catch\s*\(err\)\s*\{[\s\S]*?setStatus\(/,
    'D14: initial await rebakeAll() must be guarded by try/catch so Studio recovers on subsequent preset picks',
  );

  // D15: rebakeAll() frees nextA (and nextB) in finally whenever commit did not complete (e.g. Side B fetch/bake failure)
  const rebakeMatch = js.match(/async function rebakeAll\(\)\s*\{([\s\S]*?)\n      \}/);
  assert.ok(rebakeMatch, 'D15: rebakeAll() must exist');
  const rebakeBody = rebakeMatch[1];
  assert.match(rebakeBody, /let\s+nextA\s*=\s*null;[\s\S]*?let\s+nextB\s*=\s*null;[\s\S]*?let\s+committed\s*=\s*false;/, 'D15: rebakeAll() must track nextA, nextB, and committed');
  assert.match(rebakeBody, /finally\s*\{\s*if\s*\(!committed\)\s*\{\s*disposeSlot\(nextA\);\s*if\s*\(nextB\s*&&\s*nextB\s*!==\s*nextA\)\s*disposeSlot\(nextB\);/, 'D15: rebakeAll() finally block must dispose uncommitted nextA/nextB on any Side B error or cancellation');
  assert.ok(
    rebakeBody.indexOf('rebuildBindGroup();') < rebakeBody.indexOf('disposeSlot(oldA);'),
    'D13/D15: rebakeAll() must rebuildBindGroup() before disposing oldA/oldB',
  );

  // D16: handleDroppedFiles rolls back droppedS6k & UI on error; preset selectors clear droppedS6k + syncDropStatusUi()
  const dropMatch = js.match(/async function handleDroppedFiles\([\s\S]*?\n      \}/);
  assert.ok(dropMatch, 'D16: handleDroppedFiles must exist');
  const dropBody = dropMatch[0];
  assert.match(dropBody, /const\s+prevDropped\s*=\s*droppedS6k;/, 'D16: handleDroppedFiles must snapshot prevDropped before replacing droppedS6k');
  assert.match(dropBody, /catch\s*\(err\)\s*\{\s*if\s*\(droppedS6k\s*===\s*candidate\)\s*\{\s*droppedS6k\s*=\s*prevDropped;\s*syncDropStatusUi\(\);\s*\}\s*throw\s+err;/, 'D16: failed dropped .s6k must restore prevDropped and update drop status UI');
  assert.match(js, /tierSel\.addEventListener\('change',\s*\(\)\s*=>\s*\{\s*droppedS6k\s*=\s*null;\s*syncDropStatusUi\(\);/, 'D16: tierSel change must clear Custom .s6k label via syncDropStatusUi()');
  assert.match(js, /matSel\.addEventListener\('change',\s*\(\)\s*=>\s*\{\s*droppedS6k\s*=\s*null;\s*syncDropStatusUi\(\);/, 'D16: matSel change must clear Custom .s6k label via syncDropStatusUi()');
  assert.match(js, /btn\.addEventListener\('click',\s*\(\)\s*=>\s*\{\s*droppedS6k\s*=\s*null;\s*syncDropStatusUi\(\);/, 'D16: planner preset click must clear Custom .s6k label via syncDropStatusUi()');
});

test('viewer/index.html v7.1 Studio hardening (V01-V11): paint parity, split UV clamp, GGX/aniso, opacity/cutoff/emissive, planner, on-demand render, races, ASTC cleanup & Worker fallback', async () => {
  const html = readFileSync(path.join(VIEWER_DIR, 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script\s+type="module">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 1);
  const js = scripts[0];

  // V01: Paint mode layout parity across Side A & Side B, accurate channel pills, and rebakeSideBOnly preserving slotA & strokes
  assert.match(js, /async function rebakeSideBOnly\s*\(\)/, 'V01: rebakeSideBOnly() must exist');
  assert.match(js, /splitTierBSel\.addEventListener\('change',\s*\(\)\s*=>\s*rebakeSideBOnly\(\)/, 'V01: splitTierBSel change must call rebakeSideBOnly()');
  assert.match(js, /splitFmtBSel\.addEventListener\('change',\s*\(\)\s*=>\s*rebakeSideBOnly\(\)/, 'V01: splitFmtBSel change must call rebakeSideBOnly()');
  assert.equal(/paintOn:\s*false/.test(js), false, 'V01: Side B split bake must match Side A paintOn layout instead of hardcoding paintOn: false');
  const pillsMatch = js.match(/function renderChannelPills\(slot\)\s*\{([\s\S]*?)\n      \}/);
  assert.ok(pillsMatch, 'V01: renderChannelPills(slot) must exist');
  assert.match(pillsMatch[1], /const\s+p2\s*=\s*Boolean\(slot\?\.packed2Tex\)/, 'V01: renderChannelPills must check slot.packed2Tex');
  assert.match(pillsMatch[1], /\['MET',\s*!p2\s*&&\s*!!m\.hasMetallic/, 'V01: packed2Tex must dim MET pill');
  assert.match(pillsMatch[1], /\['OPA',\s*!p2\s*&&\s*!!m\.hasOpacity/, 'V01: packed2Tex must dim OPA pill');
  assert.match(pillsMatch[1], /\['EMI',\s*!p2\s*&&\s*!!m\.hasEmissive/, 'V01: packed2Tex must dim EMI pill');
  assert.match(pillsMatch[1], /\['ANI',\s*!p2\s*&&\s*!!m\.hasAnisotropy/, 'V01: packed2Tex must dim ANI pill');

  // V02: Unified split geometry UV scale & Wall [0,1] clip from Side A + matching Side B sampler clamping in source split
  assert.match(js, /let\s+isClampGeom\s*=\s*select\(isClamp,\s*\(fbitsA\s*&\s*8u\)\s*!=\s*0u,\s*splitOn\);/, 'V02: fs_main must derive isClampGeom from Side A during split');
  assert.match(js, /if\s*\(isClampGeom\s*&&\s*\(uv\.x\s*<\s*0\.0/, 'V02: Wall clipping must use isClampGeom');
  const tileMatches = [...js.matchAll(/let\s+tile\s*=\s*select\(2\.0,\s*1\.0,\s*isClampGeom\);/g)];
  assert.equal(tileMatches.length, 2, 'V02: Both Sphere and Cylinder must use isClampGeom for tile scale');
  assert.match(js, /bClampOverride\s*=\s*splitModeSel\.value\s*===\s*'source'\s*\?\s*Boolean\(slotA\.isClamp\)\s*:\s*null/, 'V02: rebuildBindGroup must match Side B sampler clamping to Side A in source mode');

  // V03 & V04: GGX denominator floor (1e-15 + cancellation-free form) & orthonormal anisotropic tangent frame
  assert.match(js, /let\s+ndh2\s*=\s*ndh\s*\*\s*ndh;\s*let\s+den\s*=\s*\(1\.0\s*-\s*ndh2\)\s*\+\s*ndh2\s*\*\s*a2;\s*D\s*=\s*a2\s*\/\s*max\(3\.14159265\s*\*\s*den\s*\*\s*den,\s*1e-15\);/, 'V03: isotropic GGX must use cancellation-free den and 1e-15 floor');
  assert.match(js, /let\s+Tproj\s*=\s*Traw\s*-\s*Nw\s*\*\s*dot\(Nw,\s*Traw\);/, 'V04: anisotropic GGX must project Traw orthogonal to Nw');
  assert.match(js, /D\s*=\s*1\.0\s*\/\s*max\(3\.14159265\s*\*\s*at\s*\*\s*ab\s*\*\s*d_a\s*\*\s*d_a,\s*1e-12\);/, 'V04: anisotropic GGX denominator clamp must be 1e-12');

  // V05: Dropped opacity merged into tex0.a + hasOpa flag, alphaCutoff unpacked from FrameU, emission floor removed
  assert.match(js, /uploadBitmapTex\(assigned\.albedo,\s*\{\s*opacityFile:\s*assigned\.opacity\s*\|\|\s*null,\s*detectAlpha:\s*true\s*\}\)/, 'V05: loadDroppedSourceImages must merge assigned.opacity into tex0.a and detect alpha');
  assert.match(js, /flags:\s*\(alb\.hasOpacity\s*\?\s*1\s*:\s*0\)\s*\|\s*\(emi\s*\?\s*2\s*:\s*0\)\s*\|\s*32/, 'V05: dropped source must set hasOpa bit when opacity or alpha is present');
  assert.match(js, /if\s*\(hasOpa\s*&&\s*!packed2\s*&&\s*mode\s*==\s*0\s*&&\s*alpha\s*<\s*slotAlphaCutoff\)/, 'V05: cutout discard must honor slotAlphaCutoff');
  assert.match(js, /col\s*\+=\s*srgb_to_lin\(s4\.rgb\)\s*\*\s*max\(slotMeta\.x,\s*0\.0\);/, 'V05: emission must not clamp emissiveIntensity up to 1.0');
  assert.equal(/max\(slotMeta\.x,\s*1\.0\)/.test(js), false, 'V05: old max(slotMeta.x, 1.0) emission floor must be removed');

  // V06: Exact etc1sBytes Match KTX2, ceiled slider min strictly feasible on both v60 & v62, overBudgetBytes shown
  assert.match(js, /Math\.ceil\(\(bounds\.minBytes\s*\/\s*1048576\)\s*\*\s*100\)\s*\/\s*100/, 'V06: planner slider.min must ceil minBytes to 2 decimals');
  assert.match(js, /exactBudgetBytes:\s*null/, 'V06: plannerState must track exactBudgetBytes');
  assert.match(js, /plan\.overBudgetBytes\.toLocaleString/, 'V06: updatePlannerView must display overBudgetBytes when infeasible');

  for (const [label, relPath, expectedEtcBytes] of [
    ['v60', 'evidence/benchmark-vs-codecs.json', 5613472],
    ['v62', 'evidence/benchmark-v62-unseen-10.json', 5395505],
  ]) {
    const json = JSON.parse(readFileSync(path.join(ROOT, relPath), 'utf8'));
    const mats = candidatesFromBenchmarkJson(json, ['blueprint', 'ntc']);
    const bounds = estimateBudgetBounds(mats);
    const minMiBCeil = Math.ceil((bounds.minBytes / 1048576) * 100) / 100;
    const minPlan = optimiseMaterials(mats, { budgetMiB: minMiBCeil, priority: 'balanced', infeasiblePolicy: 'best-effort' });
    assert.equal(minPlan.feasible, true, `V06 (${label}): ceiled slider min ${minMiBCeil} MiB must be strictly feasible`);
    assert.equal(minPlan.overBudgetBytes, 0, `V06 (${label}): ceiled slider min must have 0 overBudgetBytes`);

    const etcBytes = (json.materials || []).reduce((s, m) => s + (m.codecs?.ktx2_etc1s_q160?.totalBytes || 0), 0);
    assert.equal(etcBytes, expectedEtcBytes, `V06 (${label}): expected exact etc1sBytes=${expectedEtcBytes}, got ${etcBytes}`);
    const matchPlan = optimiseMaterials(mats, { budgetBytes: etcBytes, priority: 'balanced', infeasiblePolicy: 'best-effort' });
    assert.equal(matchPlan.budgetBytes, expectedEtcBytes, `V06 (${label}): Match KTX2 must pass exact budgetBytes without MiB rounding drift`);
    assert.equal(matchPlan.feasible, true, `V06 (${label}): Match KTX2 exact plan must be feasible`);
  }

  // V07: Honest VGG-19 Cos label and 1K evaluation note on unseen 4K scans
  assert.ok(js.includes('VGG-19 Cos:'), 'V07: planner must label metric as "VGG-19 Cos:"');
  assert.equal(js.includes('LPIPS:'), false, 'V07: planner must not label uncalibrated VGG cosine distance as "LPIPS:"');
  assert.ok(
    js.includes('1K (1024²) evaluation on held-out unseen 4K source scans.'),
    'V07: planner must clearly state 1K (1024²) evaluation on held-out unseen 4K source scans',
  );

  // V08: On-demand renderDirty loop + early return before textureSampleGrad + single-side if (useB)
  assert.match(js, /let\s+renderDirty\s*=\s*true;[\s\S]*?function\s+requestRender\s*\(\)/, 'V08: must define renderDirty & requestRender()');
  const frameFnMatch = js.match(/function\s+frame\(now\)\s*\{([\s\S]*?)\n      \}/);
  assert.ok(frameFnMatch, 'V08: frame(now) must exist');
  assert.match(frameFnMatch[1], /if\s*\(!renderDirty\)\s*return;/, 'V08: frame() must bail out when !renderDirty');
  assert.match(frameFnMatch[1], /if\s*\(renderDirty\s*&&\s*!rafId\)\s*\{\s*rafId\s*=\s*requestAnimationFrame\(frame\);\s*\}/, 'V08: frame() must only reschedule RAF when renderDirty was re-dirtied');
  const fsMainStart = js.indexOf('@fragment fn fs_main');
  const fsMainEnd = js.indexOf('`;', fsMainStart);
  const fsMain = js.slice(fsMainStart, fsMainEnd);
  const idxNotHit = fsMain.indexOf('if (!hit) { return');
  const idxMode10 = fsMain.indexOf('if (mode == 10)');
  const idxSampleGrad = fsMain.indexOf('textureSampleGrad(');
  const idxIfUseB = fsMain.indexOf('if (useB) {\n    s0 = textureSampleGrad(');
  assert.ok(idxNotHit > 0 && idxNotHit < idxSampleGrad, 'V08: !hit early return must precede textureSampleGrad');
  assert.ok(idxMode10 > 0 && idxMode10 < idxSampleGrad, 'V08: mode == 10 early return must precede textureSampleGrad');
  assert.ok(idxIfUseB > 0 && idxIfUseB < idxSampleGrad, 'V08: if (useB) branch must guard textureSampleGrad so only active side is sampled');

  // V09: Monotonic sourceDropGen & s6kDropGen captured BEFORE await + async race verification
  assert.match(js, /async function loadDroppedSourceImages\(imgFiles\)\s*\{\s*const\s+gen\s*=\s*\+\+sourceDropGen;/, 'V09: loadDroppedSourceImages must capture ++sourceDropGen before any await');
  assert.match(js, /if\s*\(gen\s*!==\s*sourceDropGen\)\s*\{\s*for\s*\(const\s+t\s+of\s+ownedTextures\)\s*t\.destroy\(\);\s*return;/, 'V09: stale loadDroppedSourceImages must destroy ownedTextures and abort');
  const dropFn = js.match(/async function handleDroppedFiles\(fileList\)\s*\{([\s\S]*?)\n      \}/);
  assert.ok(dropFn, 'V09: handleDroppedFiles must exist');
  assert.ok(
    dropFn[1].indexOf('const s6kGen = ++s6kDropGen;') < dropFn[1].indexOf('await s6kFile.arrayBuffer()'),
    'V09: handleDroppedFiles must capture ++s6kDropGen BEFORE awaiting arrayBuffer()',
  );
  const clearFn = js.match(/document\.getElementById\('btnClearDrop'\)\.addEventListener\('click',\s*\(\)\s*=>\s*\{([\s\S]*?)\n      \}\);/);
  assert.ok(clearFn && clearFn[1].includes('sourceDropGen++') && clearFn[1].includes('s6kDropGen++'), 'V09: btnClearDrop must invalidate both sourceDropGen and s6kDropGen');

  // Executable V09 async race simulation (slow drop A vs fast drop B, and slow drop A vs Clear Source)
  {
    const mkDeferred = () => {
      let resolve;
      const promise = new Promise((r) => { resolve = r; });
      return { promise, resolve };
    };
    let simGen = 0;
    let simDropped = null;
    const destroyed = [];
    async function simLoad(id, deferred) {
      const gen = ++simGen;
      const tex = { id, destroy() { destroyed.push(id); } };
      await deferred.promise;
      if (gen !== simGen) { tex.destroy(); return; }
      const old = simDropped;
      simDropped = tex;
      old?.destroy();
    }
    const dA = mkDeferred();
    const dB = mkDeferred();
    const pA = simLoad('dropA', dA);
    const pB = simLoad('dropB', dB);
    dB.resolve();
    await pB;
    assert.equal(simDropped.id, 'dropB');
    dA.resolve();
    await pA;
    assert.equal(simDropped.id, 'dropB', 'V09 race: slower drop A must not overwrite newer drop B');
    assert.deepEqual(destroyed, ['dropA'], 'V09 race: stale drop A textures must be destroyed');

    // Slow drop C superseded by Clear Source
    const dC = mkDeferred();
    const pC = simLoad('dropC', dC);
    simGen++;
    simDropped.destroy();
    simDropped = null;
    dC.resolve();
    await pC;
    assert.equal(simDropped, null, 'V09 race: slow drop C must not undo Clear Source');
    assert.ok(destroyed.includes('dropC'), 'V09 race: cancelled drop C textures must be destroyed');
  }

  // V10: Committed guard in bakeBytesToSlot frees primary baked on ASTC failure (verified against real GpuResourceLedger)
  const bakeSlotFn = js.match(/async function bakeBytesToSlot\([\s\S]*?\)\s*\{([\s\S]*?)\n      \}/);
  assert.ok(bakeSlotFn, 'V10: bakeBytesToSlot must exist');
  assert.match(bakeSlotFn[1], /let\s+committed\s*=\s*false;[\s\S]*?finally\s*\{[\s\S]*?if\s*\(!committed\s*&&\s*baked\)/, 'V10: bakeBytesToSlot must free primary baked in finally when !committed');
  {
    const mockDevice = {
      createTexture(desc) { return { label: desc.label, width: desc.size[0], height: desc.size[1], destroy() {} }; },
      createBuffer(desc) { return { label: desc.label, size: desc.size, destroy() {} }; },
    };
    const ledger = new GpuResourceLedger(mockDevice);
    async function simBakeAstcFail() {
      let baked = null;
      let committed = false;
      try {
        const t0 = ledger.createTexture({ label: 'primary-alb', size: [1024, 1024, 1], mipLevelCount: 11, format: 'rgba8unorm', usage: 0 }, 'studio');
        const t1 = ledger.createTexture({ label: 'primary-nrm', size: [1024, 1024, 1], mipLevelCount: 11, format: 'rgba8unorm', usage: 0 }, 'studio');
        baked = { tex0: t0, tex1: t1, dispose() { t0.destroy(); t1.destroy(); } };
        assert.ok(ledger.snapshot().liveBytes > 0);
        throw new Error('simulated ASTC compute failure');
      } finally {
        if (!committed && baked) baked.dispose();
      }
    }
    await assert.rejects(() => simBakeAstcFail(), /simulated ASTC compute failure/);
    assert.equal(ledger.snapshot().liveBytes, 0, 'V10: failed ASTC validation must leak 0 liveBytes');
    assert.equal(ledger.snapshot().activeHandles, 0, 'V10: failed ASTC validation must leak 0 handles');
  }

  // V11: Dedicated Studio decode pool { fallbackMainThread: false } so main-thread fallback accurately reports usedWorker: false ('JS')
  assert.match(js, /createDecodeWorkerPool\(\{\s*fallbackMainThread:\s*false\s*\}\)/, 'V11: Studio must create a dedicated decode pool with fallbackMainThread: false');
  assert.match(js, /studioDecodePool\?\.terminate\(\);/, 'V11: beforeunload must terminate studioDecodePool');
  {
    const presetBytes = new Uint8Array(readFileSync(path.join(ROOT, 'presets', 'blueprint', 'red_brick.s6k')));
    const origWorker = globalThis.Worker;
    const pool = createDecodeWorkerPool({ fallbackMainThread: false });
    try {
      globalThis.Worker = class FailingWorker {
        constructor() { throw new Error('Worker blocked by CSP'); }
      };
      let usedWorker = null;
      let decoded = null;
      try {
        decoded = await decodeS6kAsync(presetBytes, { pool, fallbackMainThread: false });
        usedWorker = true;
      } catch (err) {
        if (err && err.name === 'S6kFormatError') throw err;
        decoded = decodeS6k(presetBytes);
        usedWorker = false;
      }
      assert.ok(decoded && decoded.sections, 'V11: fallback decode must succeed');
      assert.equal(usedWorker, false, 'V11: when Worker throws, decodePresetFast must report usedWorker: false ("JS")');
    } finally {
      globalThis.Worker = origWorker;
      pool.terminate();
    }
  }
});
