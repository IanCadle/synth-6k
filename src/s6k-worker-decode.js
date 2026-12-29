// Synth-6K v6.0 Zero-Dependency Off-Main-Thread Worker Decoder (src/s6k-worker-decode.js)
// - Runs `decodeS6k()` off the main thread in both Browsers (ESM Web Worker) and Node (worker_threads).
// - Zero external dependencies, zero static `node:*` imports (Vite / Rolldown / browser ESM bundle safe!).
// - Transfers decoded TypedArray ArrayBuffers zero-copy back to the main thread for bit-identical output.

import { S6kFormatError, decodeS6k } from './s6k-codec.js';
import { isArrayBuffer, isUint8Array } from './s6k-schema.js';

function deserializeError(info) {
  const name = info?.name || 'Error';
  const message = info?.message || 'Synth-6K worker decode failed';
  let err;
  if (name === 'S6kFormatError') {
    err = new S6kFormatError(message, info?.code ?? 'S6K_FORMAT_ERROR');
  } else if (name === 'TypeError') {
    err = new TypeError(message);
  } else if (name === 'RangeError') {
    err = new RangeError(message);
  } else {
    err = new Error(message);
    err.name = name;
  }
  if (info?.code !== null && info?.code !== undefined) err.code = info.code;
  return err;
}

function toDecodeBytes(input, transferInput) {
  if (isUint8Array(input)) {
    if (transferInput && input.byteOffset === 0 && input.byteLength === input.buffer.byteLength) {
      return { bytes: input, transfer: [input.buffer] };
    }
    const copy = new Uint8Array(input.byteLength);
    copy.set(input);
    return { bytes: copy, transfer: [copy.buffer] };
  }
  if (isArrayBuffer(input)) {
    if (transferInput) return { bytes: new Uint8Array(input), transfer: [input] };
    const copy = new Uint8Array(input.byteLength);
    copy.set(new Uint8Array(input));
    return { bytes: copy, transfer: [copy.buffer] };
  }
  if (ArrayBuffer.isView(input)) {
    const copy = new Uint8Array(input.byteLength);
    copy.set(new Uint8Array(input.buffer, input.byteOffset, input.byteLength));
    return { bytes: copy, transfer: [copy.buffer] };
  }
  throw new TypeError('decodeS6kAsync expects a Uint8Array, ArrayBuffer, or TypedArray view');
}

const _nodeProc = globalThis['process'];
const _isNodeRuntime = Boolean(_nodeProc && _nodeProc.versions && _nodeProc.versions.node);

// -----------------------------------------------------------------------------
// Worker Pool Implementation (Browser Web Worker / Node worker_threads / Safe Fallback)
// (Zero top-level worker message side effects; spawned workers load ./s6k-decode-worker-entry.js)
// -----------------------------------------------------------------------------
export class S6kDecodeWorkerPool {
  constructor({
    maxWorkers = null,
    workerUrl = null,
    fallbackMainThread = true,
  } = {}) {
    const hw = (typeof navigator !== 'undefined' && Number.isFinite(navigator.hardwareConcurrency))
      ? navigator.hardwareConcurrency
      : 4;
    this.maxWorkers = Math.max(1, Math.min(8, maxWorkers ?? Math.min(4, Math.max(1, hw - 1))));
    this.workerUrl = workerUrl;
    this.fallbackMainThread = Boolean(fallbackMainThread);
    this._workers = [];
    this._spawning = 0;
    this._spawningJobs = new Set();
    this._workerSeq = 0;
    this._queue = [];
    this._nextId = 1;
    this._terminated = false;
    this._mode = 'uninitialized';
    this._wtModP = null;
    this._decodedCount = 0;
    this._workerVerified = false;
  }

  _resolveJob(job, value) {
    if (job.settled) return;
    job.settled = true;
    job.resolve(value);
  }

  _rejectJob(job, err) {
    if (job.settled) return;
    job.settled = true;
    job.reject(err);
  }

  _runMainThreadFallback(job) {
    this._mode = 'main-thread-fallback';
    try {
      const dec = decodeS6k(job.bytes);
      if (!job.settled) {
        this._decodedCount++;
        this._resolveJob(job, dec);
      }
    } catch (err) {
      this._rejectJob(job, err);
    }
  }

  _handleNoWorker(job) {
    if (job.fallbackMainThread && !this._terminated) {
      this._runMainThreadFallback(job);
    } else {
      this._rejectJob(job, new Error('Web Workers are unavailable in this environment'));
    }
  }

  _handleSpawnFailure(job, err) {
    if (job.fallbackMainThread && !this._terminated) {
      this._runMainThreadFallback(job);
    } else {
      this._rejectJob(job, err instanceof Error ? err : new Error(String(err)));
    }
  }

