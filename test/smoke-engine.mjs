import { createDawnDevice } from '../src/dawn-device.js';
import { GpuResourceLedger } from '../src/s6k-ledger.js';
import { Synth6kBaker } from '../src/s6k-baker.js';
import { S6kVirtualTileCache } from '../src/s6k-virtual-cache.js';
import { createDefaultCorePreset, W } from '../src/s6k-schema.js';
import { encodeS6k, decodeS6k } from '../src/s6k-codec.js';

const { device, supportsBC } = await createDawnDevice();
const ledger = new GpuResourceLedger(device);
const baker = new Synth6kBaker(device, { ledger });
await baker.ensureReady();
console.log('1. Baker ready:', baker.pipelineCompileMs.toFixed(1), 'ms | supportsBC:', supportsBC);

const p = createDefaultCorePreset(777);
p[W.CELL_WEIGHT] = 0.85; p.set([8, 0, 0, 16], W.CELL_MBOND); p[W.CELL_STAG_NUM] = 1; p[W.CELL_STAG_DEN] = 2;
p[W.CELL_LP_EXP] = 8; p[W.CELL_GROOVE_W] = 0.06; p[W.CELL_BEVEL_W] = 0.08; p[W.CELL_GROOVE_DEP] = 0.08; p[W.CELL_DOME_AMP] = 0.04;
p.set([0.45, 0.16, 0.10], W.CELL_RGB0); p[W.CELL_RGH0] = 0.78;
p.set([0.38, 0.14, 0.09], W.CELL_RGB1); p[W.CELL_RGH1] = 0.82;
p.set([0.25, 0.23, 0.20], W.MORTAR_RGB); p[W.MORTAR_RGH] = 0.90;
p[W.HARM_BASE + 0] = 8; p[W.HARM_BASE + 1] = 16; p[W.HARM_BASE + 4] = 0.01; p[W.HARM_BASE + 5] = 0.02;
p[W.ATOM_BASE + 0] = 0.4; p[W.ATOM_BASE + 1] = 3.0; p[W.ATOM_BASE + 2] = 1.5; p[W.ATOM_BASE + 4] = 3.0; p[W.ATOM_BASE + 7] = 0.015;
p[W.FRAC_WEIGHT] = 0.35; p[W.FRAC_SIGN] = -1; p[W.FRAC_F1] = 4; p[W.FRAC_F2] = 6; p[W.FRAC_F3] = 10;
p[W.FRAC_W1] = 0.004; p[W.FRAC_W2] = 0.003; p[W.FRAC_W3] = 0.002; p[W.FRAC_D1] = 0.05; p[W.FRAC_D2] = 0.03; p[W.FRAC_D3] = 0.02;
p[W.FRAC_LSIG2] = 0.04; p[W.FRAC_LSIG3] = 0.02; p[W.FRAC_BETASIG] = 0.95; p[W.FRAC_TAUMIN] = 0.25;
p[W.OT_ENABLED] = 0;

const bin = encodeS6k({ slug: 'smoke_brick', coreF32: p });
const dec = decodeS6k(bin);
console.log('2. .s6k codec:', bin.byteLength, 'B (<=6144 B:', bin.byteLength <= 6144, ') CRC OK, slug:', dec.slug);

const imp = await baker.verifyWaveletImpulse(256, 3);
console.log('3. Wavelet impulse:', imp);

const cav = await baker.verifyCavityEndpoints();
console.log('4. Cavity endpoints:', cav);

const gw = await baker.verifyGradWrap(bin, { size: 4096 });
console.log('5. Grad/Wrap unwrapped:', gw);

const bT = await baker.bakeMaterial(bin, { size: 1024, mode: 'tiled', format: 'rgba8', generateMips: false });
const bM = await baker.bakeMaterial(bin, { size: 1024, mode: 'monolithic', format: 'rgba8', generateMips: false });
const t0T = await bT.readMipRGBA8(0, 0), t1T = await bT.readMipRGBA8(1, 0);
const t0M = await bM.readMipRGBA8(0, 0), t1M = await bM.readMipRGBA8(1, 0);
let diffPx = 0, maxAbs = 0;
for (let i = 0; i < t0T.length; i += 4) {
  let d = 0;
  for (let c = 0; c < 4; c++) d = Math.max(d, Math.abs(t0T[i + c] - t0M[i + c]), Math.abs(t1T[i + c] - t1M[i + c]));
  if (d > 0) diffPx++;
  if (d > maxAbs) maxAbs = d;
}
console.log('6. Mode-Q 1024^2 tiled vs mono:', { diffPx, maxAbs, bitExact: diffPx === 0, tiledMs: bT.bakeMs, monoMs: bM.bakeMs });

