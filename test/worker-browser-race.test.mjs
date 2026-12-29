// Synth-6K v6.1.1 Regression Test: Browser Worker Pool Startup Race, Job-ID Guard & Terminate-During-Spawn
// Pure-CPU deterministic suite (no GPU required) verifying `src/s6k-worker-decode.js`:
//  1. Zero static node:*, require(), or process. references (browser-bundler safe).
//  2. Concurrent Promise.all() of 10 distinct real .s6k payloads across maxWorkers: 2 in browser Worker mode
//     with out-of-order delayed postMessage responses -> exact 1:1 decoded preset parity, 0 worker stealing,
//     0 material swaps, 0 hangs!
//  3. Mismatched / stale message IDs on a worker slot are ignored and never silently resolve the wrong caller.
//  4. Fatal worker onerror + corrupt CRC payload rejection recover cleanly without poisoning the pool.
//  5. terminate() during browser Worker constructor, during in-flight + queued jobs, and during async Node spawn
//     rejects all callers cleanly and terminates every spawned worker with zero leaks.
//  6. Browser Worker constructor failure honors fallbackMainThread: true / false cleanly.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker as NodeWorker } from 'node:worker_threads';
import { decodeS6k } from '../src/s6k-codec.js';
import {
  S6kDecodeWorkerPool,
  createDecodeWorkerPool,
  decodeS6kAsync,
  terminateDefaultDecodePool,
} from '../src/s6k-worker-decode.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const loadPreset = (rel) => new Uint8Array(readFileSync(path.join(ROOT, rel)));

const PRESET_FILES = [
  'presets/classic/red_brick.s6k',
  'presets/classic/asphalt.s6k',
  'presets/classic/basalt_rock.s6k',
  'presets/classic/brown_leather.s6k',
  'presets/classic/brushed_steel.s6k',
  'presets/classic/cobblestone.s6k',
  'presets/classic/cracked_mud.s6k',
  'presets/classic/grass_turf.s6k',
  'presets/classic/oak_planks.s6k',
  'presets/classic/pebbles.s6k',
];

