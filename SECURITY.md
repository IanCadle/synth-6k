# Security Policy

## Scope

Synth-6K parses untrusted `.s6k` binary material files in browsers and Node.js (`src/s6k-codec.js`) and includes a local development static server (`viewer/serve.mjs`).

Key security invariants:
- `decodeS6k()` validates CRC32C checksums, section bounds, dimensions, and entropy tables upfront before allocating large buffers or entering decode loops.
- `viewer/serve.mjs` binds strictly to `127.0.0.1` and enforces strict root-prefix containment (`ROOT + path.sep`) and regular-file checks. It is intended for local development only, not public internet exposure.

## Reporting a Vulnerability

Please report suspected vulnerabilities (such as parser out-of-bounds reads, algorithmic denial-of-service inputs, or path traversal bugs) privately via GitHub Security Advisories on the repository:

https://github.com/IanCadle/synth-6k/security/advisories/new

Include a minimal reproduction (input file or script), Node.js / browser version, and observed behavior. We aim to acknowledge reports within 72 hours.
