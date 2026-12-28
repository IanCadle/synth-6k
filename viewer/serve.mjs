#!/usr/bin/env node
// Minimal zero-dependency static HTTP server for Synth-6K v6.4 Interactive WebGPU Material Studio
import http from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
 * Returns `{ status: 200, filePath }` or `{ status: 400 | 404, error }`.
 */
export function resolveSafeFile(rootDir, rawUrl = '/') {
  const resolvedRoot = path.resolve(rootDir);
  const rootPrefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : resolvedRoot + path.sep;
  const rawPath = String(rawUrl || '/').split('?')[0];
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
  const rel = normalizedUrl === '/' ? 'viewer/index.html' : normalizedUrl.replace(/^\/+/, '');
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
    console.log(`Synth-6K v6.4 WebGPU Material Studio running at http://127.0.0.1:${PORT}/viewer/`);
  });
}