  _dispatchJob(slot, job) {
    if (this._terminated || slot.terminated || job.settled) return;
    slot.busy = true;
    slot.current = job;
    if (slot.kind === 'node') slot.raw.ref?.();
    try {
      // Keep the very first worker probe buffer non-detached when fallbackMainThread is enabled
      // so an async module-worker load error (CSP/MIME/Safari block) can cleanly fall back to JS.
      if (job.fallbackMainThread && !this._workerVerified) {
        slot.raw.postMessage({ id: job.id, bytes: job.bytes });
      } else {
        slot.raw.postMessage({ id: job.id, bytes: job.bytes }, job.transfer);
      }
    } catch (err) {
      if (slot.current === job) {
        slot.busy = false;
        slot.current = null;
        if (slot.kind === 'node') slot.raw.unref?.();
      }
      this._rejectJob(job, err);
      this._pump();
    }
  }

  async _spawnNodeWorker(job) {
    if (this._terminated) return null;
    const url = this.workerUrl ?? new URL('./s6k-decode-worker-entry.js', import.meta.url);
    if (!this._wtModP) {
      const wtSpec = ['node', 'worker_threads'].join(':');
      this._wtModP = import(wtSpec);
    }
    const wt = await this._wtModP;
    if (this._terminated) return null;

    const w = new wt.Worker(url, { execArgv: [] });
    if (this._terminated) {
      try { w.terminate?.(); } catch {}
      return null;
    }

    this._mode = 'node-worker-threads';
    const slot = {
      kind: 'node',
      raw: w,
      busy: true,
      current: job,
      terminated: false,
    };
    w.on('message', (data) => this._onWorkerMessage(slot, data));
    w.on('error', (err) => this._onWorkerFatal(slot, err));
    w.on('exit', (code) => {
      if (slot.terminated) return;
      if (slot.current) {
        this._onWorkerFatal(slot, new Error(`Synth-6K decode worker exited with code ${code}`));
      } else {
        slot.terminated = true;
        const idx = this._workers.indexOf(slot);
        if (idx >= 0) this._workers.splice(idx, 1);
      }
    });
    // Attach listeners BEFORE unref() so Node MessagePort never re-refs an idle worker!
    w.unref?.();
    return slot;
  }

  _startSpawn(job) {
    const WorkerCtor = globalThis.Worker;

    // 1. Browser Web Worker (standard ESM module worker — reserved atomically before pushing!)
    if (typeof WorkerCtor === 'function') {
      this._spawning++;
      this._spawningJobs.add(job);
      let slot = null;
      let spawnErr = null;
      try {
        const url = this.workerUrl ?? new URL('./s6k-decode-worker-entry.js', import.meta.url);
        const w = new WorkerCtor(url, { type: 'module', name: `s6k-decode-${this._workerSeq++}` });
        if (this._terminated) {
          try { w.terminate?.(); } catch {}
        } else {
          this._mode = 'browser-worker';
          slot = {
            kind: 'browser',
            raw: w,
            busy: true,
            current: job,
            terminated: false,
          };
          w.onmessage = (ev) => this._onWorkerMessage(slot, ev?.data);
          w.onerror = (ev) => {
            const msg = typeof ev?.message === 'string' ? ev.message.trim() : '';
            const isLoadError = !this._workerVerified
              && (!msg || /\b(load|fetch|import|module|script|network|csp|security)\b/i.test(msg));
            this._onWorkerFatal(slot, new Error(msg || 'Web Worker error'), { isLoadError });
          };
        }
      } catch (err) {
        spawnErr = err;
      } finally {
        this._spawning--;
        this._spawningJobs.delete(job);
      }

      if (this._terminated) {
        if (slot && !slot.terminated) {
          slot.terminated = true;
          slot.current = null;
          slot.busy = false;
          try { slot.raw.terminate?.(); } catch {}
        }
        this._rejectJob(job, new Error('S6kDecodeWorkerPool was terminated'));
        return;
      }
      if (spawnErr) {
        this._handleSpawnFailure(job, spawnErr);
        return;
      }
      if (slot && !slot.terminated) {
        this._workers.push(slot);
        this._dispatchJob(slot, job);
      }
      return;
    }

    // 2. Node worker_threads (dynamic non-static import -> 0 browser bundler impact!)
    if (_isNodeRuntime) {
      this._spawning++;
      this._spawningJobs.add(job);
      this._spawnNodeWorker(job).then((slot) => {
        this._spawning--;
        this._spawningJobs.delete(job);
        if (this._terminated || slot?.terminated) {
          if (slot && !slot.terminated) {
            slot.terminated = true;
            slot.current = null;
            slot.busy = false;
            try { slot.raw.terminate?.(); } catch {}
          }
          if (this._terminated) {
            this._rejectJob(job, new Error('S6kDecodeWorkerPool was terminated'));
          }
          return;
        }
        if (!slot) {
          this._handleNoWorker(job);
          this._pump();
          return;
        }
        this._workers.push(slot);
        this._dispatchJob(slot, job);
      }, (err) => {
        this._spawning--;
        this._spawningJobs.delete(job);
        if (this._terminated) {
          this._rejectJob(job, new Error('S6kDecodeWorkerPool was terminated'));
          return;
        }
        this._handleSpawnFailure(job, err);
        this._pump();
      });
      return;
    }

    this._handleNoWorker(job);
  }

