#!/usr/bin/env node
// Synth-6K v6.0 Independent 11-Material Post-BC7 Dawn WebGPU 1:1 Verification Suite
// Audits Source 4K (ground truth & Source->BC7 ceiling) vs v5 Classic vs v6 Blueprint vs v6 NTC:
// - Pure-JS rANS32 decode ms, GPU 1K & 4K Mode-Q BC7 bake ms, 4K Mode-Q seam check
// - Albedo PSNR, Multi-Light Relit PSNR, MS-SSIM, VGG-19 LPIPS, OKLab DeltaE, Normal Angular Error (mean & P95)
// - Cutout IoU + Castaño BC7 Mip 0..6 drift, HDR Emissive cold-crust leak, Aniso 0 collapse blocks + ortho-relit PSNR/SWD
// - Tier 2 Blueprint detailSeed anti-repetition check + 2048^2 micro-detail & Hero signage crops + 0 B GPU leak audit!

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createDawnDevice } from '../src/dawn-device.js';
import { createGelatinSynth6k } from '../src/gelatin-synth6k.js';
import { decodeS6k } from '../src/s6k-codec.js';
import {
  BLUEPRINT_MAX_BYTES,
  CLASSIC_MAX_BYTES,
  NTC_MAX_BYTES,
  S6K_CHANNEL_MASK,
  mipChainBytesBC,
  mipChainBytesRGBA8,
} from '../src/s6k-schema.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BENCH_DIR = path.join(ROOT, 'datasets', 'pbr-bench');
const EVIDENCE_DIR = path.join(ROOT, 'evidence');
const V6_SCRATCH = process.env.S6K_VERIFY_SCRATCH
  || path.join(os.tmpdir(), 'synth6k_v6_verify_raw');

const PY_EXE = process.env.S6K_PYTHON || process.env.PYTHON || 'python';

const V6_11_IDS = [
  'ornate_mosaic', 'tartan_plaid', 'chainlink_fence', 'molten_lava', 'brushed_steel',
  'red_brick', 'veined_marble', 'metal_plate', 'pebbles', 'palm_bark', 'danger_sign',
];

const ZOOM_2K_IDS = [
  'ornate_mosaic', 'tartan_plaid', 'chainlink_fence', 'red_brick', 'veined_marble', 'brushed_steel', 'danger_sign',
];

/**
 * Resolve authored reference map paths with exact trainer precedence (tools/s6k-train-ntc.py):
 *   - files.arm is optional when BOTH files.ao and files.roughness are present.
 *   - Separate files.ao, files.roughness, files.metallic override packed ARM channels.
 *   - Separate files.aniso overrides derived anisotropy (honoring encoding 'gltf' | 'double-angle').
 */
export function resolveMaterialReferencePaths(mat, resolveFilePath = (name) => name) {
  const files = mat && typeof mat === 'object' && mat.files && typeof mat.files === 'object' ? mat.files : null;
  if (!files || !files.diff?.name || !files.nor?.name) {
    throw new Error(`Material '${mat?.id || 'unknown'}' requires files.diff and files.nor`);
  }
  const pick = (entry) => (entry && typeof entry.name === 'string' && entry.name.length > 0 ? resolveFilePath(entry.name) : null);
  const diffPath = pick(files.diff);
  const norPath = pick(files.nor);
  const armPath = pick(files.arm);
  const aoPath = pick(files.ao);
  const roughnessPath = pick(files.roughness);
  const metallicPath = pick(files.metallic);
  const opaPath = pick(files.opacity);
  const emiPath = pick(files.emit);
  const anisoPathGt = pick(files.aniso);
  const anisoEncoding = (files.aniso && typeof files.aniso.encoding === 'string' && files.aniso.encoding)
    || (typeof mat.anisoEncoding === 'string' && mat.anisoEncoding)
    || 'gltf';

  if (!armPath && (!aoPath || !roughnessPath)) {
    throw new Error(
      `Material '${mat?.id || 'unknown'}' requires either files.arm or both files.ao and files.roughness`,
    );
  }

  return {
    diffPath,
    norPath,
    armPath,
    aoPath,
    roughnessPath,
    metallicPath,
    opaPath,
    emiPath,
    anisoPathGt,
    anisoEncoding,
    resolvedReferenceMaps: {
      diff: diffPath,
      normal: norPath,
      arm: armPath,
      ao: aoPath || (armPath ? `${armPath}#R` : null),
      roughness: roughnessPath || (armPath ? `${armPath}#G` : null),
      metallic: metallicPath || (armPath ? `${armPath}#B` : null),
      opacity: opaPath,
      emissive: emiPath,
      anisotropy: anisoPathGt ? `${anisoPathGt} (${anisoEncoding})` : 'derived',
    },
  };
}

