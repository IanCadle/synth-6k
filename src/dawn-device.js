// Native Dawn WebGPU Device Helper for Synth-6K v2 (Node CLI, Extractor & Verification)
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULT_DAWN_PATH = process.env.SYNTH6K_DAWN
  || process.env.GENESIS_DAWN
  || '';

export async function createDawnDevice({ requireBC = false } = {}) {
  let mod;
  if (DEFAULT_DAWN_PATH) {
    mod = await import(pathToFileURL(DEFAULT_DAWN_PATH).href);
  } else {
    try {
      mod = await import('webgpu');
    } catch {
      const localFallback = path.join(os.homedir(), '.gemini/antigravity/scratch/gelatin-ultra-water-native/.vite/gpu/node_modules/webgpu/index.js');
      try {
        mod = await import(pathToFileURL(localFallback).href);
      } catch {
        throw new Error('Node WebGPU (Dawn) not found. Install it via `npm i -D webgpu` or set SYNTH6K_DAWN=/path/to/webgpu/index.js');
      }
    }
  }
  const { create, globals } = mod;
  Object.assign(globalThis, globals);
  const gpu = create([]);
  const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('No high-performance WebGPU adapter found');

  const requiredFeatures = [];
  if (adapter.features.has('texture-compression-bc')) {
    requiredFeatures.push('texture-compression-bc');
  } else if (requireBC) {
    throw new Error('Adapter does not support texture-compression-bc');
  }

  const device = await adapter.requestDevice({ requiredFeatures });
  device.addEventListener?.('uncapturederror', (e) => {
    console.error('[Dawn uncapturederror]', e.error?.message || e);
  });
  // Pin native handles on globalThis so V8 GC never finalizes gpu/adapter prematurely
  globalThis.__s6kDawnHandles = [gpu, adapter, device];
  return { gpu, adapter, device, supportsBC: device.features.has('texture-compression-bc') };
}
