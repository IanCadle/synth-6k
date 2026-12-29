// Synth-6K v6.6.1 README Examples Verification Suite (D5)
// Verifies that the public README.md usage snippets actually execute cleanly against real presets
// and Dawn WebGPU with 0 B GPU VRAM leak (Lavapipe CI safe):
//  1. README.md static snippet audit (confirms D5 applySurfaceEdit signature & options stay valid)
//  2. optimiseMaterials() + decodeS6kAsync() + bakeGelatinMaterial() + releaseScratch()
//  3. bakeMaterial({ antiRepeat }) + exact README applySurfaceEdit(wall.tex0, wall.tex1, { x, y, normalized, radius, wetness, roughBias, heightDelta })
//  4. bakeAtlasArray() + createVirtualCache()
//  5. synth-6k/micro-detail: getMicroDetailWgsl(), inferMicroDetailParams(), packMicroDetailUniform() + live Dawn WGSL pipeline compile
//  6. Strict 0 B GPU VRAM leak check after dispose()

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createDawnDevice } from '../src/dawn-device.js';
import { createGelatinSynth6k } from '../src/gelatin-synth6k.js';
import {
  S6K_MICRO_DETAIL_MODE,
  getMicroDetailWgsl,
  inferMicroDetailParams,
  packMicroDetailUniform,
} from '../src/s6k-micro-detail.js';
import { candidatesFromBenchmarkJson, optimiseMaterials } from '../src/s6k-pack-planner.js';
import { decodeS6kAsync, terminateDefaultDecodePool } from '../src/s6k-worker-decode.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('1. README.md D5 painting example uses valid (tex0, tex1, { x, y, normalized, radius, wetness, roughBias, heightDelta }) API', () => {
  const readme = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.match(
    readme,
    /applySurfaceEdit\s*\(\s*wall\.tex0\s*,\s*wall\.tex1\s*,\s*\{[\s\S]*?x:\s*0\.5[\s\S]*?y:\s*0\.5[\s\S]*?normalized:\s*true[\s\S]*?radius:\s*0\.08[\s\S]*?wetness:\s*0\.85[\s\S]*?roughBias:\s*-0\.5[\s\S]*?heightDelta:\s*-0\.1[\s\S]*?\}\s*\)/,
    'README.md applySurfaceEdit example must pass (wall.tex0, wall.tex1, { x, y, normalized: true, radius, wetness, roughBias, heightDelta })',
  );
  assert.equal(/\bcenterU\b/.test(readme), false, 'README.md must not reference nonexistent centerU option');
  assert.equal(/\bcenterV\b/.test(readme), false, 'README.md must not reference nonexistent centerV option');
  assert.equal(/\broughnessDelta\b/.test(readme), false, 'README.md must not reference nonexistent roughnessDelta option');
  assert.equal(/\bsel\.presetUrl\b/.test(readme), false, 'README.md must not reference undefined sel.presetUrl (P05)');
  assert.match(readme, /budgetBytes:\s*5613472/, 'README.md planner snippet must use exact ETC1S byte budget 5613472 (P05)');
  assert.match(readme, /sel\.url/, 'README.md planner snippet must resolve sel.url (P05)');
});

