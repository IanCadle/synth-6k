#!/usr/bin/env node
// Minimal zero-dependency static HTTP server for Synth-6K v6.0 Interactive WebGPU Material Studio
import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 5179);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.s6k': 'application/octet-stream',
  '.png': 'image/png',
  '.mp4': 'video/mp4',
  '.css': 'text/css; charset=utf-8',
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const rel = urlPath === '/' ? '/viewer/index.html' : urlPath;
  const full = path.resolve(ROOT, '.' + rel);
  if (!full.startsWith(ROOT) || !existsSync(full)) {
    res.writeHead(404); res.end('Not found'); return;
  }
  const ext = path.extname(full).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  res.end(readFileSync(full));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Synth-6K v6.0 WebGPU Material Studio running at http://127.0.0.1:${PORT}/`);
});
