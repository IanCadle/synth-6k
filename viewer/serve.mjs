#!/usr/bin/env node
// Minimal zero-dependency static HTTP server for Synth-6K v6.5 Interactive WebGPU Material Studio
import http from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { S6K_SDK_VERSION } from '../src/s6k-schema.js';

export const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MIME = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.s6k': 'application/octet-stream',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.wasm': 'application/wasm',
});

/**
 * Resolve a request URL path safely inside `rootDir`.
 * Prevents sibling-prefix escapes (e.g. `/../repo-private/secret.txt`) and directory `EISDIR` reads.
 * Canonicalizes `/` and directory-with-index paths without trailing `/` (e.g. `/viewer` -> `/viewer/`)
 * via 302 redirect so relative ESM imports (`./studio-camera.mjs`, `../src/...`) always resolve cleanly.
 * Returns `{ status: 200, filePath }`, `{ status: 302, location }`, or `{ status: 400 | 404, error }`.
 */
export function resolveSafeFile(rootDir, rawUrl = '/') {
  const resolvedRoot = path.resolve(rootDir);
  const rootPrefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : resolvedRoot + path.sep;
  const rawStr = String(rawUrl || '/');
  const qIdx = rawStr.indexOf('?');
  const rawPath = qIdx >= 0 ? rawStr.slice(0, qIdx) : rawStr;
  const query = qIdx >= 0 ? rawStr.slice(qIdx) : '';
  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return { status: 400, error: 'Malformed URL encoding' };
  }
  if (decoded.includes('\0')) {
    return { status: 400, error: 'Invalid null byte in path' };
  }
  // Normalize backslashes so Windows cannot smuggle traversal sequences in URLs
  const normalizedUrl = decoded.replace(/\\/g, '/');

  // Canonicalize root `/` -> `/viewer/` so relative `./studio-camera.mjs` & `./presets-manifest.json` resolve identically to GitHub Pages
  if (normalizedUrl === '/') {
    const viewerIdx = path.resolve(resolvedRoot, 'viewer/index.html');
    try {
      if (viewerIdx.startsWith(rootPrefix) && statSync(viewerIdx).isFile()) {
        return { status: 302, location: `/viewer/${query}` };
      }
    } catch { /* fall through to 404 */ }
    return { status: 404, error: 'Not found' };
  }

  const rel = normalizedUrl.replace(/^\/+/, '');
  const full = path.resolve(resolvedRoot, rel);

  if (full !== resolvedRoot && !full.startsWith(rootPrefix)) {
    return { status: 404, error: 'Not found' };
  }

  let st;
  try {
    st = statSync(full);
  } catch {
    return { status: 404, error: 'Not found' };
  }

  if (st.isDirectory()) {
    const idx = path.join(full, 'index.html');
    if (idx !== resolvedRoot && !idx.startsWith(rootPrefix)) {
      return { status: 404, error: 'Not found' };
    }
    try {
      const idxSt = statSync(idx);
      if (idxSt.isFile()) {
        // Redirect `/viewer` (no trailing slash) -> `/viewer/` so `./` ESM imports stay inside `/viewer/`
        if (!normalizedUrl.endsWith('/')) {
          const safeLoc = '/' + path.relative(resolvedRoot, full).replace(/\\/g, '/') + '/' + query;
          return { status: 302, location: safeLoc };
        }
        return { status: 200, filePath: idx };
      }
    } catch {
      // Directory without index.html -> clean 404 (never EISDIR!)
    }
    return { status: 404, error: 'Not found' };
  }

  if (!st.isFile()) {
    return { status: 404, error: 'Not found' };
  }
  return { status: 200, filePath: full };
}

export function createViewerServer({ rootDir = DEFAULT_ROOT } = {}) {
  const resolvedRoot = path.resolve(rootDir);
  return http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method not allowed');
      return;
    }
    const resolved = resolveSafeFile(resolvedRoot, req.url || '/');
    if (resolved.status === 302) {
      res.writeHead(302, {
        Location: resolved.location,
        'Cache-Control': 'no-cache',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end();
      return;
    }
    if (resolved.status !== 200) {
      res.writeHead(resolved.status, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(resolved.error);
      return;
    }
    try {
      const data = readFileSync(resolved.filePath);
      const ext = path.extname(resolved.filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    }
  });
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const PORT = Number(process.env.PORT || 5179);
  const server = createViewerServer({ rootDir: DEFAULT_ROOT });
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Synth-6K v${S6K_SDK_VERSION} WebGPU Material Studio running at http://127.0.0.1:${PORT}/viewer/`);
  });
}
