# Contributing to Synth-6K

Thanks for your interest in improving Synth-6K.

## Setup

Requires **Node.js >= 22** (and **Python 3.10+ with PyTorch/CUDA** only if you are modifying training or verification tools).

```bash
npm ci
npm run typecheck
npm test
```

If you are running on a headless Linux box without a hardware GPU, you can run the WebGPU suite on Mesa Lavapipe:

```bash
VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.x86_64.json npm test
```

## Guidelines

- **Browser safety:** Runtime files under `src/` (except `src/dawn-device.js`) must contain zero static `node:*` imports, `require()`, or `process.*` references so Vite/Rolldown bundle cleanly for browsers.
- **Shader changes:** Edit single-source Slang shaders under `shaders/s6k/` and regenerate `build/shaders/` + `src/compiled-wgsl.js` via `npm run compile-shaders`. Never hand-edit `src/compiled-wgsl.js`.
- **Type declarations:** Any export added to or removed from an entry point in `package.json` must be reflected in its corresponding `types/*.d.ts` file; `test/types-exports.test.mjs` enforces 1:1 runtime parity.
- **No weakened thresholds:** Reproduce bugs first with a failing test, and report real measured metrics honestly.
- **Zero GPU leaks:** All WebGPU tests must finish with `liveBytes === 0`, `activeHandles === 0`, and zero validation or uncaptured errors.