const PRESET_BINS = PRESET_FILES.map(loadPreset);
const SYNC_REFS = PRESET_BINS.map((b) => decodeS6k(b));

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timeout after ${ms}ms: ${label}`)), ms);
    }),
  ]);
}

function withMockGlobalWorker(MockWorkerCtor, fn) {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  Object.defineProperty(globalThis, 'Worker', {
    value: MockWorkerCtor,
    writable: true,
    configurable: true,
    enumerable: true,
  });
  const restore = () => {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'Worker', prevDescriptor);
    } else {
      delete globalThis.Worker;
    }
  };
  return Promise.resolve().then(fn).finally(restore);
}

test('s6k-worker-decode & s6k-decode-worker-entry browser safety: zero static node:*, require(), or process. references', () => {
  for (const rel of ['src/s6k-worker-decode.js', 'src/s6k-decode-worker-entry.js']) {
    const src = readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(/(?:from|import)\s*\(?\s*['"]node:/.test(src), false, `${rel} must not contain static node:* import`);
    assert.equal(/\brequire\s*\(/.test(src), false, `${rel} must not contain require()`);
    assert.equal(/\bprocess\./.test(src), false, `${rel} must not contain process.`);
  }
});

test('Worker pool browser startup race: concurrent Promise.all of 10 distinct .s6k across maxWorkers: 2', async () => {
  const uniqueSlugs = new Set(SYNC_REFS.map((r) => r.slug));
  assert.equal(uniqueSlugs.size, PRESET_BINS.length, 'Test presets must have distinct slugs');

  // Deliberately skewed delays so later jobs finish BEFORE earlier jobs (out-of-order replies!)
  const delaysMs = [28, 4, 22, 2, 18, 6, 14, 3, 10, 1];
  let postSeq = 0;
  const spawned = [];
  let maxConcurrentOnAnyWorker = 0;

  class MockBrowserWorker {
    constructor(url, opts) {
      this.url = url;
      this.opts = opts;
      this.onmessage = null;
      this.onerror = null;
      this.terminated = false;
      this.inFlight = 0;
      this.timers = new Set();
      spawned.push(this);
    }

    postMessage(msg) {
      if (this.terminated) throw new Error('postMessage called on terminated worker');
      this.inFlight++;
      if (this.inFlight > maxConcurrentOnAnyWorker) {
        maxConcurrentOnAnyWorker = this.inFlight;
      }
      const delay = delaysMs[postSeq % delaysMs.length];
      postSeq++;
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        if (this.terminated) return;
        this.inFlight--;
        try {
          const decoded = decodeS6k(msg.bytes);
          this.onmessage?.({ data: { id: msg.id, ok: true, decoded } });
        } catch (err) {
          this.onmessage?.({
            data: {
              id: msg.id,
              ok: false,
              error: { name: err.name, message: err.message, code: err.code ?? null },
            },
          });
        }
      }, delay);
      this.timers.add(timer);
    }

    terminate() {
      this.terminated = true;
      for (const t of this.timers) clearTimeout(t);
      this.timers.clear();
    }
  }

  await withMockGlobalWorker(MockBrowserWorker, async () => {
    const pool = createDecodeWorkerPool({ maxWorkers: 2 });
    try {
      const results = await withTimeout(
        Promise.all(PRESET_BINS.map((bin) => pool.decode(bin))),
        5000,
        'concurrent 10-preset browser worker decode',
      );

      assert.equal(spawned.length, 2, `Expected exactly 2 spawned workers, got ${spawned.length}`);
      assert.equal(
        maxConcurrentOnAnyWorker,
        1,
        `Worker stealing detected: a single worker had ${maxConcurrentOnAnyWorker} concurrent in-flight jobs`,
      );

      const st = pool.stats();
      assert.equal(st.mode, 'browser-worker');
      assert.equal(st.activeWorkers, 2);
      assert.equal(st.busyWorkers, 0);
      assert.equal(st.queuedJobs, 0);
      assert.equal(st.decodedCount, PRESET_BINS.length);

      for (let i = 0; i < PRESET_BINS.length; i++) {
        assert.equal(
          results[i].slug,
          SYNC_REFS[i].slug,
          `Caller ${i} expected slug "${SYNC_REFS[i].slug}", got "${results[i].slug}"`,
        );
        assert.deepEqual(results[i], SYNC_REFS[i], `Decoded preset mismatch at index ${i}`);
      }
    } finally {
      pool.terminate();
      assert.equal(spawned.every((w) => w.terminated), true);
    }
  });
});

test('Worker pool ignores mismatched / stale job IDs and never resolves the wrong caller', async () => {
  const wrongDecoded = SYNC_REFS[9];
  const spawned = [];

  class MismatchedIdMockWorker {
    constructor() {
      this.onmessage = null;
      this.onerror = null;
      this.terminated = false;
      this.timers = new Set();
      spawned.push(this);
    }

    postMessage(msg) {
      const t1 = setTimeout(() => {
        this.timers.delete(t1);
        if (this.terminated) return;
        // Inject wrong ID and missing ID messages before the real reply!
        this.onmessage?.({ data: { id: msg.id + 42, ok: true, decoded: wrongDecoded } });
        this.onmessage?.({ data: { ok: true, decoded: wrongDecoded } });
        this.onmessage?.({ data: null });
      }, 2);
      const t2 = setTimeout(() => {
        this.timers.delete(t2);
        if (this.terminated) return;
        const decoded = decodeS6k(msg.bytes);
        this.onmessage?.({ data: { id: msg.id, ok: true, decoded } });
      }, 10);
      this.timers.add(t1);
      this.timers.add(t2);
    }

    terminate() {
      this.terminated = true;
      for (const t of this.timers) clearTimeout(t);
      this.timers.clear();
    }
  }

  await withMockGlobalWorker(MismatchedIdMockWorker, async () => {
    const pool = new S6kDecodeWorkerPool({ maxWorkers: 2 });
    try {
      const [r0, r1, r2] = await withTimeout(
        Promise.all([
          pool.decode(PRESET_BINS[0]),
          pool.decode(PRESET_BINS[1]),
          pool.decode(PRESET_BINS[2]),
        ]),
        3000,
        'mismatched ID guard',
      );
      assert.deepEqual(r0, SYNC_REFS[0]);
      assert.deepEqual(r1, SYNC_REFS[1]);
      assert.deepEqual(r2, SYNC_REFS[2]);
      assert.equal(pool.stats().decodedCount, 3);
    } finally {
      pool.terminate();
      assert.equal(spawned.every((w) => w.terminated), true);
    }
  });
});

test('Worker pool recovers cleanly from fatal worker onerror and corrupt .s6k errors', async () => {
  const spawned = [];
  let crashedOnce = false;

  class FlakyMockWorker {
    constructor() {
      this.onmessage = null;
      this.onerror = null;
      this.terminated = false;
      this.timers = new Set();
      spawned.push(this);
    }

    postMessage(msg) {
      const shouldCrash = !crashedOnce && msg.id === 1;
      if (shouldCrash) crashedOnce = true;

      const t = setTimeout(() => {
        this.timers.delete(t);
        if (this.terminated) return;
        if (shouldCrash) {
          this.onerror?.({ message: 'Simulated browser worker crash' });
          return;
        }
        try {
          const decoded = decodeS6k(msg.bytes);
          this.onmessage?.({ data: { id: msg.id, ok: true, decoded } });
        } catch (err) {
          this.onmessage?.({
            data: {
              id: msg.id,
              ok: false,
              error: { name: err.name, message: err.message, code: err.code ?? null },
            },
          });
        }
      }, 5);
      this.timers.add(t);
    }

    terminate() {
      this.terminated = true;
      for (const t of this.timers) clearTimeout(t);
      this.timers.clear();
    }
  }

  const corrupt = new Uint8Array(PRESET_BINS[2]);
  corrupt[corrupt.length - 1] ^= 0xff;

  await withMockGlobalWorker(FlakyMockWorker, async () => {
    const pool = new S6kDecodeWorkerPool({ maxWorkers: 2 });
    try {
      const settled = await withTimeout(
        Promise.allSettled([
          pool.decode(PRESET_BINS[0]), // id=1 -> fatal worker crash
          pool.decode(PRESET_BINS[1]), // id=2 -> ok
          pool.decode(corrupt),        // id=3 -> CRC/format reject
          pool.decode(PRESET_BINS[3]), // id=4 -> ok
          pool.decode(PRESET_BINS[4]), // id=5 -> ok
          pool.decode(PRESET_BINS[5]), // id=6 -> ok
        ]),
        3000,
        'flaky worker recovery',
      );

      assert.equal(settled[0].status, 'rejected');
      assert.match(settled[0].reason.message, /Simulated browser worker crash/);
      assert.equal(spawned[0].terminated, true, 'Crashed worker must be terminated');

      assert.equal(settled[1].status, 'fulfilled');
      assert.deepEqual(settled[1].value, SYNC_REFS[1]);

      assert.equal(settled[2].status, 'rejected');
      assert.match(settled[2].reason.message, /crc|invalid|format|magic/i);

      assert.equal(settled[3].status, 'fulfilled');
      assert.deepEqual(settled[3].value, SYNC_REFS[3]);
      assert.equal(settled[4].status, 'fulfilled');
      assert.deepEqual(settled[4].value, SYNC_REFS[4]);
      assert.equal(settled[5].status, 'fulfilled');
      assert.deepEqual(settled[5].value, SYNC_REFS[5]);

      assert.ok(pool.stats().activeWorkers <= 2, 'Active workers must remain capped at maxWorkers');

      // Pool remains healthy for subsequent jobs
      const followUp = await pool.decode(PRESET_BINS[6]);
      assert.deepEqual(followUp, SYNC_REFS[6]);
    } finally {
      pool.terminate();
      assert.equal(spawned.every((w) => w.terminated), true);
    }
  });
});

test('Worker pool terminate() during spawn, in-flight, and async Node spawn leaks zero workers and hangs zero promises', async (t) => {
  await t.test('re-entrant terminate() inside browser Worker constructor', async () => {
    const spawned = [];
    let poolRef = null;

    class TerminateDuringCtorWorker {
      constructor() {
        this.onmessage = null;
        this.onerror = null;
        this.terminated = false;
        this.postCalls = 0;
        spawned.push(this);
        poolRef.terminate();
      }

      postMessage() {
        this.postCalls++;
      }

      terminate() {
        this.terminated = true;
      }
    }

    await withMockGlobalWorker(TerminateDuringCtorWorker, async () => {
      poolRef = new S6kDecodeWorkerPool({ maxWorkers: 2 });
      const p = poolRef.decode(PRESET_BINS[0]);
      await assert.rejects(() => withTimeout(p, 1000, 'terminate during ctor'), /terminated/i);
      assert.equal(spawned.length, 1);
      assert.equal(spawned[0].terminated, true, 'Worker constructed during terminate must be terminated');
      assert.equal(spawned[0].postCalls, 0, 'Must not postMessage to worker after terminate');
      assert.equal(poolRef.stats().activeWorkers, 0);
      assert.equal(poolRef.stats().terminated, true);
    });
  });

  await t.test('terminate() while jobs are in-flight and queued + late stale messages ignored', async () => {
    const spawned = [];

    class HangingMockWorker {
      constructor() {
        this.onmessage = null;
        this.onerror = null;
        this.terminated = false;
        this.lastMsg = null;
        spawned.push(this);
      }

      postMessage(msg) {
        this.lastMsg = msg;
      }

      terminate() {
        this.terminated = true;
      }
    }

    await withMockGlobalWorker(HangingMockWorker, async () => {
      const pool = new S6kDecodeWorkerPool({ maxWorkers: 2 });
      const promises = PRESET_BINS.slice(0, 6).map((b) => pool.decode(b));
      assert.equal(spawned.length, 2);
      assert.equal(pool.stats().queuedJobs, 4);

      pool.terminate();
      // Idempotent second terminate call
      pool.terminate();

      const results = await withTimeout(
        Promise.allSettled(promises),
        1000,
        'terminate rejects all in-flight and queued jobs',
      );
      for (const r of results) {
        assert.equal(r.status, 'rejected');
        assert.match(r.reason.message, /terminated/i);
      }
      assert.equal(spawned.every((w) => w.terminated), true);
      assert.equal(pool.stats().activeWorkers, 0);
      assert.equal(pool.stats().queuedJobs, 0);

      // Late messages/errors after terminate must be silently ignored
      for (const w of spawned) {
        w.onmessage?.({ data: { id: w.lastMsg.id, ok: true, decoded: SYNC_REFS[0] } });
        w.onerror?.({ message: 'late error after terminate' });
      }
      assert.equal(pool.stats().decodedCount, 0);

      // Subsequent decode rejects immediately
      await assert.rejects(() => pool.decode(PRESET_BINS[0]), /terminated/i);
    });
  });

  await t.test('terminate() during async Node worker_threads spawn rejects cleanly without leaking workers', async () => {
    // Ensure globalThis.Worker is absent so pool takes the async Node worker_threads spawn path
    assert.equal(typeof globalThis.Worker, 'undefined');
    const pool = new S6kDecodeWorkerPool({ maxWorkers: 2 });
    const p1 = pool.decode(PRESET_BINS[0]);
    const p2 = pool.decode(PRESET_BINS[1]);
    pool.terminate();

    const settled = await withTimeout(Promise.allSettled([p1, p2]), 2000, 'terminate during async node spawn');
    for (const r of settled) {
      assert.equal(r.status, 'rejected');
      assert.match(r.reason.message, /terminated/i);
    }

    // Allow the pending dynamic import('node:worker_threads') microtask to settle
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(pool.stats().activeWorkers, 0);
    assert.equal(pool._spawning, 0);
  });
});

test('Worker constructor error respects fallbackMainThread option', async () => {
  class ThrowingWorker {
    constructor() {
      throw new Error('CSP blocked module worker');
    }
  }

  await withMockGlobalWorker(ThrowingWorker, async () => {
    const fallbackPool = new S6kDecodeWorkerPool({ maxWorkers: 2, fallbackMainThread: true });
    try {
      const dec = await fallbackPool.decode(PRESET_BINS[0]);
      assert.deepEqual(dec, SYNC_REFS[0]);
      assert.equal(fallbackPool.stats().mode, 'main-thread-fallback');
      assert.equal(fallbackPool.stats().decodedCount, 1);
    } finally {
      fallbackPool.terminate();
    }

    const strictPool = new S6kDecodeWorkerPool({ maxWorkers: 2, fallbackMainThread: false });
    try {
      await assert.rejects(() => strictPool.decode(PRESET_BINS[0]), /CSP blocked module worker/);
    } finally {
      strictPool.terminate();
    }
  });
});

test('v7.1 W08: Importing gelatin-synth6k / s6k-worker-decode inside an unrelated worker does NOT hijack parentPort', async () => {
  const sdkUrl = pathToFileURL(path.join(ROOT, 'src/gelatin-synth6k.js')).href;
  const workerCode = `
    import { parentPort } from 'node:worker_threads';
    await import(${JSON.stringify(sdkUrl)});
    parentPort.on('message', (msg) => {
      if (msg && msg.type === 'ping') {
        parentPort.postMessage({ type: 'pong', value: msg.value + 1 });
      }
    });
    parentPort.postMessage({ type: 'ready' });
  `;
  const w = new NodeWorker(workerCode, { eval: true });
  const received = [];
  try {
    await withTimeout(
      new Promise((resolve, reject) => {
        w.on('error', reject);
        w.on('message', (msg) => {
          if (msg.type === 'ready') {
            w.postMessage({ type: 'ping', value: 41 });
            return;
          }
          received.push(msg);
          if (msg.type === 'pong') {
            setTimeout(resolve, 40);
          }
        });
      }),
      4000,
      'unrelated worker ping-pong',
    );
    assert.deepEqual(received, [{ type: 'pong', value: 42 }], 'Unrelated worker received unsolicited messages from s6k-worker-decode!');
  } finally {
    await w.terminate();
  }
});

test('v7.1 W09: Node process using decodeS6kAsync exits cleanly without calling terminateDefaultDecodePool()', () => {
  const sdkUrl = pathToFileURL(path.join(ROOT, 'src/gelatin-synth6k.js')).href;
  const presetPath = path.join(ROOT, PRESET_FILES[0]);
  const script = `
    import { readFileSync } from 'node:fs';
    import { decodeS6kAsync } from ${JSON.stringify(sdkUrl)};
    const dec = await decodeS6kAsync(readFileSync(${JSON.stringify(presetPath)}));
    console.log(dec.slug);
  `;
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(res.error ?? null, null, `Child process hung or errored: ${res.error}`);
  assert.equal(res.status, 0, `Expected exit 0, got ${res.status}: ${res.stderr}`);
  assert.equal(res.stdout.trim(), SYNC_REFS[0].slug);
});

test('v7.1 W10: Per-call fallbackMainThread option is respected on shared default pool (true->false and false->true)', async () => {
  class ThrowingWorker {
    constructor() {
      throw new Error('CSP blocked module worker');
    }
  }

  await withMockGlobalWorker(ThrowingWorker, async () => {
    // 1. Default pool initialized with fallbackMainThread: true, then overridden to false
    terminateDefaultDecodePool();
    try {
      const ok = await decodeS6kAsync(PRESET_BINS[0], { fallbackMainThread: true });
      assert.deepEqual(ok, SYNC_REFS[0]);
      await assert.rejects(
        () => decodeS6kAsync(PRESET_BINS[1], { fallbackMainThread: false }),
        /CSP blocked module worker|Worker unavailable/i,
        'Second call with fallbackMainThread: false MUST reject instead of sticking to true',
      );
    } finally {
      terminateDefaultDecodePool();
    }

    // 2. Default pool initialized with fallbackMainThread: false, then overridden to true
    try {
      await assert.rejects(
        () => decodeS6kAsync(PRESET_BINS[0], { fallbackMainThread: false }),
        /CSP blocked module worker/i,
      );
      const ok2 = await decodeS6kAsync(PRESET_BINS[1], { fallbackMainThread: true });
      assert.deepEqual(ok2, SYNC_REFS[1]);
    } finally {
      terminateDefaultDecodePool();
    }
  });
});
