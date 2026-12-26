// Synth-6K Viewer Server Security & Directory-Handling Test Suite (D3)
// Verifies:
//  1. `/` serves `viewer/index.html` with 200 & text/html
//  2. `/viewer/` serves `viewer/index.html` with 200 (never crashes with EISDIR!)
//  3. Directory without `index.html` returns clean 404 (never crashes with EISDIR!)
//  4. Sibling-prefix traversal (`/../<root>-private/secret.txt`) returns 404 (strict ROOT + path.sep check!)
//  5. Standard `../` traversal, backslash traversal, null bytes, and malformed URI encoding return 400/404
//  6. Valid static assets return 200 with accurate MIME types and HEAD works cleanly

import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createViewerServer, resolveSafeFile } from '../viewer/serve.mjs';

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

test('viewer/serve.mjs: prevents EISDIR crashes and blocks sibling-prefix path traversal', async () => {
  const parent = mkdtempSync(path.join(os.tmpdir(), 's6k-viewer-d3-'));
  const rootDir = path.join(parent, 'repo');
  const siblingPrivate = path.join(parent, 'repo-private');
  mkdirSync(path.join(rootDir, 'viewer'), { recursive: true });
  mkdirSync(path.join(rootDir, 'empty-dir'), { recursive: true });
  mkdirSync(path.join(rootDir, 'src'), { recursive: true });
  mkdirSync(siblingPrivate, { recursive: true });

  writeFileSync(path.join(rootDir, 'viewer', 'index.html'), '<!doctype html><title>Studio</title>');
  writeFileSync(path.join(rootDir, 'src', 'mod.mjs'), 'export const ok = 1;');
  writeFileSync(path.join(siblingPrivate, 'secret.txt'), 'TOP_SECRET_SIBLING');

  const server = createViewerServer({ rootDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    // 1. Root serves viewer/index.html
    const rRoot = await httpReq(port, '/');
    assert.equal(rRoot.status, 200);
    assert.match(rRoot.headers['content-type'], /^text\/html/);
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

    // 6. Valid JS module serves 200 with JS MIME + HEAD returns empty body
    const rJs = await httpReq(port, '/src/mod.mjs?v=123');
    assert.equal(rJs.status, 200);
    assert.match(rJs.headers['content-type'], /^application\/javascript/);
    assert.equal(rJs.body, 'export const ok = 1;');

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