function createPyWorker() {
  const proc = spawn(PY_EXE, [path.join(__dirname, 'verify-s6k-worker.py')], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const rl = readline.createInterface({ input: proc.stdout });
  const queue = [];
  rl.on('line', (line) => {
    const next = queue.shift();
    if (!next) return;
    try {
      const msg = JSON.parse(line);
      if (msg.ok) next.resolve(msg.res);
      else next.reject(new Error(`${msg.error}\n${msg.trace || ''}`));
    } catch (e) {
      next.reject(e);
    }
  });
  return {
    call(req) {
      return new Promise((resolve, reject) => {
        queue.push({ resolve, reject });
        proc.stdin.write(JSON.stringify(req) + '\n');
      });
    },
    close() {
      try { proc.stdin.write(JSON.stringify({ op: 'quit' }) + '\n'); } catch {}
      proc.kill();
    },
  };
}

function median(arr) {
  const v = arr.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length & 1 ? v[m] : 0.5 * (v[m - 1] + v[m]);
}

function measureWarmDecodeMs(bytes, iters = 5) {
  let dec = decodeS6k(bytes); // warmup JIT
  const times = [];
  for (let i = 0; i < iters; i++) {
    const t0 = performance.now();
    dec = decodeS6k(bytes);
    times.push(performance.now() - t0);
  }
  return { dec, decodeMs: +median(times).toFixed(2) };
}

function resolveFilePath(relName) {
  const p = path.join(BENCH_DIR, relName);
  if (existsSync(p)) return p;
  return path.join(BENCH_DIR, path.basename(relName));
}

async function main() {
  const args = process.argv.slice(2);
  let size = 1024;
  let onlyIds = null;
  let skip4k = false;
  let skip2k = false;
  let skipMultires = false;
  let multiresOnly = false;
  let vggDevice = 'cuda';
  let outJson = path.join(EVIDENCE_DIR, 'verification-v6.json');
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--size' && args[i + 1]) size = Number(args[++i]);
    else if (args[i] === '--only' && args[i + 1]) onlyIds = new Set(args[++i].split(',').map((s) => s.trim()));
    else if (args[i] === '--skip-4k') skip4k = true;
    else if (args[i] === '--skip-2k') skip2k = true;
    else if (args[i] === '--skip-multires') skipMultires = true;
    else if (args[i] === '--multires-only') multiresOnly = true;
    else if (args[i] === '--vgg-cpu') vggDevice = 'cpu';
    else if (args[i] === '--out' && args[i + 1]) outJson = path.resolve(args[++i]);
  }

  mkdirSync(EVIDENCE_DIR, { recursive: true });
  mkdirSync(V6_SCRATCH, { recursive: true });
  const visDir = path.join(V6_SCRATCH, 'vis');
  const rawDir = path.join(V6_SCRATCH, 'raw');
  const zoomDir = path.join(V6_SCRATCH, 'zoom2k');
  mkdirSync(visDir, { recursive: true });
  mkdirSync(rawDir, { recursive: true });
  mkdirSync(zoomDir, { recursive: true });

  const manifest = JSON.parse(readFileSync(path.join(BENCH_DIR, 'manifest.json'), 'utf8'));
  const allMats = [...(manifest.materials || []), ...(manifest.v6HeroMaterials || [])];
  const matById = Object.fromEntries(allMats.map((m) => [m.id, m]));
  const ids = V6_11_IDS.filter((id) => matById[id] && (!onlyIds || onlyIds.has(id)));

  const { device, supportsBC } = await createDawnDevice();
  const s6k = createGelatinSynth6k(device, { label: 'v6-qa' });
  await s6k.ensureReady({ nca: true, v5Ext: true, v6Ntc: true });
  const py = createPyWorker();

  // Hardware BC7 -> RGBA8 mip decoder
  const copyMod = device.createShaderModule({
    code: /* wgsl */ `
@group(0) @binding(0) var srcTex: texture_2d<f32>;
@group(0) @binding(1) var dstTex: texture_storage_2d<rgba8unorm, write>;
@compute @workgroup_size(8,8) fn cs_copy(@builtin(global_invocation_id) g: vec3u) {
  let d = textureDimensions(dstTex);
  if (g.x >= d.x || g.y >= d.y) { return; }
  textureStore(dstTex, g.xy, textureLoad(srcTex, g.xy, 0));
}`,
  });
  const copyPipe = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: copyMod, entryPoint: 'cs_copy' } });

  async function hwDecodeTexMip(tex, mip, mipSize) {
    const out = s6k.ledger.createTexture({
      label: 'v6-qa-decode-tmp',
      size: [mipSize, mipSize, 1],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
    }, 'verify-tmp');
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(copyPipe);
    pass.setBindGroup(0, device.createBindGroup({
      layout: copyPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: tex.createView({ dimension: '2d', baseMipLevel: mip, mipLevelCount: 1 }) },
        { binding: 1, resource: out.createView() },
      ],
    }));
    pass.dispatchWorkgroups(Math.ceil(mipSize / 8), Math.ceil(mipSize / 8), 1);
    pass.end();
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();
    const u8 = await s6k.baker.readTextureMipRGBA8(out, 0, mipSize, 0);
    out.destroy();
    return u8;
  }

  // Hardware Source 4K -> BC7 ceiling encoder (uses exact Synth-6K BC7 encoder!)
  async function encodeSourceBc7Ceiling(matId, gtT0Bytes, gtT1Bytes) {
    const srcA = s6k.ledger.createTexture({
      size: [size, size, 1], format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    }, 'verify-tmp');
    const srcB = s6k.ledger.createTexture({
      size: [size, size, 1], format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    }, 'verify-tmp');
    const dstBc = s6k.ledger.createTexture({
      size: [size, size, 2], mipLevelCount: 1, format: supportsBC ? 'bc7-rgba-unorm' : 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    }, 'verify-tmp');
    device.queue.writeTexture({ texture: srcA }, gtT0Bytes, { bytesPerRow: size * 4, rowsPerImage: size }, [size, size, 1]);
    device.queue.writeTexture({ texture: srcB }, gtT1Bytes, { bytesPerRow: size * 4, rowsPerImage: size }, [size, size, 1]);
    await s6k.baker.encodeRGBA8LayerPair(srcA, srcB, dstBc, 0, 1, { size, generateMips: false, mipCount: 1, wait: true });
    // Decode layer 0 back via hardware BC7 sampler
    const dec0 = s6k.ledger.createTexture({
      size: [size, size, 1], format: 'rgba8unorm',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
    }, 'verify-tmp');
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(copyPipe);
    pass.setBindGroup(0, device.createBindGroup({
      layout: copyPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: dstBc.createView({ dimension: '2d', baseArrayLayer: 0, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 }) },
        { binding: 1, resource: dec0.createView() },
      ],
    }));
    pass.dispatchWorkgroups(Math.ceil(size / 8), Math.ceil(size / 8), 1);
    pass.end();
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();
    const u8 = await s6k.baker.readTextureMipRGBA8(dec0, 0, size, 0);
    srcA.destroy(); srcB.destroy(); dstBc.destroy(); dec0.destroy();
    const outPath = path.join(rawDir, `${matId}_src_bc7_t0.raw`);
    writeFileSync(outPath, u8);
    return outPath;
  }

  const TIERS = [
    { key: 'classic',   dir: path.join(ROOT, 'presets', 'classic'),   cap: CLASSIC_MAX_BYTES },
    { key: 'blueprint', dir: path.join(ROOT, 'presets', 'blueprint'), cap: BLUEPRINT_MAX_BYTES },
    { key: 'ntc',       dir: path.join(ROOT, 'presets', 'ntc'),       cap: NTC_MAX_BYTES },
  ];

  // Warmup GPU shaders + Pure-Dawn uncontaminated 1K BC7 bake timing loop (zero WDDM CUDA<->Vulkan switching!)
  for (const tier of TIERS) {
    const pWarm = path.join(tier.dir, `${ids[0]}.s6k`);
    if (existsSync(pWarm)) {
      const m = await s6k.bakeMaterial(readFileSync(pWarm), { size, format: supportsBC ? 'bc7' : 'rgba8', generateMips: true });
      m.destroy();
    }
  }
  const pureDawnBakeMs = new Map();
  for (const tier of TIERS) {
    for (const id of ids) {
      const p = path.join(tier.dir, `${id}.s6k`);
      if (!existsSync(p)) continue;
      const dec = decodeS6k(readFileSync(p));
      const t0 = performance.now();
      const m = await s6k.bakeMaterial(dec, { size, format: supportsBC ? 'bc7' : 'rgba8', generateMips: true });
      pureDawnBakeMs.set(`${id}:${tier.key}`, +(performance.now() - t0).toFixed(2));
      m.destroy();
    }
  }

  const results = {
    timestamp: new Date().toISOString(),
    supportsBC,
    size,
    materials: [],
    tierSummaries: {},
    multiResSummaries: {},
    modeQ4kAudits: [],
    detailSeedAudit: null,
    zoom2kManifest: [],
    leakCheck: null,
  };

  // Helper: same-resolution byte ratios (never pair 4K JPEG sizes with 1K quality scores!)
  function sameResRatios(fileBytes, res, nMaps) {
    const bc7Bytes = nMaps * mipChainBytesBC(res, 16);
    const rgba8Bytes = nMaps * mipChainBytesRGBA8(res);
    return {
      sameResBc7Bytes: bc7Bytes,
      sameResRgba8Bytes: rgba8Bytes,
      vsSameResBc7Ratio: +(bc7Bytes / fileBytes).toFixed(2),
      vsSameResRgba8Ratio: +(rgba8Bytes / fileBytes).toFixed(2),
    };
  }

  // Helper: A2 multi-resolution audit (1024^2, 2048^2, 4096^2) for BOTH RGBA8 (pre-BC7) and BC7 (post-BC7)
  const tmpMrT0 = path.join(rawDir, '_tmp_mr_t0.raw');
  const tmpMrT1 = path.join(rawDir, '_tmp_mr_t1.raw');
  async function runMultiResAudit(dec, fileBytes, nMaps, mat, paths, hasOpacity, alphaCutoff, isSynthesisTier) {
    const resList = [1024, 2048, 4096];
    const out = {};
    for (const r of resList) {
      const mode = r >= 4096 ? 'tiled' : 'monolithic';
      // 1. Pre-BC7 RGBA8 (matches SYNTH6K_GAPS A2 table directly)
      const mRaw = await s6k.bakeMaterial(dec, { size: r, mode, format: 'rgba8', generateMips: false });
      const rawT0 = await mRaw.readMipRGBA8(0, 0);
      const rawT1 = await mRaw.readMipRGBA8(1, 0);
      mRaw.destroy();
      writeFileSync(tmpMrT0, rawT0);
      writeFileSync(tmpMrT1, rawT1);
      const auditRgba8 = await py.call({
        op: 'audit_v6_multires',
        size: r,
        borderMode: mat.borderMode || 'wrap',
        diffPath: paths.diffPath,
        norPath: paths.norPath,
        armPath: paths.armPath,
        aoPath: paths.aoPath,
        roughnessPath: paths.roughnessPath,
        metallicPath: paths.metallicPath,
        opacityPath: paths.opaPath,
        synT0Path: tmpMrT0,
        synT1Path: tmpMrT1,
        hasOpacity,
        alphaCutoff,
        compare1kBaseline: r > 1024,
      });

      // 2. Post-BC7 hardware BC7 (what games actually sample!)
      let auditBc7 = null;
      let bakeBc7Ms = null;
      if (supportsBC) {
        const t0 = performance.now();
        const mBc = await s6k.bakeMaterial(dec, { size: r, mode, format: 'bc7', generateMips: true });
        bakeBc7Ms = +(performance.now() - t0).toFixed(2);
        const bcT0 = await hwDecodeTexMip(mBc.tex0, 0, r);
        const bcT1 = await hwDecodeTexMip(mBc.tex1, 0, r);
        mBc.destroy();
        writeFileSync(tmpMrT0, bcT0);
        writeFileSync(tmpMrT1, bcT1);
        auditBc7 = await py.call({
          op: 'audit_v6_multires',
          size: r,
          borderMode: mat.borderMode || 'wrap',
          diffPath: paths.diffPath,
          norPath: paths.norPath,
          armPath: paths.armPath,
          aoPath: paths.aoPath,
          roughnessPath: paths.roughnessPath,
          metallicPath: paths.metallicPath,
          opacityPath: paths.opaPath,
          synT0Path: tmpMrT0,
          synT1Path: tmpMrT1,
          hasOpacity,
          alphaCutoff,
          compare1kBaseline: r > 1024,
        });
      }

      const ratios = isSynthesisTier ? null : sameResRatios(fileBytes, r, nMaps);
      out[String(r)] = {
        size: r,
        bakeBc7Ms,
        ...(ratios || { note: 'Stochastic synthesis — does not store source scan; not a compression ratio' }),
        rgba8: auditRgba8,
        bc7: auditBc7,
      };
    }
    return out;
  }

  for (const id of ids) {
    const mat = matById[id];
    const refPaths = resolveMaterialReferencePaths(mat, resolveFilePath);
    const {
      diffPath,
      norPath,
      armPath,
      aoPath,
      roughnessPath,
      metallicPath,
      opaPath,
      emiPath,
      anisoPathGt,
      anisoEncoding,
      resolvedReferenceMaps,
    } = refPaths;

    // Generate exact full-square GT & hardware Source->BC7 ceiling
    const gtT0Path = path.join(rawDir, `${id}_gt_t0.raw`);
    const gtT1Path = path.join(rawDir, `${id}_gt_t1.raw`);
    await py.call({
      op: 'save_gt_rgba',
      size,
      borderMode: mat.borderMode || 'wrap',
      diffPath,
      norPath,
      armPath,
      aoPath,
      roughnessPath,
      metallicPath,
      outT0Path: gtT0Path,
      outT1Path: gtT1Path,
    });
    const srcBc7T0Path = await encodeSourceBc7Ceiling(id, readFileSync(gtT0Path), readFileSync(gtT1Path));

    const matReport = {
      id,
      suite: mat.suite || 'v4-core',
      category: mat.category || '',
      label: mat.label || id,
      borderMode: mat.borderMode || 'wrap',
      sourceBytes: mat.totalBytes || 0,
      resolvedReferenceMaps,
      sourceBc7Ceiling: null,
      tiers: {},
    };

    for (const tier of TIERS) {
      const presetPath = path.join(tier.dir, `${id}.s6k`);
      if (!existsSync(presetPath)) continue;

      const bytes = readFileSync(presetPath);
      const { dec, decodeMs } = measureWarmDecodeMs(bytes, 5);
      const ntcb = dec.sections?.NTCB ?? null;
      const ncap = dec.sections?.NCAP ?? null;
      const channelMask = ntcb ? ntcb.channelMask : (ncap ? (ncap.channelMask ?? 0) : 0);
      const hasMetallic = !!(channelMask & S6K_CHANNEL_MASK.METALLIC) || (ncap?.auxType === 1);
      const hasOpacity = !!(channelMask & S6K_CHANNEL_MASK.OPACITY);
      const hasEmissive = !!(channelMask & (S6K_CHANNEL_MASK.EMISSIVE_RAMP | S6K_CHANNEL_MASK.EMISSIVE_RGB));
      const hasAniso = !!(channelMask & S6K_CHANNEL_MASK.ANISOTROPY);

      // 1. Hardware BC7 bake via bakeMaterial (uses clean upfront pure-Dawn timing + t0/t1 readback)
      const baked = await s6k.bakeMaterial(dec, { size, format: supportsBC ? 'bc7' : 'rgba8', generateMips: true });
      const bake1kBc7Ms = pureDawnBakeMs.get(`${id}:${tier.key}`) ?? baked.bakeMs;
      const t0u8 = supportsBC ? await hwDecodeTexMip(baked.tex0, 0, size) : await baked.readMipRGBA8(0, 0);
      const t1u8 = supportsBC ? await hwDecodeTexMip(baked.tex1, 0, size) : await baked.readMipRGBA8(1, 0);
      const synT0Path = path.join(rawDir, `${id}_${tier.key}_t0.raw`);
      const synT1Path = path.join(rawDir, `${id}_${tier.key}_t1.raw`);
      writeFileSync(synT0Path, t0u8);
      writeFileSync(synT1Path, t1u8);
      baked.destroy();

      // 2. Hardware BC7 glTF PBR bake (captures Castaño BC7 mips 0..6, HDR emissive, sign-aligned BC7 anisotropy, ORM!)
      const gmat = await s6k.bakeGelatinMaterial(dec, { size, format: supportsBC ? 'bc7' : 'rgba8', generateMips: true, includeAux: true, includeHeight: true });
      const baseColorPath = path.join(rawDir, `${id}_${tier.key}_base.raw`);
      const normalPath = path.join(rawDir, `${id}_${tier.key}_nrm.raw`);
      const ormPath = path.join(rawDir, `${id}_${tier.key}_orm.raw`);
      writeFileSync(baseColorPath, await hwDecodeTexMip(gmat.baseColorTexture, 0, size));
      writeFileSync(normalPath, await hwDecodeTexMip(gmat.normalTexture, 0, size));
      writeFileSync(ormPath, await hwDecodeTexMip(gmat.metallicRoughnessTexture, 0, size));

      const baseMipPaths = [];
      if (hasOpacity) {
        const maxM = Math.min(7, gmat.mipCount);
        for (let m = 0; m < maxM; m++) {
          const msz = Math.max(1, size >> m);
          const mp = path.join(rawDir, `${id}_${tier.key}_base_m${m}.raw`);
          writeFileSync(mp, await hwDecodeTexMip(gmat.baseColorTexture, m, msz));
          baseMipPaths.push(mp);
        }
      }
      let emissivePathSyn = null;
      if (hasEmissive && gmat.emissiveTexture) {
        emissivePathSyn = path.join(rawDir, `${id}_${tier.key}_emi.raw`);
        writeFileSync(emissivePathSyn, await hwDecodeTexMip(gmat.emissiveTexture, 0, size));
      }
      let anisoPathSyn = null;
      if (hasAniso && gmat.anisotropyTexture) {
        anisoPathSyn = path.join(rawDir, `${id}_${tier.key}_aniso.raw`);
        writeFileSync(anisoPathSyn, await hwDecodeTexMip(gmat.anisotropyTexture, 0, size));
      }
      const gltfMeta = {
        bakeMs: gmat.bakeMs,
        residentMiB: gmat.residentMiB,
        alphaMode: gmat.materialProps?.alphaMode ?? 'OPAQUE',
        alphaCutoff: gmat.alphaCutoff ?? null,
        emissiveIntensity: gmat.emissiveIntensity ?? 1.0,
        hasEmissiveTex: !!gmat.emissiveTexture,
        hasAnisoTex: !!gmat.anisotropyTexture,
      };
      gmat.dispose();

      // 3. Full 1:1 Post-BC7 Metrics via Python worker
      const audit = await py.call({
        op: 'audit_v6_1to1',
        id,
        tag: `${id}_${tier.key}`,
        size,
        borderMode: mat.borderMode || 'wrap',
        category: mat.category || '',
        diffPath,
        norPath,
        armPath,
        aoPath,
        roughnessPath,
        metallicPath,
        opacityPath: opaPath,
        emissivePathGt: emiPath,
        anisoPathGt,
        anisoEncoding,
        synT0Path, synT1Path,
        baseColorPath, normalPath, ormPath,
        baseMipPaths,
        emissivePathSyn,
        anisoPathSyn,
        hasMetallic,
        hasOpacity,
        alphaCutoff: gltfMeta.alphaCutoff ?? 0.5,
        emissiveIntensity: gltfMeta.emissiveIntensity,
        sourceBc7T0Path: matReport.sourceBc7Ceiling ? null : srcBc7T0Path,
        saveDir: visDir,
        vggDevice,
      });

      if (audit.sourceBc7Ceiling && !matReport.sourceBc7Ceiling) {
        matReport.sourceBc7Ceiling = audit.sourceBc7Ceiling;
      }
      delete audit.sourceBc7Ceiling;

      const nMaps = (hasEmissive || hasAniso) ? 3 : 2;
      const isSynthTier = tier.key === 'classic';
      const ratios1k = isSynthTier ? null : sameResRatios(bytes.byteLength, size, nMaps);

      const tierEntry = {
        fileBytes: bytes.byteLength,
        capBytes: tier.cap,
        underCap: bytes.byteLength <= tier.cap,
        sameResCompression: ratios1k || { note: 'Stochastic synthesis — not a compression ratio' },
        decodeMs,
        bake1kBc7Ms,
        channelMask: `0x${channelMask.toString(16).padStart(2, '0')}`,
        borderClamp: ntcb ? !!ntcb.borderClamp : false,
        hasFineNca: ntcb ? !!ntcb.hasFineNca : false,
        gridG0: ntcb ? [ntcb.W0, ntcb.H0, ntcb.C0, ntcb.bits0] : null,
        gridG1: ntcb ? [ntcb.W1, ntcb.H1, ntcb.C1, ntcb.bits1] : null,
        gltfMeta,
        ...audit,
        multiRes: (!skipMultires)
          ? await runMultiResAudit(dec, bytes.byteLength, nMaps, mat, refPaths, hasOpacity, gltfMeta.alphaCutoff ?? 0.5, isSynthTier)
          : null,
      };
      matReport.tiers[tier.key] = tierEntry;

      const chNotes = [];
      if (audit.v6Channels?.opacity) chNotes.push(`IoU=${audit.v6Channels.opacity.cutoutIoU} d0..5=${audit.v6Channels.opacity.maxMip0To5Drift} d0..6=${audit.v6Channels.opacity.maxMip0To6Drift}`);
      if (audit.v6Channels?.emissive) chNotes.push(`emLeak=${audit.v6Channels.emissive.coldCrustMeanLeak}`);
      if (audit.v6Channels?.anisotropy) chNotes.push(`colBlk=${audit.v6Channels.anisotropy.collapseBlocks} orthoPSNR=${audit.v6Channels.anisotropy.orthoRelitPsnr}`);
      if (tierEntry.multiRes?.['4096']?.rgba8) {
        const mr4 = tierEntry.multiRes['4096'].rgba8;
        const b4 = mr4.baseline1kUpscaled?.albedoPsnrBilinearDb;
        chNotes.push(`4K=${mr4.albedoPsnrDb}dB(vs1KUp=${b4}dB,${mr4.beats1kBilinear ? 'BEATS' : 'LOSES'})`);
      }
      console.log(
        `[${tier.key.padEnd(9)}] ${id.padEnd(16)} ${(bytes.byteLength / 1024).toFixed(1).padStart(6)} KiB | `
        + `dec=${decodeMs.toFixed(1).padStart(4)}ms bake=${bake1kBc7Ms.toFixed(1).padStart(5)}ms | `
        + `PSNR=${audit.albedoPsnrDb.toFixed(2)} Relit=${audit.relitPsnrDb.toFixed(2)} `
        + `SSIM=${audit.msSsim.toFixed(4)} VGG=${audit.vggLpips.toFixed(4)} Nrm=${audit.normalAngMeanDeg.toFixed(2)}°`
        + (chNotes.length ? ' | ' + chNotes.join(' ') : ''),
      );
    }
    results.materials.push(matReport);
  }

  // 4. Native 2048^2 Micro-Detail & Hero Signage Bakes (for Proof Sheet 2!)
  if (!skip2k) {
    for (const id of ZOOM_2K_IDS) {
      if (onlyIds && !onlyIds.has(id)) continue;
      for (const tierKey of ['blueprint', 'ntc']) {
        const p = path.join(ROOT, 'presets', tierKey, `${id}.s6k`);
        if (!existsSync(p)) continue;
        const dec = decodeS6k(readFileSync(p));
        const gmat = await s6k.bakeGelatinMaterial(dec, { size: 2048, format: supportsBC ? 'bc7' : 'rgba8', generateMips: false, includeAux: true, includeHeight: false });
        const b2k = await hwDecodeTexMip(gmat.baseColorTexture, 0, 2048);
        writeFileSync(path.join(zoomDir, `${id}_${tierKey}_2k_base.raw`), b2k);
        if (id === 'danger_sign') {
          writeFileSync(path.join(zoomDir, `${id}_${tierKey}_2k_nrm.raw`), await hwDecodeTexMip(gmat.normalTexture, 0, 2048));
          writeFileSync(path.join(zoomDir, `${id}_${tierKey}_2k_orm.raw`), await hwDecodeTexMip(gmat.metallicRoughnessTexture, 0, 2048));
        }
        results.zoom2kManifest.push({ id, tier: tierKey, size: 2048, bakeMs: gmat.bakeMs });
        gmat.dispose();
      }
    }
  }

  // 5. 4K Mode-Q Tiled Seam Audit & Bake Timing (Blueprint + NTC on ornate_mosaic & danger_sign)
  if (!skip4k) {
    const modeQTargets = [
      { id: 'ornate_mosaic', tier: 'blueprint' },
      { id: 'ornate_mosaic', tier: 'ntc' },
      { id: 'danger_sign',   tier: 'ntc' },
    ];
    for (const { id, tier } of modeQTargets) {
      if (onlyIds && !onlyIds.has(id)) continue;
      const p = path.join(ROOT, 'presets', tier, `${id}.s6k`);
      if (!existsSync(p)) continue;
      const dec = decodeS6k(readFileSync(p));
      // Measure 1024^2 tiled vs monolithic exact seam diff
      const mMono = await s6k.bakeMaterial(dec, { size: 1024, mode: 'monolithic', format: 'rgba8', generateMips: false, detailSeed: 777 });
      const mTile = await s6k.bakeMaterial(dec, { size: 1024, mode: 'tiled', format: 'rgba8', generateMips: false, detailSeed: 777 });
      const uMono = await mMono.readMipRGBA8(0, 0);
      const uTile = await mTile.readMipRGBA8(0, 0);
      let maxDiff = 0; let diffPx = 0;
      for (let i = 0; i < uMono.length; i += 4) {
        const d = Math.max(
          Math.abs(uMono[i] - uTile[i]),
          Math.abs(uMono[i + 1] - uTile[i + 1]),
          Math.abs(uMono[i + 2] - uTile[i + 2]),
          Math.abs(uMono[i + 3] - uTile[i + 3]),
        );
        if (d > 0) diffPx++;
        if (d > maxDiff) maxDiff = d;
      }
      mMono.destroy(); mTile.destroy();

      // Measure 4096^2 Mode-Q BC7 bake time & VRAM
      const t4k0 = performance.now();
      const m4k = await s6k.bakeMaterial(dec, { size: 4096, mode: 'tiled', format: supportsBC ? 'bc7' : 'rgba8', generateMips: true });
      const bake4kBc7Ms = +(performance.now() - t4k0).toFixed(2);
      const vram4kMiB = m4k.residentMiB;
      m4k.destroy();
      results.modeQ4kAudits.push({ id, tier, tiledVsMonoMaxDiffU8: maxDiff, tiledVsMonoDiffPx: diffPx, bake4kBc7Ms, vram4kMiB });
      console.log(`[4K Mode-Q] ${id} (${tier}): tiledVsMono maxDiff=${maxDiff}/255 (${diffPx} px) | 4K BC7=${bake4kBc7Ms} ms (${vram4kMiB} MiB)`);
    }
  }

  // 6. Tier 2 Blueprint detailSeed Anti-Repetition Audit (Proof Sheet 3!)
  const dsId = ['red_brick', 'ornate_mosaic', 'pebbles'].find((x) => existsSync(path.join(ROOT, 'presets', 'blueprint', `${x}.s6k`)) && (!onlyIds || onlyIds.has(x)));
  if (dsId) {
    const dec = decodeS6k(readFileSync(path.join(ROOT, 'presets', 'blueprint', `${dsId}.s6k`)));
    const a = await s6k.bakeMaterial(dec, { size: 1024, format: 'rgba8', generateMips: false, detailSeed: 101, detailStrength: 1.0 });
    const b = await s6k.bakeMaterial(dec, { size: 1024, format: 'rgba8', generateMips: false, detailSeed: 202, detailStrength: 1.0 });
    const ua = await a.readMipRGBA8(0, 0);
    const ub = await b.readMipRGBA8(0, 0);
    a.destroy(); b.destroy();
    let changedPx = 0; let sumAbs = 0; let dcR = 0; let dcG = 0; let dcB = 0;
    const nPx = 1024 * 1024;
    for (let i = 0; i < ua.length; i += 4) {
      const dr = ua[i] - ub[i], dg = ua[i + 1] - ub[i + 1], db = ua[i + 2] - ub[i + 2];
      if (dr || dg || db) changedPx++;
      sumAbs += (Math.abs(dr) + Math.abs(dg) + Math.abs(db)) / 3;
      dcR += dr; dcG += dg; dcB += db;
    }
    const maxDcShiftU8 = Math.max(Math.abs(dcR), Math.abs(dcG), Math.abs(dcB)) / nPx;
    writeFileSync(path.join(rawDir, `detailseed_${dsId}_a.raw`), ua);
    writeFileSync(path.join(rawDir, `detailseed_${dsId}_b.raw`), ub);
    results.detailSeedAudit = {
      id: dsId,
      changedPixels: changedPx,
      changedPct: +((changedPx / nPx) * 100).toFixed(2),
      meanAbsDeltaU8: +(sumAbs / nPx).toFixed(3),
      maxDcShiftU8: +maxDcShiftU8.toFixed(4),
    };
    console.log(`[detailSeed] ${dsId}: changed=${changedPx} px (${results.detailSeedAudit.changedPct}%), meanDelta=${results.detailSeedAudit.meanAbsDeltaU8}/255, maxDC=${results.detailSeedAudit.maxDcShiftU8}/255`);
  }

  // 7. Compute Tier Summaries & A2 Multi-Resolution Summaries (1024^2, 2048^2, 4096^2)
  for (const tier of TIERS) {
    const rows = results.materials.map((m) => m.tiers[tier.key]).filter(Boolean);
    if (!rows.length) continue;
    results.tierSummaries[tier.key] = {
      count: rows.length,
      allUnderCap: rows.every((r) => r.underCap),
      medianBytes: Math.round(median(rows.map((r) => r.fileBytes))),
      maxBytes: Math.max(...rows.map((r) => r.fileBytes)),
      medianDecodeMs: +median(rows.map((r) => r.decodeMs)).toFixed(2),
      maxDecodeMs: +Math.max(...rows.map((r) => r.decodeMs)).toFixed(2),
      medianBake1kBc7Ms: +median(rows.map((r) => r.bake1kBc7Ms)).toFixed(2),
      medianAlbedoPsnrDb: +median(rows.map((r) => r.albedoPsnrDb)).toFixed(2),
      medianRelitPsnrDb: +median(rows.map((r) => r.relitPsnrDb)).toFixed(2),
      medianMsSsim: +median(rows.map((r) => r.msSsim)).toFixed(4),
      medianVggLpips: +median(rows.map((r) => r.vggLpips)).toFixed(4),
      medianNormalAngDeg: +median(rows.map((r) => r.normalAngMeanDeg)).toFixed(2),
      medianDeltaE: +median(rows.map((r) => r.deltaEMean)).toFixed(2),
      totalNormalViolations: rows.reduce((s, r) => s + r.normalViolations, 0),
      allWhiteFurnacePassed: rows.every((r) => r.whiteFurnacePass),
    };
    if (!skipMultires && rows.some((r) => r.multiRes)) {
      const mSum = {};
      for (const rKey of ['1024', '2048', '4096']) {
        const mrRows = rows.map((r) => r.multiRes?.[rKey]).filter(Boolean);
        if (!mrRows.length) continue;
        mSum[rKey] = {
          medianRgba8AlbedoPsnrDb: +median(mrRows.map((x) => x.rgba8.albedoPsnrDb)).toFixed(2),
          medianBc7AlbedoPsnrDb: mrRows[0].bc7 ? +median(mrRows.map((x) => x.bc7.albedoPsnrDb)).toFixed(2) : null,
          medianRgba8NormalDeg: +median(mrRows.map((x) => x.rgba8.normalAngMeanDeg)).toFixed(2),
          medianRgba8RoughnessMae: +median(mrRows.map((x) => x.rgba8.roughnessMae)).toFixed(4),
          medianBaseline1kBilinearPsnrDb: mrRows[0].rgba8.baseline1kUpscaled
            ? +median(mrRows.map((x) => x.rgba8.baseline1kUpscaled.albedoPsnrBilinearDb)).toFixed(2)
            : null,
          medianDeltaVs1kBilinearDb: mrRows[0].rgba8.deltaVs1kBilinearDb !== undefined
            ? +median(mrRows.map((x) => x.rgba8.deltaVs1kBilinearDb)).toFixed(2)
            : null,
          beats1kBilinearCount: mrRows[0].rgba8.beats1kBilinear !== undefined
            ? mrRows.filter((x) => x.rgba8.beats1kBilinear).length
            : null,
          medianFineContrastRatio: +median(mrRows.map((x) => x.rgba8.fineContrastRatio)).toFixed(3),
          medianVsSameResBc7Ratio: mrRows[0].vsSameResBc7Ratio ? +median(mrRows.map((x) => x.vsSameResBc7Ratio)).toFixed(2) : null,
        };
      }
      results.multiResSummaries[tier.key] = mSum;
    }
  }

  // 8. Zero-Leak GPU Ledger Verification
  s6k.dispose();
  results.leakCheck = s6k.vramSnapshot();
  py.close();
  device.destroy();

  writeFileSync(outJson, JSON.stringify(results, null, 2));
  console.log('\n=== SYNTH-6K v6.0 TIER SUMMARIES ===');
  for (const [k, s] of Object.entries(results.tierSummaries)) {
    console.log(
      `${k.padEnd(10)}: n=${s.count} capOK=${s.allUnderCap} med=${(s.medianBytes / 1024).toFixed(1)} KiB (max ${(s.maxBytes / 1024).toFixed(1)}) | `
      + `dec=${s.medianDecodeMs}ms bake1K=${s.medianBake1kBc7Ms}ms | `
      + `AlbPSNR=${s.medianAlbedoPsnrDb}dB Relit=${s.medianRelitPsnrDb}dB SSIM=${s.medianMsSsim} VGG=${s.medianVggLpips} Nrm=${s.medianNormalAngDeg}°`,
    );
  }
  console.log(`Leak check: liveBytes=${results.leakCheck?.liveBytes} activeHandles=${results.leakCheck?.activeHandles}`);
  console.log(`Saved ${outJson}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