test('2. README.md executable API flows on Dawn WebGPU: planner, antiRepeat + applySurfaceEdit, atlas + vcache, micro-detail WGSL (0 B VRAM leak)', async (t) => {
  let dawn;
  try {
    dawn = await createDawnDevice();
  } catch (err) {
    if (!process.env.VK_ICD_FILENAMES && /No WebGPU adapter/i.test(String(err?.message || err))) {
      t.skip(`No WebGPU adapter in CPU-only environment (${err.message})`);
      return;
    }
    throw err;
  }

  const { device } = dawn;
  const s6k = createGelatinSynth6k(device, { label: 'readme-examples-test' });
  const redBrickBlueprintBytes = new Uint8Array(readFileSync(path.join(ROOT, 'presets', 'blueprint', 'red_brick.s6k')));
  const sandDryClassicBytes = new Uint8Array(readFileSync(path.join(ROOT, 'presets', 'classic', 'sand_dry.s6k')));
  const benchJson = JSON.parse(readFileSync(path.join(ROOT, 'evidence', 'benchmark-vs-codecs.json'), 'utf8'));

  try {
    // Flow A: optimiseMaterials + decodeS6kAsync + bakeGelatinMaterial + releaseScratch
    const sceneCandidates = candidatesFromBenchmarkJson(benchJson, ['blueprint', 'ntc']);
    const plan = optimiseMaterials(sceneCandidates, {
      budgetMiB: 5.35,
      priority: 'balanced',
      preserveTypography: true,
    });
    assert.ok(plan.selections.length >= 10, `Expected >= 10 planned materials, got ${plan.selections.length}`);
    assert.ok(plan.totalMiB <= 5.35 + 1e-6, `Planned pack ${plan.totalMiB} MiB exceeded 5.35 MiB budget`);

    const decoded = await decodeS6kAsync(redBrickBlueprintBytes);
    const gltfMat = await s6k.bakeGelatinMaterial(decoded, { size: 128, format: 'auto', includeHeight: true });
    try {
      assert.ok(gltfMat.baseColorTexture && gltfMat.normalTexture && gltfMat.metallicRoughnessTexture && gltfMat.heightTexture);
      assert.ok(gltfMat.microDetailDefault && gltfMat.microDetailDefault.mode === S6K_MICRO_DETAIL_MODE.GRANULAR);
    } finally {
      gltfMat.dispose();
    }
    s6k.releaseScratch();

    // Flow B (D5): README antiRepeat bakeMaterial + exact applySurfaceEdit snippet (auto format AND rgba8 pixel check)
    const wall = await s6k.bakeMaterial(redBrickBlueprintBytes, {
      size: 256,
      format: 'auto',
      antiRepeat: { enabled: true, uvRepeat: 4.0, seed: 7 },
    });
    try {
      const editRes = await s6k.applySurfaceEdit(wall.tex0, wall.tex1, {
        x: 0.5, y: 0.5, normalized: true, radius: 0.08,
        wetness: 0.85, roughBias: -0.5, heightDelta: -0.1,
      });
      assert.ok(editRes.dirtyTiles > 0, `Expected dirtyTiles > 0, got ${editRes.dirtyTiles}`);
      assert.ok(editRes.dirtyTiles < editRes.totalTiles, `Expected localized edit (< ${editRes.totalTiles} tiles), got ${editRes.dirtyTiles}`);
      assert.ok(editRes.touchedFraction > 0 && editRes.touchedFraction < 1);
    } finally {
      wall.destroy();
    }

    const wallRgba = await s6k.bakeMaterial(redBrickBlueprintBytes, {
      size: 128,
      format: 'rgba8',
      generateMips: false,
      antiRepeat: { enabled: true, uvRepeat: 4.0, seed: 7 },
    });
    try {
      const before0 = await s6k.baker.readTextureMipRGBA8(wallRgba.tex0, 0, 128);
      await s6k.applySurfaceEdit(wallRgba.tex0, wallRgba.tex1, {
        x: 0.5, y: 0.5, normalized: true, radius: 0.08,
        wetness: 0.85, roughBias: -0.5, heightDelta: -0.1,
      });
      const after0 = await s6k.baker.readTextureMipRGBA8(wallRgba.tex0, 0, 128);

      // Corner pixel (0, 0) outside dirty tiles must remain bit-exact untouched
      for (let c = 0; c < 4; c++) {
        assert.equal(after0[c], before0[c], `Corner pixel channel ${c} must remain untouched`);
      }
      // Center pixel (64, 64) inside stamp must visibly change (wetness/roughBias reduces roughness in alpha)
      const ctrOff = (64 * 128 + 64) * 4;
      let maxCenterDelta = 0;
      for (let c = 0; c < 4; c++) {
        maxCenterDelta = Math.max(maxCenterDelta, Math.abs(after0[ctrOff + c] - before0[ctrOff + c]));
      }
      assert.ok(maxCenterDelta > 10, `Expected center stamp delta > 10, got ${maxCenterDelta}`);
    } finally {
      wallRgba.destroy();
    }

    // Flow C: bakeAtlasArray + createVirtualCache
    const atlas = await s6k.bakeAtlasArray([
      { preset: sandDryClassicBytes, albedoRoughLayer: 0, normalAoHeightLayer: 1 },
      { preset: redBrickBlueprintBytes, albedoRoughLayer: 2, normalAoHeightLayer: 3, auxChannel: 0 },
    ], { size: 128, format: 'auto', generateMips: true, totalLayers: 5, auxLayer: 4, pipeline: true });
    try {
      assert.equal(atlas.layerCount, 5);
      assert.ok(atlas.mipCount > 1);
      assert.equal(atlas.auxLayer, 4);
    } finally {
      atlas.dispose();
    }

    const vcache = s6k.createVirtualCache({ maxMaterials: 4, poolSlots: 4, tileSize: 128 });
    try {
      await vcache.registerMaterial(0, redBrickBlueprintBytes);
      const tile = await vcache.ensureQuadrant(0, 1, 2);
      assert.ok(tile && Number.isInteger(tile.slot) && tile.slot >= 0);
    } finally {
      vcache.dispose();
    }

    // Flow D: synth-6k/micro-detail WGSL library + inferMicroDetailParams + packMicroDetailUniform
    const microParams = inferMicroDetailParams(decoded);
    const microUniform = packMicroDetailUniform(microParams);
    assert.ok(microUniform instanceof Float32Array && microUniform.length === 8);
    assert.equal(microUniform[0], S6K_MICRO_DETAIL_MODE.GRANULAR);

    const microShaderCode = `${getMicroDetailWgsl()}\n
struct MicroU { params0: vec4f, params1: vec4f };
@group(0) @binding(0) var<uniform> mu: MicroU;
@vertex fn vs_main(@builtin(vertex_index) vid: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(p[vid], 0.0, 1.0);
}
@fragment fn fs_main() -> @location(0) vec4f {
  let fp = s6k_micro_detail_footprint(vec2f(0.0625, 0.0), vec2f(0.0, 0.0625), mu.params0, mu.params1);
  let em = s6k_micro_detail_edge_mask(vec4f(0.5), vec4f(0.5), vec4f(0.5), vec4f(0.5), vec4f(0.5));
  return s6k_micro_detail_apply(vec2<i32>(1, 2), vec2f(0.25, 0.75), vec2<u32>(1024u, 1024u), 0u, 7u, fp, vec3f(0.0, 0.0, 1.0), 0.65, 1.0, em, 1.0, mu.params0, mu.params1);
}`;
    device.pushErrorScope('validation');
    const mod = device.createShaderModule({ label: 'readme-micro-detail', code: microShaderCode });
    await device.createRenderPipelineAsync({
      label: 'readme-micro-detail-pipe',
      layout: 'auto',
      vertex: { module: mod, entryPoint: 'vs_main' },
      fragment: { module: mod, entryPoint: 'fs_main', targets: [{ format: 'rgba8unorm' }] },
      primitive: { topology: 'triangle-list' },
    });
    const valErr = await device.popErrorScope();
    assert.equal(valErr, null, `Micro-detail README WGSL validation error: ${valErr?.message}`);
  } finally {
    s6k.dispose();
    await terminateDefaultDecodePool();
  }

  const snap = s6k.vramSnapshot();
  assert.ok(snap, 'Expected VRAM ledger snapshot on standalone Dawn device');
  assert.equal(snap.liveBytes, 0, `Expected 0 B GPU leak after README examples, got ${snap.liveBytes} B`);
  assert.equal(snap.activeHandles, 0, `Expected 0 leaked GPU handles, got ${snap.activeHandles}`);
});