  _onWorkerMessage(slot, data) {
    if (this._terminated || slot.terminated) return;
    const job = slot.current;
    if (!job || !data || data.id !== job.id) return;
    this._workerVerified = true;
    slot.current = null;
    slot.busy = false;
    if (slot.kind === 'node') slot.raw.unref?.();
    if (data.ok) {
      if (!job.settled) {
        this._decodedCount++;
        this._resolveJob(job, data.decoded);
      }
    } else {
      this._rejectJob(job, deserializeError(data.error));
    }
    this._pump();
  }

  _onWorkerFatal(slot, err, { isLoadError = false } = {}) {
    if (slot.terminated) return;
    slot.terminated = true;
    const job = slot.current;
    slot.current = null;
    slot.busy = false;
    if (slot.kind === 'node') slot.raw.unref?.();
    const idx = this._workers.indexOf(slot);
    if (idx >= 0) this._workers.splice(idx, 1);
    try { slot.raw.terminate?.(); } catch {}
    if (job) {
      if (isLoadError && job.fallbackMainThread && !this._terminated && job.bytes && job.bytes.byteLength > 0) {
        this._runMainThreadFallback(job);
      } else {
        this._rejectJob(job, err instanceof Error ? err : new Error(String(err)));
      }
    }
    if (!this._terminated) this._pump();
  }

  _pump() {
    while (!this._terminated && this._queue.length > 0) {
      let idle = null;
      for (let i = 0; i < this._workers.length; i++) {
        if (!this._workers[i].busy && !this._workers[i].terminated) {
          idle = this._workers[i];
          break;
        }
      }
      if (idle) {
        const job = this._queue.shift();
        this._dispatchJob(idle, job);
        continue;
      }
      if (this._workers.length + this._spawning >= this.maxWorkers) {
        return;
      }
      const job = this._queue.shift();
      this._startSpawn(job);
    }
  }

  decode(input, { transferInput = false, fallbackMainThread } = {}) {
    if (this._terminated) {
      return Promise.reject(new Error('S6kDecodeWorkerPool has been terminated'));
    }
    let payload;
    try {
      payload = toDecodeBytes(input, transferInput);
    } catch (err) {
      return Promise.reject(err);
    }
    const allowFallback = fallbackMainThread === undefined
      ? this.fallbackMainThread
      : Boolean(fallbackMainThread);
    return new Promise((resolve, reject) => {
      this._queue.push({
        id: this._nextId++,
        bytes: payload.bytes,
        transfer: payload.transfer,
        fallbackMainThread: allowFallback,
        settled: false,
        resolve,
        reject,
      });
      this._pump();
    });
  }

  stats() {
    return {
      mode: this._mode,
      maxWorkers: this.maxWorkers,
      activeWorkers: this._workers.length,
      busyWorkers: this._workers.filter((w) => w.busy).length,
      queuedJobs: this._queue.length,
      decodedCount: this._decodedCount,
      terminated: this._terminated,
    };
  }

  terminate() {
    this._terminated = true;
    const err = new Error('S6kDecodeWorkerPool terminated');
    while (this._queue.length > 0) {
      this._rejectJob(this._queue.shift(), err);
    }
    for (const job of this._spawningJobs) {
      this._rejectJob(job, err);
    }
    this._spawningJobs.clear();
    for (const slot of this._workers) {
      slot.terminated = true;
      if (slot.current) {
        this._rejectJob(slot.current, err);
        slot.current = null;
      }
      slot.busy = false;
      try { slot.raw.terminate?.(); } catch {}
    }
    this._workers.length = 0;
  }

  dispose() {
    this.terminate();
  }
}

export function createDecodeWorkerPool(opts = {}) {
  return new S6kDecodeWorkerPool(opts);
}

let _defaultPool = null;

export function decodeS6kAsync(input, { pool = null, transferInput = false, fallbackMainThread } = {}) {
  if (pool) return pool.decode(input, { transferInput, fallbackMainThread });
  if (!_defaultPool || _defaultPool._terminated) {
    _defaultPool = new S6kDecodeWorkerPool({ fallbackMainThread: true });
  }
  return _defaultPool.decode(input, {
    transferInput,
    fallbackMainThread: fallbackMainThread === undefined ? true : Boolean(fallbackMainThread),
  });
}

export function terminateDefaultDecodePool() {
  if (_defaultPool) {
    _defaultPool.terminate();
    _defaultPool = null;
  }
}
