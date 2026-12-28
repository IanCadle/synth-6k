// Native Dawn WebGPU Device Helper for Synth-6K (Node CLI, Tests & Verification)
import { pathToFileURL } from 'node:url';

export const DEFAULT_DAWN_PATH = process.env.SYNTH6K_DAWN
  || process.env.GENESIS_DAWN
  || '';

export async function createDawnDevice({ requireBC = false, requireASTC = false, requireTimestampQuery = false } = {}) {
  let mod;
  if (DEFAULT_DAWN_PATH) {
    mod = await import(pathToFileURL(DEFAULT_DAWN_PATH).href);
  } else {
    try {
      mod = await import('webgpu');
    } catch (err) {
      throw new Error(
        `Node WebGPU (Dawn) not found (${err?.message || err}). Install devDependencies via \`npm ci\` or set SYNTH6K_DAWN=/path/to/webgpu/index.js.`,
      );
    }
  }
  const { create, globals } = mod;
  Object.assign(globalThis, globals);
  const gpu = create([]);
  let adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
  let isSoftwareFallback = false;
  if (!adapter) adapter = await gpu.requestAdapter();
  if (!adapter) {
    adapter = await gpu.requestAdapter({ forceFallbackAdapter: true });
    isSoftwareFallback = Boolean(adapter);
  }
  if (!adapter) throw new Error('No WebGPU adapter found (GPU or software Vulkan/Lavapipe required)');
  if (
    adapter.info?.isFallbackAdapter
    || adapter.isFallbackAdapter
    || /llvmpipe|lavapipe|swiftshader|software/i.test(`${adapter.info?.device ?? ''} ${adapter.info?.description ?? ''}`)
  ) {
    isSoftwareFallback = true;
  }

  const requiredFeatures = [];
  if (adapter.features.has('texture-compression-bc')) {
    requiredFeatures.push('texture-compression-bc');
  } else if (requireBC) {
    throw new Error('Adapter does not support texture-compression-bc');
  }
  if (adapter.features.has('texture-compression-astc')) {
    requiredFeatures.push('texture-compression-astc');
  } else if (requireASTC) {
    throw new Error('Adapter does not support texture-compression-astc');
  }
  if (adapter.features.has('timestamp-query')) {
    requiredFeatures.push('timestamp-query');
  } else if (requireTimestampQuery) {
    throw new Error('Adapter does not support timestamp-query');
  }

  const device = await adapter.requestDevice({ requiredFeatures });
  device.addEventListener?.('uncapturederror', (e) => {
    console.error('[Dawn uncapturederror]', e.error?.message || e);
  });
  // Pin native handles on globalThis so V8 GC never finalizes gpu/adapter prematurely
  globalThis.__s6kDawnHandles = [gpu, adapter, device];
  return {
    gpu,
    adapter,
    device,
    isSoftwareFallback,
    supportsBC: device.features.has('texture-compression-bc'),
    supportsASTC: device.features.has('texture-compression-astc'),
    supportsTimestampQuery: device.features.has('timestamp-query'),
  };
}
