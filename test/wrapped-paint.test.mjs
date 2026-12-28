// Synth-6K v6.5.0 Wrapped Surface Edit Baker Regression Suite
// Verifies toroidal seam/corner wrapping, unwrapped f64 tile rebasing (including tile >= 128),
// long-capsule CPU subdivision, clamped (wrap: false) clipping, BC7 compressed wrapped edits,
// strictly local disjoint 32x32 dirtyRects, zero double-application, and 0 B GPU VRAM leak.

import assert from 'node:assert/strict';
import test from 'node:test';
import { createDawnDevice } from '../src/dawn-device.js';
import { GpuResourceLedger, createGelatinSynth6k } from '../src/gelatin-synth6k.js';

const NEUTRAL_TEX0 = [128, 128, 128, 180]; // Mid-gray sRGB albedo + mid-high roughness
const NEUTRAL_TEX1 = [128, 128, 255, 128]; // Flat tangent normal + full AO + mid height

function makeFilledRgba(w, h, rgba) {
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = rgba[0];
    out[i + 1] = rgba[1];
    out[i + 2] = rgba[2];
    out[i + 3] = rgba[3];
  }
  return out;
}

function createNeutralRgbaPair(device, size) {
  const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
  const tex0 = device.createTexture({
    label: `test-wrap-tex0-${size}`,
    size: [size, size, 1],
    mipLevelCount: 1,
    format: 'rgba8unorm',
    usage,
  });
  const tex1 = device.createTexture({
    label: `test-wrap-tex1-${size}`,
    size: [size, size, 1],
    mipLevelCount: 1,
    format: 'rgba8unorm',
    usage,
  });
  const data0 = makeFilledRgba(size, size, NEUTRAL_TEX0);
  const data1 = makeFilledRgba(size, size, NEUTRAL_TEX1);
  device.queue.writeTexture({ texture: tex0, mipLevel: 0, origin: [0, 0, 0] }, data0, { bytesPerRow: size * 4, rowsPerImage: size }, [size, size, 1]);
  device.queue.writeTexture({ texture: tex1, mipLevel: 0, origin: [0, 0, 0] }, data1, { bytesPerRow: size * 4, rowsPerImage: size }, [size, size, 1]);
  return { tex0, tex1 };
}

function resetRectsToNeutral(device, tex0, tex1, rects) {
  for (const r of rects) {
    if (r.width <= 0 || r.height <= 0) continue;
    const p0 = makeFilledRgba(r.width, r.height, NEUTRAL_TEX0);
    const p1 = makeFilledRgba(r.width, r.height, NEUTRAL_TEX1);
    device.queue.writeTexture(
      { texture: tex0, mipLevel: 0, origin: [r.x, r.y, 0] },
      p0,
      { bytesPerRow: r.width * 4, rowsPerImage: r.height },
      [r.width, r.height, 1],
    );
    device.queue.writeTexture(
      { texture: tex1, mipLevel: 0, origin: [r.x, r.y, 0] },
      p1,
      { bytesPerRow: r.width * 4, rowsPerImage: r.height },
      [r.width, r.height, 1],
    );
  }
}