const bBC = await baker.bakeMaterial(bin, { size: 1024, mode: 'tiled', format: 'bc7', generateMips: true });
console.log('7. BC7 1024^2 bake:', { bakeMs: bBC.bakeMs, residentMiB: bBC.residentMiB, fmt0: bBC.format0, fmt1: bBC.format1 });

const decMod = device.createShaderModule({
  code: /* wgsl */ `
@group(0) @binding(0) var srcTex: texture_2d<f32>;
@group(0) @binding(1) var dstTex: texture_storage_2d<rgba8unorm, write>;
@compute @workgroup_size(8,8) fn cs_copy(@builtin(global_invocation_id) g: vec3u) {
  let d = textureDimensions(dstTex);
  if (g.x >= d.x || g.y >= d.y) { return; }
  textureStore(dstTex, g.xy, textureLoad(srcTex, g.xy, 0));
}`,
});
const decPipe = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: decMod, entryPoint: 'cs_copy' } });
const decodeBcToRgba = async (bcTex, sz) => {
  const out = ledger.createTexture({ size: [sz, sz, 1], format: 'rgba8unorm', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC }, 'tmp');
  const enc = device.createCommandEncoder();
  const pass = enc.beginComputePass();
  pass.setPipeline(decPipe);
  pass.setBindGroup(0, device.createBindGroup({
    layout: decPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: bcTex.createView({ baseMipLevel: 0, mipLevelCount: 1 }) },
      { binding: 1, resource: out.createView() },
    ],
  }));
  pass.dispatchWorkgroups(sz / 8, sz / 8);
  pass.end();
  device.queue.submit([enc.finish()]);
  await device.queue.onSubmittedWorkDone();
  const data = await baker.readTextureMipRGBA8(out, 0, sz, 0);
  out.destroy();
  return data;
};
const bc0Dec = await decodeBcToRgba(bBC.tex0, 1024);
const bc1Dec = await decodeBcToRgba(bBC.tex1, 1024);
const psnr = (a, b) => {
  let mse = 0;
  for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; mse += d * d; }
  mse /= a.length;
  return mse <= 1e-12 ? 99 : +(10 * Math.log10((255 * 255) / mse)).toFixed(2);
};
console.log('8. Hardware RTX 3060 BC7 PSNR:', { tex0_AlbRough_dB: psnr(t0M, bc0Dec), tex1_NorAoH_dB: psnr(t1M, bc1Dec) });

// Also verify BC7+BC5 profile!
const bBC5 = await baker.bakeMaterial(bin, { size: 1024, mode: 'tiled', format: 'bc7+bc5', generateMips: true });
const bc5Dec = await decodeBcToRgba(bBC5.tex1, 1024);
let mseNxy = 0;
for (let i = 0; i < t1M.length; i += 4) {
  const dx = t1M[i] - bc5Dec[i], dy = t1M[i + 1] - bc5Dec[i + 1];
  mseNxy += dx * dx + dy * dy;
}
mseNxy /= (t1M.length / 2);
console.log('8b. Hardware RTX 3060 BC5 NormalXY PSNR:', +(10 * Math.log10((255 * 255) / Math.max(mseNxy, 1e-12))).toFixed(2), 'dB');

bT.destroy(); bM.destroy(); bBC.destroy(); bBC5.destroy();

const b4k = await baker.bakeMaterial(bin, { size: 4096, mode: 'tiled', format: 'bc7', generateMips: true });
console.log('9. Full 4096^2 13-mip BC7:', { bakeMs: b4k.bakeMs, residentMiB: b4k.residentMiB, peakMiB: ledger.snapshot().peakMiB });
b4k.destroy();

const vcache = new S6kVirtualTileCache(baker, { maxMaterials: 32, poolSlots: 24 });
await vcache.registerMaterial(0, bin);
const q0 = await vcache.ensureQuadrant(0, 1, 2);
console.log('10. Virtual Tile Cache (32x 4K capacity):', vcache.stats(), 'single 1032^2 tile:', q0);
vcache.dispose();
baker.dispose();
console.log('11. Post-dispose GPU Ledger:', ledger.snapshot());
device.destroy();
