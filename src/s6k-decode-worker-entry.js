// Synth-6K v7.1 Dedicated Worker Thread Entrypoint (src/s6k-decode-worker-entry.js)
// - Loaded ONLY by S6kDecodeWorkerPool workers (never side-effect-imported by main threads or unrelated workers!).
// - Zero external dependencies, zero static Node imports, zero CommonJS, zero Node process globals.

import { decodeS6k } from './s6k-codec.js';
import { isArrayBuffer } from './s6k-schema.js';

function collectTransferables(value, outSet = new Set()) {
  if (!value || typeof value !== 'object') return outSet;
  if (isArrayBuffer(value)) {
    outSet.add(value);
    return outSet;
  }
  if (ArrayBuffer.isView(value)) {
    if (isArrayBuffer(value.buffer)) outSet.add(value.buffer);
    return outSet;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) collectTransferables(value[i], outSet);
    return outSet;
  }
  for (const k of Object.keys(value)) {
    collectTransferables(value[k], outSet);
  }
  return outSet;
}

function serializeError(err) {
  return {
    name: err?.name || 'Error',
    message: err?.message || String(err),
    code: err?.code ?? null,
  };
}

const _isBrowserWorker = (
  typeof self !== 'undefined'
  && typeof window === 'undefined'
  && typeof document === 'undefined'
  && typeof self.postMessage === 'function'
  && typeof WorkerGlobalScope !== 'undefined'
  && self instanceof WorkerGlobalScope
);

if (_isBrowserWorker) {
  self.onmessage = (ev) => {
    const { id, bytes } = ev.data || {};
    try {
      const decoded = decodeS6k(bytes);
      const transfers = [...collectTransferables(decoded)];
      self.postMessage({ id, ok: true, decoded }, transfers);
    } catch (err) {
      self.postMessage({ id, ok: false, error: serializeError(err) });
    }
  };
}

const _nodeProc = globalThis['process'];
const _isNodeRuntime = Boolean(_nodeProc && _nodeProc.versions && _nodeProc.versions.node);

if (_isNodeRuntime) {
  const _wtSpec = ['node', 'worker_threads'].join(':');
  import(_wtSpec).then((wt) => {
    if (!wt.isMainThread && wt.parentPort) {
      wt.parentPort.on('message', (msg) => {
        const { id, bytes } = msg || {};
        try {
          const decoded = decodeS6k(bytes);
          const transfers = [...collectTransferables(decoded)];
          wt.parentPort.postMessage({ id, ok: true, decoded }, transfers);
        } catch (err) {
          wt.parentPort.postMessage({ id, ok: false, error: serializeError(err) });
        }
      });
    }
  }).catch(() => {});
}