async function readRgbaPatch(device, tex, x, y, w, h) {
  const bytesPerRow = Math.ceil((w * 4) / 256) * 256;
  const byteLen = bytesPerRow * h;
  const stage = device.createBuffer({
    size: byteLen,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  try {
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer(
      { texture: tex, mipLevel: 0, origin: [x, y, 0] },
      { buffer: stage, offset: 0, bytesPerRow, rowsPerImage: h },
      [w, h, 1],
    );
    device.queue.submit([enc.finish()]);
    await stage.mapAsync(GPUMapMode.READ, 0, byteLen);
    const mapped = new Uint8Array(stage.getMappedRange(0, byteLen));
    const out = new Uint8Array(w * h * 4);
    for (let row = 0; row < h; row++) {
      out.set(mapped.subarray(row * bytesPerRow, row * bytesPerRow + w * 4), row * w * 4);
    }
    stage.unmap();
    return out;
  } finally {
    stage.destroy();
  }
}

// Assemble a contiguous (w x h) wrapped patch starting at (x0, y0) mod size (supports crossing X, Y, or both seams!)
async function readWrappedRgbaPatch(device, tex, size, x0, y0, w, h) {
  const sx = ((x0 % size) + size) % size;
  const sy = ((y0 % size) + size) % size;
  const xParts = sx + w <= size
    ? [{ src: sx, dst: 0, len: w }]
    : [{ src: sx, dst: 0, len: size - sx }, { src: 0, dst: size - sx, len: sx + w - size }];
  const yParts = sy + h <= size
    ? [{ src: sy, dst: 0, len: h }]
    : [{ src: sy, dst: 0, len: size - sy }, { src: 0, dst: size - sy, len: sy + h - size }];

  const out = new Uint8Array(w * h * 4);
  for (const yp of yParts) {
    for (const xp of xParts) {
      const sub = await readRgbaPatch(device, tex, xp.src, yp.src, xp.len, yp.len);
      for (let row = 0; row < yp.len; row++) {
        const srcOff = row * xp.len * 4;
        const dstOff = ((yp.dst + row) * w + xp.dst) * 4;
        out.set(sub.subarray(srcOff, srcOff + xp.len * 4), dstOff);
      }
    }
  }
  return out;
}

// GPU hardware BC7 decode helper (textureLoad -> RGBA8 storage texture -> CPU readback)
async function decodeCompressedTexToRgba(device, tex, size, layer = 0) {
  const code = `
    @group(0) @binding(0) var srcTex: texture_2d<f32>;
    @group(0) @binding(1) var dstTex: texture_storage_2d<rgba8unorm, write>;
    @compute @workgroup_size(8, 8, 1)
    fn cs_blit(@builtin(global_invocation_id) gid: vec3<u32>) {
      let d = textureDimensions(dstTex);
      if (gid.x >= d.x || gid.y >= d.y) { return; }
      textureStore(dstTex, vec2<i32>(gid.xy), textureLoad(srcTex, vec2<i32>(gid.xy), 0));
    }
  `;
  const mod = device.createShaderModule({ code });
  const pipe = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: mod, entryPoint: 'cs_blit' } });
  const dst = device.createTexture({
    size: [size, size, 1],
    mipLevelCount: 1,
    format: 'rgba8unorm',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
  });
  try {
    const bg = device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: tex.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 }) },
        { binding: 1, resource: dst.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }) },
      ],
    });
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(pipe);
    pass.setBindGroup(0, bg);
    pass.dispatchWorkgroups(Math.ceil(size / 8), Math.ceil(size / 8), 1);
    pass.end();
    device.queue.submit([enc.finish()]);
    return await readRgbaPatch(device, dst, 0, 0, size, size);
  } finally {
    dst.destroy();
  }
}

function countDiffBytes(a, b) {
  assert.equal(a.length, b.length, `Buffer size mismatch: ${a.length} vs ${b.length}`);
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) diff++;
  }
  return diff;
}

function countNonNeutralBytes(buf, rgba) {
  let diff = 0;
  for (let i = 0; i < buf.length; i += 4) {
    if (buf[i] !== rgba[0]) diff++;
    if (buf[i + 1] !== rgba[1]) diff++;
    if (buf[i + 2] !== rgba[2]) diff++;
    if (buf[i + 3] !== rgba[3]) diff++;
  }
  return diff;
}

