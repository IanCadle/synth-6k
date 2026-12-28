// Synth-6K Viewer Server Security, Static Studio Manifest & Browser-Safety Test Suite (D3 + v6.3)
// Verifies:
//  1. `/` serves `viewer/index.html` with 200 & text/html
//  2. `/viewer/` serves `viewer/index.html` with 200 (never crashes with EISDIR!)
//  3. Directory without `index.html` returns clean 404 (never crashes with EISDIR!)
//  4. Sibling-prefix traversal (`/../<root>-private/secret.txt`) returns 404 (strict ROOT + path.sep check!)
//  5. Standard `../` traversal, backslash traversal, null bytes, and malformed URI encoding return 400/404
//  6. Valid static assets return 200 with accurate MIME types (.html, .css, .js, .mjs, .json, .s6k, .png, .webp),
//     COOP/COEP-safe static headers, and HEAD works cleanly
//  7. `viewer/presets-manifest.json` covers every real `.s6k` file across `presets/{ntc-4k,ntc,blueprint,uw-v6,classic,ultra}`
//     with exact byte sizes and valid relative `../presets/...` paths
//  8. `viewer/index.html` has valid ESM script syntax, valid relative `./` / `../src/` module imports,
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

test('viewer/serve.mjs: prevents EISDIR crashes, blocks sibling-prefix path traversal & serves clean MIME/COOP/COEP headers', async () => {
  const parent = mkdtempSync(path.join(os.tmpdir(), 's6k-viewer-d3-'));
  const rootDir = path.join(parent, 'repo');
  const siblingPrivate = path.join(parent, 'repo-private');
  mkdirSync(path.join(rootDir, 'viewer'), { recursive: true });
  mkdirSync(path.join(rootDir, 'empty-dir'), { recursive: true });
  mkdirSync(path.join(rootDir, 'src'), { recursive: true });
  mkdirSync(siblingPrivate, { recursive: true });

  writeFileSync(path.join(rootDir, 'viewer', 'index.html'), '<!doctype html><title>Studio</title>');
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
    // 1. Root serves viewer/index.html with COOP/COEP headers
    const rRoot = await httpReq(port, '/');
    assert.equal(rRoot.status, 200);
    assert.match(rRoot.headers['content-type'], /^text\/html/);
    assert.equal(rRoot.headers['cross-origin-opener-policy'], 'same-origin');
    assert.equal(rRoot.headers['cross-origin-embedder-policy'], 'require-corp');
    assert.equal(rRoot.headers['cross-origin-resource-policy'], 'same-origin');
    assert.ok(rRoot.body.includes('<title>Studio</title>'));

    // 2. Directory WITH index.html (`/viewer/` and `/viewer`) serves index.html (no EISDIR crash!)
    const rDirIdx = await httpReq(port, '/viewer/');
    assert.equal(rDirIdx.status, 200);
    assert.match(rDirIdx.headers['content-type'], /^text\/html/);
    assert.ok(rDirIdx.body.includes('<title>Studio</title>'));

    const rDirNoSlash = await httpReq(port, '/viewer');
    assert.equal(rDirNoSlash.status, 200);
    assert.ok(rDirNoSlash.body.includes('<title>Studio</title>'));

    // 3. Directory WITHOUT index.html returns clean 404 (no EISDIR crash, server stays alive!)
    const rEmptyDir = await httpReq(port, '/empty-dir/');
    assert.equal(rEmptyDir.status, 404);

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

test('viewer/presets-manifest.json covers every real .s6k preset across all 6 tiers with exact byte sizes', () => {
  const manifestPath = path.join(VIEWER_DIR, 'presets-manifest.json');
  assert.ok(existsSync(manifestPath), 'viewer/presets-manifest.json must exist');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

  const expectedTiers = ['ntc-4k', 'ntc', 'blueprint', 'uw-v6', 'classic', 'ultra'];
  assert.deepEqual(manifest.tierOrder, expectedTiers, 'tierOrder must list all 6 tiers with ntc-4k first');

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
      countedPresets++;
      countedBytes += actualBytes;
    }
  }
  assert.equal(manifest.totalPresets, countedPresets);
  assert.equal(manifest.totalBytes, countedBytes);
  assert.ok(countedPresets >= 112, `Expected >= 112 presets across 6 tiers, got ${countedPresets}`);
});

test('viewer/index.html: valid browser ESM imports, valid static asset refs, zero node:* APIs & clean JS syntax', () => {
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

  // Verify v6.3 / v6.4 Studio features, 16x anisotropic sampling & True-4K defaults are wired
  for (const sym of ['decodeS6kAsync', 'optimiseMaterials', 'applySurfaceEdit', 'encodeAstc4x4Blocks', 'antiRepeat', 'btnZoom4x', 'btnBake4kNow']) {
    assert.ok(js.includes(sym), `viewer/index.html missing Studio feature wiring for ${sym}`);
  }
  assert.match(js, /maxAnisotropy:\s*16/, 'viewer/index.html samplers must use maxAnisotropy: 16 for crisp grazing angles');
  assert.match(js, /default4kSize\s*=\s*\(device\.limits\?\.maxTextureDimension2D\s*\?\?\s*4096\)\s*>=\s*4096\s*\?\s*4096\s*:\s*2048/, 'viewer/index.html must default ntc-4k to 4096 (with safe 2048 fallback on <4096 GPUs)');
  assert.match(js, /tierSel\.value\s*=\s*presetsByTier\['ntc-4k'\]/, 'viewer/index.html must default initial preset tier to ntc-4k');
  assert.match(js, /if\s*\(tier\s*===\s*'ntc-4k'\)\s*\{\s*sizeSel\.value\s*=\s*String\(default4kSize\);/, 'switching to ntc-4k must default Bake Size to 4096');

  // Syntax-check extracted ESM module via `node --check` on a temporary .mjs file
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-viewer-syntax-'));
  const tmpMjs = path.join(tmpDir, 'studio-inline.mjs');
  try {
    writeFileSync(tmpMjs, js, 'utf8');
    const chk = spawnSync(process.execPath, ['--check', tmpMjs], { encoding: 'utf8' });
    assert.equal(chk.status, 0, `Syntax error in viewer/index.html module script:\n${chk.stderr}`);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