function assertStrictlyDisjointTileRects(rects, size, tile = 32) {
  assert.ok(Array.isArray(rects) && rects.length > 0, 'dirtyRects must be a non-empty array');
  for (let i = 0; i < rects.length; i++) {
    const a = rects[i];
    assert.ok(a.x >= 0 && a.y >= 0 && a.width > 0 && a.height > 0, `Invalid rect ${JSON.stringify(a)}`);
    assert.ok(a.x + a.width <= size && a.y + a.height <= size, `Rect out of bounds ${JSON.stringify(a)} for size=${size}`);
    assert.equal(a.x % tile, 0, `Rect x=${a.x} not aligned to ${tile}`);
    assert.equal(a.y % tile, 0, `Rect y=${a.y} not aligned to ${tile}`);
    assert.equal(a.width % tile, 0, `Rect width=${a.width} not aligned to ${tile}`);
    assert.equal(a.height % tile, 0, `Rect height=${a.height} not aligned to ${tile}`);
    for (let j = i + 1; j < rects.length; j++) {
      const b = rects[j];
      const overlapsX = a.x < b.x + b.width && b.x < a.x + a.width;
      const overlapsY = a.y < b.y + b.height && b.y < a.y + a.height;
      assert.equal(overlapsX && overlapsY, false, `dirtyRects[${i}] and dirtyRects[${j}] overlap: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
    }
  }
}

function inAnyRect(x, y, rects) {
  for (const r of rects) {
    if (x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height) return true;
  }
  return false;
}

test('Wrapped Surface Edit Baker (4096² seam/negative/tile-128/corner/clamped + 512² long-capsule & BC7 + 0 B VRAM leak)', async (t) => {
  const { device, supportsBC } = await createDawnDevice();
  const ledger = new GpuResourceLedger(device, { label: 'test-wrapped-paint' });
  const s6k = createGelatinSynth6k(device, { ledger });
  let disposed = false;

  try {
    await s6k.ensureReady({ living: true });

    const SIZE_4K = 4096;
    const pair4k = createNeutralRgbaPair(device, SIZE_4K);
    const strokeOpts = {
      shape: 'capsule',
      normalized: false,
      radius: 2,
      heightDelta: -0.36,
      wetness: 0.85,
      patina: 0.20,
      rimStrength: 0.30,
      wrap: true,
    };

    let refSeamPatch0;
    let refSeamPatch1;

    try {
    // -----------------------------------------------------------------------
    // 1. 4096² Seam Crossing x: 4095.5 -> 4096.5 vs interior reference
    // -----------------------------------------------------------------------
    await t.test('1. 4096² seam crossing (4095.5 -> 4096.5) matches interior reference byte-for-byte with local disjoint dirtyRects', async () => {
      // Interior reference stroke centered across (2047.5 -> 2048.5, y=2048)
      const refRes = await s6k.applySurfaceEdit(pair4k.tex0, pair4k.tex1, {
        ...strokeOpts,
        x: 2047.5, y: 2048,
        x2: 2048.5, y2: 2048,
      });
      assert.equal(refRes.dirtyRects.length, 1);
      assertStrictlyDisjointTileRects(refRes.dirtyRects, SIZE_4K);
      refSeamPatch0 = await readRgbaPatch(device, pair4k.tex0, 2040, 2040, 16, 16);
      refSeamPatch1 = await readRgbaPatch(device, pair4k.tex1, 2040, 2040, 16, 16);
      assert.ok(countNonNeutralBytes(refSeamPatch0, NEUTRAL_TEX0) > 16, 'Interior reference must modify tex0');
      assert.ok(countNonNeutralBytes(refSeamPatch1, NEUTRAL_TEX1) > 16, 'Interior reference must modify tex1');

      // Reset interior tiles back to exact neutral before seam crossing
      resetRectsToNeutral(device, pair4k.tex0, pair4k.tex1, refRes.dirtyRects);

      // Seam crossing stroke: 4095.5 -> 4096.5
      const seamRes = await s6k.applySurfaceEdit(pair4k.tex0, pair4k.tex1, {
        ...strokeOpts,
        x: 4095.5, y: 2048,
        x2: 4096.5, y2: 2048,
      });
      assert.equal(seamRes.dirtyRects.length, 2, `Expected 2 disjoint wrapped dirtyRects, got ${JSON.stringify(seamRes.dirtyRects)}`);
      assertStrictlyDisjointTileRects(seamRes.dirtyRects, SIZE_4K);
      for (const r of seamRes.dirtyRects) {
        assert.ok(r.width <= 64, `Expected strictly local wrapped rect width <= 64 (NOT 4096), got ${r.width}`);
      }
      const totalRectWidth = seamRes.dirtyRects.reduce((s, r) => s + r.width, 0);
      assert.ok(totalRectWidth <= 64, `Expected combined wrapped width <= 64, got ${totalRectWidth}`);
      assert.ok(seamRes.touchedFraction < 0.001, `Expected tiny touchedFraction < 0.001, got ${seamRes.touchedFraction}`);

      // Verify BOTH column 4095 AND column 0 (full wrapped 16x16 neighborhood) match interior reference byte-for-byte!
      const seamPatch0 = await readWrappedRgbaPatch(device, pair4k.tex0, SIZE_4K, 4088, 2040, 16, 16);
      const seamPatch1 = await readWrappedRgbaPatch(device, pair4k.tex1, SIZE_4K, 4088, 2040, 16, 16);
      assert.equal(countDiffBytes(seamPatch0, refSeamPatch0), 0, 'Seam crossing tex0 must match interior reference byte-for-byte');
      assert.equal(countDiffBytes(seamPatch1, refSeamPatch1), 0, 'Seam crossing tex1 must match interior reference byte-for-byte');

      // Verify column 0 specifically received the stroke (not left at neutral!)
      const col0Off = (8 * 16 + 8) * 4; // y=2048, x=0
      assert.notEqual(seamPatch1[col0Off + 3], NEUTRAL_TEX1[3], 'Column 0 height must be modified across seam');
      const col4095Off = (8 * 16 + 7) * 4; // y=2048, x=4095
      assert.notEqual(seamPatch1[col4095Off + 3], NEUTRAL_TEX1[3], 'Column 4095 height must be modified across seam');

      // Verify center column 2048 remains completely untouched!
      const center0 = await readRgbaPatch(device, pair4k.tex0, 2040, 2040, 16, 16);
      const center1 = await readRgbaPatch(device, pair4k.tex1, 2040, 2040, 16, 16);
      assert.equal(countNonNeutralBytes(center0, NEUTRAL_TEX0), 0, 'Center column 2048 tex0 must stay untouched');
      assert.equal(countNonNeutralBytes(center1, NEUTRAL_TEX1), 0, 'Center column 2048 tex1 must stay untouched');

      resetRectsToNeutral(device, pair4k.tex0, pair4k.tex1, seamRes.dirtyRects);
    });

    // -----------------------------------------------------------------------
    // 2. Negative Crossing (-0.5 -> 0.5) & Panned Past Tile 128 (+ Normalized UV)
    // -----------------------------------------------------------------------
    await t.test('2. 4096² negative crossing (-0.5 -> 0.5), tile-128 pan, and normalized UV pan match byte-for-byte', async () => {
      const variants = [
        {
          label: 'negative crossing (-0.5 -> 0.5)',
          edit: { ...strokeOpts, x: -0.5, y: 2048, x2: 0.5, y2: 2048 },
        },
        {
          label: 'panned past tile 128 (128*4096 + 4095.5 -> +4096.5)',
          edit: { ...strokeOpts, x: 128 * SIZE_4K + 4095.5, y: 2048, x2: 128 * SIZE_4K + 4096.5, y2: 2048 },
        },
        {
          label: 'normalized UV pan past tile 128',
          edit: {
            ...strokeOpts,
            normalized: true,
            radius: 2 / SIZE_4K,
            x: 128 + 4095.5 / SIZE_4K,
            y: 2048 / SIZE_4K,
            x2: 128 + 4096.5 / SIZE_4K,
            y2: 2048 / SIZE_4K,
          },
        },
        {
          label: 'reverse negative crossing (0.5 -> -0.5)',
          edit: { ...strokeOpts, x: 0.5, y: 2048, x2: -0.5, y2: 2048 },
        },
      ];

      for (const { label, edit } of variants) {
        const res = await s6k.applySurfaceEdit(pair4k.tex0, pair4k.tex1, edit);
        assert.equal(res.dirtyRects.length, 2, `[${label}] Expected 2 disjoint wrapped dirtyRects`);
        assertStrictlyDisjointTileRects(res.dirtyRects, SIZE_4K);
        for (const r of res.dirtyRects) {
          assert.ok(r.width <= 64, `[${label}] Expected local width <= 64, got ${r.width}`);
        }

        const p0 = await readWrappedRgbaPatch(device, pair4k.tex0, SIZE_4K, 4088, 2040, 16, 16);
        const p1 = await readWrappedRgbaPatch(device, pair4k.tex1, SIZE_4K, 4088, 2040, 16, 16);
        assert.equal(countDiffBytes(p0, refSeamPatch0), 0, `[${label}] tex0 mismatch vs seam reference`);
        assert.equal(countDiffBytes(p1, refSeamPatch1), 0, `[${label}] tex1 mismatch vs seam reference`);

        const center1 = await readRgbaPatch(device, pair4k.tex1, 2040, 2040, 16, 16);
        assert.equal(countNonNeutralBytes(center1, NEUTRAL_TEX1), 0, `[${label}] Center column 2048 must stay untouched`);

        resetRectsToNeutral(device, pair4k.tex0, pair4k.tex1, res.dirtyRects);
      }
    });

    // -----------------------------------------------------------------------
    // 3. 4096² Corner Stamp (4095.5, 4095.5): all 4 corners hit EXACTLY ONCE
    // -----------------------------------------------------------------------
    await t.test('3. 4096² corner stamp (4095.5, 4095.5) hits all 4 corners exactly once (zero double-application)', async () => {
      const cornerOpts = {
        shape: 'circle',
        normalized: false,
        radius: 2,
        heightDelta: -0.36,
        wetness: 0.85,
        patina: 0.20,
        rimStrength: 0.30,
        wrap: true,
      };

      // Interior reference stamp at (2047.5, 2047.5)
      const refRes = await s6k.applySurfaceEdit(pair4k.tex0, pair4k.tex1, {
        ...cornerOpts,
        x: 2047.5,
        y: 2047.5,
      });
      assert.equal(refRes.dirtyRects.length, 1);
      const refCorner0 = await readRgbaPatch(device, pair4k.tex0, 2040, 2040, 16, 16);
      const refCorner1 = await readRgbaPatch(device, pair4k.tex1, 2040, 2040, 16, 16);
      resetRectsToNeutral(device, pair4k.tex0, pair4k.tex1, refRes.dirtyRects);

      // Corner stamp at (4095.5, 4095.5)
      const res = await s6k.applySurfaceEdit(pair4k.tex0, pair4k.tex1, {
        ...cornerOpts,
        x: 4095.5,
        y: 4095.5,
      });
      assert.equal(res.dirtyRects.length, 4, `Expected 4 disjoint corner dirtyRects, got ${JSON.stringify(res.dirtyRects)}`);
      assertStrictlyDisjointTileRects(res.dirtyRects, SIZE_4K);
      assert.equal(res.dirtyTiles, 4, `Expected exactly 4 corner 32x32 tiles, got ${res.dirtyTiles}`);
      for (const r of res.dirtyRects) {
        assert.equal(r.width, 32);
        assert.equal(r.height, 32);
      }

      // Full wrapped 16x16 neighborhood spanning all 4 corners must match interior reference byte-for-byte!
      const wrapped0 = await readWrappedRgbaPatch(device, pair4k.tex0, SIZE_4K, 4088, 4088, 16, 16);
      const wrapped1 = await readWrappedRgbaPatch(device, pair4k.tex1, SIZE_4K, 4088, 4088, 16, 16);
      assert.equal(countDiffBytes(wrapped0, refCorner0), 0, 'Corner stamp tex0 must match single-pass interior reference byte-for-byte');
      assert.equal(countDiffBytes(wrapped1, refCorner1), 0, 'Corner stamp tex1 must match single-pass interior reference byte-for-byte');

      // Explicitly assert all 4 corner pixels (4095,4095), (0,4095), (4095,0), (0,0) received the edit!
      for (const [label, px, py] of [
        ['(4095,4095)', 7, 7],
        ['(0,4095)', 8, 7],
        ['(4095,0)', 7, 8],
        ['(0,0)', 8, 8],
      ]) {
        const off = (py * 16 + px) * 4;
        assert.notEqual(wrapped1[off + 3], NEUTRAL_TEX1[3], `Corner pixel ${label} height must be edited`);
        assert.equal(wrapped1[off + 3], refCorner1[off + 3], `Corner pixel ${label} must match single-pass peak (zero double-application)`);
      }

      // Interior (2048, 2048) remains untouched
      const center0 = await readRgbaPatch(device, pair4k.tex0, 2040, 2040, 16, 16);
      const center1 = await readRgbaPatch(device, pair4k.tex1, 2040, 2040, 16, 16);
      assert.equal(countNonNeutralBytes(center0, NEUTRAL_TEX0), 0);
      assert.equal(countNonNeutralBytes(center1, NEUTRAL_TEX1), 0);

      resetRectsToNeutral(device, pair4k.tex0, pair4k.tex1, res.dirtyRects);
    });

    // -----------------------------------------------------------------------
    // 4. 4096² Clamped (wrap: false) clips cleanly without wrapping onto col 0
    // -----------------------------------------------------------------------
    await t.test('4. 4096² clamped stroke (wrap: false) at (4095.5, 2048) clips cleanly with zero wrap onto column 0', async () => {
      const res = await s6k.applySurfaceEdit(pair4k.tex0, pair4k.tex1, {
        shape: 'circle',
        x: 4095.5,
        y: 2048,
        normalized: false,
        radius: 2,
        heightDelta: -0.36,
        wetness: 0.85,
        wrap: false,
      });
      assert.equal(res.dirtyRects.length, 1, `Expected 1 clipped dirtyRect for wrap:false, got ${JSON.stringify(res.dirtyRects)}`);
      assertStrictlyDisjointTileRects(res.dirtyRects, SIZE_4K);
      assert.equal(res.dirtyRects[0].x, SIZE_4K - 32);
      assert.equal(res.dirtyRects[0].width, 32);

      // Right edge x=4095 IS edited
      const rightEdge1 = await readRgbaPatch(device, pair4k.tex1, 4088, 2040, 8, 16);
      assert.ok(countNonNeutralBytes(rightEdge1, NEUTRAL_TEX1) > 0, 'Clamped right edge must be modified');

      // Left edge col 0 (x=0..15) has EXACTLY 0 modified bytes!
      const leftEdge0 = await readRgbaPatch(device, pair4k.tex0, 0, 2040, 16, 16);
      const leftEdge1 = await readRgbaPatch(device, pair4k.tex1, 0, 2040, 16, 16);
      assert.equal(countNonNeutralBytes(leftEdge0, NEUTRAL_TEX0), 0, 'Clamped stroke must NOT wrap onto column 0 (tex0)');
      assert.equal(countNonNeutralBytes(leftEdge1, NEUTRAL_TEX1), 0, 'Clamped stroke must NOT wrap onto column 0 (tex1)');

      // Completely out-of-bounds clamped stroke is a clean no-op
      const oobRes = await s6k.applySurfaceEdit(pair4k.tex0, pair4k.tex1, {
        shape: 'circle',
        x: -100,
        y: 2048,
        normalized: false,
        radius: 4,
        wrap: false,
      });
      assert.equal(oobRes.dirtyRects.length, 0);
      assert.equal(oobRes.dirtyTiles, 0);
      assert.equal(oobRes.touchedFraction, 0);

      resetRectsToNeutral(device, pair4k.tex0, pair4k.tex1, res.dirtyRects);
    });
  } finally {
    pair4k.tex0.destroy();
    pair4k.tex1.destroy();
  }

  // -------------------------------------------------------------------------
  // 5. 512² Long Wrapped Capsule Subdivision (|dx| > W/2)
  // -------------------------------------------------------------------------
  await t.test('5. 512² long wrapped capsule (|dx| > W/2) subdivides cleanly along the true wrapped arc', async () => {
    const SIZE = 512;
    const pair = createNeutralRgbaPair(device, SIZE);
    try {
      // Stroke spanning x = 400 -> 720 (dx = +320 > 256 = W/2), wrapping across x = 0 to x = 208
      const res = await s6k.applySurfaceEdit(pair.tex0, pair.tex1, {
        shape: 'capsule',
        x: 400,
        y: 256,
        x2: 720,
        y2: 256,
        normalized: false,
        radius: 4,
        heightDelta: -0.35,
        wetness: 0.80,
        wrap: true,
      });
      assert.ok(res.dirtyRects.length >= 2);
      assert.ok(res.dirtyTiles <= res.totalTiles);
      assert.ok(res.touchedFraction <= 1.0);

      const row = await readRgbaPatch(device, pair.tex1, 0, 256, SIZE, 1);
      // Every point along the wrapped arc [400..511] U [0..208] must be depressed
      for (const px of [400, 460, 511, 0, 80, 160, 208]) {
        assert.ok(row[px * 4 + 3] < NEUTRAL_TEX1[3] - 20, `Long wrapped capsule missed x=${px}: h=${row[px * 4 + 3]}`);
      }
      // Opposite untouched gap around x=304 must stay completely neutral
      for (const px of [260, 304, 350]) {
        assert.equal(row[px * 4 + 3], NEUTRAL_TEX1[3], `Long wrapped capsule painted wrong arc at x=${px}: h=${row[px * 4 + 3]}`);
      }
    } finally {
      pair.tex0.destroy();
      pair.tex1.destroy();
    }
  });

  // -------------------------------------------------------------------------
  // 6. 512² BC7 Compressed Wrapped Seam + Corner Edit (guarded by supportsBC)
  // -------------------------------------------------------------------------
  await t.test('6. 512² BC7 compressed wrapped seam & corner edits update wrapped blocks with 0 untouched pixel diff', async (tBc) => {
    if (!supportsBC) {
      tBc.skip('GPU adapter does not support texture-compression-bc');
      return;
    }
    const SIZE = 512;
    const bcUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST;
    const tex0 = device.createTexture({ label: 'test-wrap-bc0', size: [SIZE, SIZE, 1], mipLevelCount: 1, format: 'bc7-rgba-unorm', usage: bcUsage });
    const tex1 = device.createTexture({ label: 'test-wrap-bc1', size: [SIZE, SIZE, 1], mipLevelCount: 1, format: 'bc7-rgba-unorm', usage: bcUsage });
    try {
      const neutral0 = makeFilledRgba(SIZE, SIZE, NEUTRAL_TEX0);
      const neutral1 = makeFilledRgba(SIZE, SIZE, NEUTRAL_TEX1);
      await s6k.encodeLayerToTexture(tex0, 0, neutral0, { size: SIZE, generateMips: false, colorSpace: 'linear' });
      await s6k.encodeLayerToTexture(tex1, 0, neutral1, { size: SIZE, generateMips: false, colorSpace: 'linear' });

      const pre0 = await decodeCompressedTexToRgba(device, tex0, SIZE);
      const pre1 = await decodeCompressedTexToRgba(device, tex1, SIZE);

      // Wrapped seam stroke across x: 511.5 -> 512.5 on BC7
      const seamRes = await s6k.applySurfaceEdit(tex0, tex1, {
        shape: 'capsule',
        x: 511.5, y: 256,
        x2: 512.5, y2: 256,
        normalized: false,
        radius: 6,
        heightDelta: -0.36,
        wetness: 0.85,
        rimStrength: 0.25,
        wrap: true,
      });
      assert.equal(seamRes.dirtyRects.length, 2, `Expected 2 BC7 wrapped dirtyRects, got ${JSON.stringify(seamRes.dirtyRects)}`);
      assertStrictlyDisjointTileRects(seamRes.dirtyRects, SIZE);
      for (const r of seamRes.dirtyRects) {
        assert.ok(r.width <= 64, `Expected local BC7 wrapped rect width <= 64, got ${r.width}`);
      }

      const postSeam0 = await decodeCompressedTexToRgba(device, tex0, SIZE);
      const postSeam1 = await decodeCompressedTexToRgba(device, tex1, SIZE);

      // Check 0 modified pixels outside seamRes.dirtyRects + BOTH col 0 & col 511 modified
      let outside0 = 0;
      let outside1 = 0;
      for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
          if (inAnyRect(x, y, seamRes.dirtyRects)) continue;
          const i = (y * SIZE + x) * 4;
          if (postSeam0[i] !== pre0[i] || postSeam0[i + 1] !== pre0[i + 1] || postSeam0[i + 2] !== pre0[i + 2] || postSeam0[i + 3] !== pre0[i + 3]) outside0++;
          if (postSeam1[i] !== pre1[i] || postSeam1[i + 1] !== pre1[i + 1] || postSeam1[i + 2] !== pre1[i + 2] || postSeam1[i + 3] !== pre1[i + 3]) outside1++;
        }
      }
      assert.equal(outside0, 0, `BC7 wrapped seam modified ${outside0} pixels outside dirtyRects (tex0)`);
      assert.equal(outside1, 0, `BC7 wrapped seam modified ${outside1} pixels outside dirtyRects (tex1)`);
      const hCol0 = postSeam1[(256 * SIZE + 0) * 4 + 3];
      const hCol511 = postSeam1[(256 * SIZE + 511) * 4 + 3];
      const hCenter = postSeam1[(256 * SIZE + 256) * 4 + 3];
      assert.ok(hCol0 < pre1[(256 * SIZE + 0) * 4 + 3] - 20, `BC7 seam col 0 must be depressed: ${hCol0}`);
      assert.ok(hCol511 < pre1[(256 * SIZE + 511) * 4 + 3] - 20, `BC7 seam col 511 must be depressed: ${hCol511}`);
      assert.ok(Math.abs(hCol0 - hCol511) <= 2, `BC7 seam symmetry across col 0 (${hCol0}) vs col 511 (${hCol511})`);
      assert.equal(hCenter, pre1[(256 * SIZE + 256) * 4 + 3], 'BC7 center col 256 must stay untouched');

      // Wrapped corner stamp at (511.5, 511.5) on BC7 (4 disjoint rects!)
      const cornerRes = await s6k.applySurfaceEdit(tex0, tex1, {
        shape: 'circle',
        x: 511.5, y: 511.5,
        normalized: false,
        radius: 6,
        heightDelta: -0.36,
        wetness: 0.85,
        wrap: true,
      });
      assert.equal(cornerRes.dirtyRects.length, 4, `Expected 4 BC7 corner dirtyRects, got ${JSON.stringify(cornerRes.dirtyRects)}`);
      assertStrictlyDisjointTileRects(cornerRes.dirtyRects, SIZE);
      const postCorner1 = await decodeCompressedTexToRgba(device, tex1, SIZE);
      for (const [label, cx, cy] of [['(0,0)', 0, 0], ['(511,0)', 511, 0], ['(0,511)', 0, 511], ['(511,511)', 511, 511]]) {
        const h = postCorner1[(cy * SIZE + cx) * 4 + 3];
        assert.ok(h < pre1[(cy * SIZE + cx) * 4 + 3] - 20, `BC7 corner ${label} must be depressed: ${h}`);
      }
      assert.equal(postCorner1[(256 * SIZE + 256) * 4 + 3], pre1[(256 * SIZE + 256) * 4 + 3], 'BC7 interior (256,256) must stay untouched');
    } finally {
      tex0.destroy();
      tex1.destroy();
    }
  });

  // -------------------------------------------------------------------------
  // 7. Strict 0 B / 0-handle GPU VRAM leak check
  // -------------------------------------------------------------------------
  await t.test('7. Strict 0 B / 0-handle GPU VRAM leak check after dispose()', () => {
    s6k.releaseScratch();
    s6k.dispose();
    disposed = true;
    const snap = ledger.snapshot();
    assert.equal(snap.liveBytes, 0, `Expected 0 B live VRAM after dispose, got ${snap.liveBytes}`);
    assert.equal(snap.activeHandles, 0, `Expected 0 active GPU handles after dispose, got ${snap.activeHandles}`);
  });
  } finally {
    if (!disposed) {
      s6k.releaseScratch();
      s6k.dispose();
    }
    device.destroy();
  }
});
