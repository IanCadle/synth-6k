// Synth-6K TypeScript Declaration <-> Runtime Export Parity & `tsc --noEmit` Test Suite (D4)
// Verifies:
//  1. Every exported subpath in `package.json` has its own accurate `.d.ts` file
//  2. The set of runtime exported value symbols of EVERY subpath matches the `.d.ts` exported value symbols 1:1
//     (ZERO missing declarations AND ZERO phantom declarations that compile in TS and fail at runtime!)
//  3. `tsc --noEmit` passes cleanly on `types/*.d.ts` AND on a consumer `.ts` file importing every subpath!

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function getDtsValueExports(dtsAbsPath) {
  const host = ts.createCompilerHost({
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
    noEmit: true,
    types: ['@webgpu/types'],
  });
  const program = ts.createProgram([dtsAbsPath], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
    noEmit: true,
    types: ['@webgpu/types'],
  }, host);
  const checker = program.getTypeChecker();
  const sf = program.getSourceFile(dtsAbsPath);
  assert.ok(sf, `TypeScript failed to load ${dtsAbsPath}`);
  const modSym = checker.getSymbolAtLocation(sf);
  assert.ok(modSym, `No module symbol for ${dtsAbsPath}`);

  const values = new Set();
  for (const sym of checker.getExportsOfModule(modSym)) {
    const resolved = (sym.flags & ts.SymbolFlags.Alias) ? checker.getAliasedSymbol(sym) : sym;
    if ((resolved.flags & ts.SymbolFlags.Value) !== 0) {
      values.add(sym.getName());
    }
  }
  return values;
}

test('D4: Every package.json entry point has exact 1:1 runtime <-> .d.ts export parity', async () => {
  const checked = [];
  for (const [subpath, target] of Object.entries(pkg.exports)) {
    if (!target || typeof target !== 'object' || !target.import) continue;
    assert.ok(target.types, `package.json export "${subpath}" missing "types" field`);
    const jsPath = path.resolve(ROOT, target.import);
    const dtsPath = path.resolve(ROOT, target.types);
    assert.ok(existsSync(jsPath), `Missing JS entry for "${subpath}": ${jsPath}`);
    assert.ok(existsSync(dtsPath), `Missing .d.ts entry for "${subpath}": ${dtsPath}`);

    const runtimeMod = await import(pathToFileURL(jsPath).href);
    const runtimeExports = new Set(Object.keys(runtimeMod));
    const dtsValueExports = getDtsValueExports(dtsPath);

    const missingInDts = [...runtimeExports].filter((k) => !dtsValueExports.has(k)).sort();
    const phantomInDts = [...dtsValueExports].filter((k) => !runtimeExports.has(k)).sort();

    assert.deepEqual(
      missingInDts,
      [],
      `Export "${subpath}" (${target.types}) is MISSING runtime exports: ${missingInDts.join(', ')}`,
    );
    assert.deepEqual(
      phantomInDts,
      [],
      `Export "${subpath}" (${target.types}) declares PHANTOM exports not present at runtime: ${phantomInDts.join(', ')}`,
    );
    checked.push(`${subpath} (${runtimeExports.size})`);
  }
  assert.ok(checked.length >= 8, `Expected >= 8 typed entry points, checked: ${checked.join(', ')}`);

  // Also directly verify `src/s6k-micro-detail.js` <-> `types/micro-detail.d.ts` 1:1 parity
  // (works seamlessly both before and after `package.json` wires `"./micro-detail"`)
  if (!pkg.exports['./micro-detail']) {
    const mdJs = path.join(ROOT, 'src', 's6k-micro-detail.js');
    const mdDts = path.join(ROOT, 'types', 'micro-detail.d.ts');
    assert.ok(existsSync(mdJs), `Missing JS entry for "./micro-detail": ${mdJs}`);
    assert.ok(existsSync(mdDts), `Missing .d.ts entry for "./micro-detail": ${mdDts}`);
    const mdRuntime = new Set(Object.keys(await import(pathToFileURL(mdJs).href)));
    const mdDtsExports = getDtsValueExports(mdDts);
    assert.deepEqual([...mdRuntime].filter((k) => !mdDtsExports.has(k)).sort(), [], 'types/micro-detail.d.ts missing runtime exports');
    assert.deepEqual([...mdDtsExports].filter((k) => !mdRuntime.has(k)).sort(), [], 'types/micro-detail.d.ts has phantom exports');
  }
});

test('D4: TypeScript strict typecheck passes on types/*.d.ts and consumer imports across all subpaths', () => {
  const configPath = path.join(ROOT, 'types', 'tsconfig.json');
  assert.ok(existsSync(configPath), 'types/tsconfig.json missing');
  const readCfg = ts.readConfigFile(configPath, ts.sys.readFile);
  assert.equal(readCfg.error, undefined, readCfg.error?.messageText?.toString());
  const parsed = ts.parseJsonConfigFileContent(readCfg.config, ts.sys, path.dirname(configPath));

  // Add a temporary consumer file that imports types & values from every subpath entry
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-tsc-d4-'));
  const consumerFile = path.join(tmpDir, 'consumer.ts');
  const rel = (p) => path.relative(tmpDir, path.join(ROOT, p)).replace(/\\/g, '/');
  writeFileSync(consumerFile, [
    `import { createGelatinSynth6k, decodeS6k, decodeS6kAsync, S6K_CHANNEL_MASK, S6kFormatError, S6kSizeError } from '${rel('types/index.js')}';`,
    `import { Synth6kBaker, bcnRowStrideVec4, validateBakeSize } from '${rel('types/baker.js')}';`,
    `import { encodeNcapSection, decodeNcapSection, f16ToF32 } from '${rel('types/codec.js')}';`,
    `import { createDefaultCorePreset, HALO_PX, W, S6K_CODEC_LIMITS } from '${rel('types/schema.js')}';`,
    `import { GpuResourceLedger } from '${rel('types/ledger.js')}';`,
    `import { S6kVirtualTileCache } from '${rel('types/virtual-cache.js')}';`,
    `import { S6kDecodeWorkerPool, createDecodeWorkerPool, terminateDefaultDecodePool } from '${rel('types/worker.js')}';`,
    `import { S6K_MICRO_DETAIL_MODE, S6K_MICRO_DETAIL_DEFAULTS, inferMicroDetailParams, packMicroDetailUniform, getMicroDetailWgsl, evalMicroDetailFootprintCpu, evalMicroDetailEdgeMaskCpu, evalMicroDetailApplyCpu, evalMicroDetailCpu } from '${rel('types/micro-detail.js')}';`,
    `import type { S6kMicroDetailParams, S6kMicroDetailMode } from '${rel('types/index.js')}';`,
    '',
    'export async function smoke(device: GPUDevice, bin: Uint8Array) {',
    '  const s6k = createGelatinSynth6k(device);',
    '  const dec = decodeS6k(bin);',
    '  const decAsync = await decodeS6kAsync(bin);',
    '  const pool = createDecodeWorkerPool({ maxWorkers: 2 });',
    '  const mat = await s6k.bakeGelatinMaterial(dec, { size: 1024, format: "auto", antiRepeat: true });',
    '  const rawMat = await s6k.bakeMaterial(dec, { size: 1024 });',
    '  const mdDefault: S6kMicroDetailParams | undefined = rawMat.microDetailDefault;',
    '  const mdMode: S6kMicroDetailMode = S6K_MICRO_DETAIL_MODE.GRANULAR;',
    '  const mdInferred = inferMicroDetailParams(dec);',
    '  const mdUniform = packMicroDetailUniform(mdInferred);',
    '  const mdWgsl = getMicroDetailWgsl();',
    '  const mdFp = evalMicroDetailFootprintCpu([1 / 32, 0], [0, 1 / 32], mdUniform);',
    '  const mdEdge = evalMicroDetailEdgeMaskCpu([0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]);',
    '  const mdApplied = evalMicroDetailApplyCpu([0, 0], [0.5, 0.5], [1024, 1024], 0, 1, mdFp, [0, 0, 1], 0.7, 1, mdEdge, 1, mdUniform);',
    '  const mdFull = evalMicroDetailCpu({ dTexDx: [1 / 32, 0], dTexDy: [0, 1 / 32], params: mdUniform });',
    '  const ledger = new GpuResourceLedger(device);',
    '  const baker = new Synth6kBaker(device, { ledger });',
    '  const cache = new S6kVirtualTileCache(baker);',
    '  const core = createDefaultCorePreset(1);',
    '  void [S6K_CHANNEL_MASK.METALLIC, S6K_CODEC_LIMITS.MAX_FILE_BYTES, S6kFormatError, S6kSizeError, S6kDecodeWorkerPool, terminateDefaultDecodePool, validateBakeSize, bcnRowStrideVec4(1024), encodeNcapSection, decodeNcapSection, f16ToF32(0), HALO_PX, W.SEED, core, decAsync, pool, mat, cache, S6K_MICRO_DETAIL_DEFAULTS, mdDefault, mdMode, mdWgsl, mdApplied, mdFull];',
    '}',
  ].join('\n'));

  try {
    const program = ts.createProgram([...parsed.fileNames, consumerFile], parsed.options);
    const diags = ts.getPreEmitDiagnostics(program);
    const formatted = diags.map((d) => {
      const msg = ts.flattenDiagnosticMessageText(d.messageText, '\n');
      if (!d.file || d.start === undefined) return msg;
      const { line, character } = d.file.getLineAndCharacterOfPosition(d.start);
      return `${d.file.fileName}:${line + 1}:${character + 1} TS${d.code}: ${msg}`;
    });
    assert.deepEqual(formatted, [], `TypeScript errors:\n${formatted.join('\n')}`);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('F4a: TypeScript consumer fixture validates rectangular encodeRGBA8LayerPair, shared result types, forwarding wrappers & flowMaxTurn (0 diagnostics)', () => {
  const configPath = path.join(ROOT, 'types', 'tsconfig.json');
  const readCfg = ts.readConfigFile(configPath, ts.sys.readFile);
  assert.equal(readCfg.error, undefined, readCfg.error?.messageText?.toString());
  const options = ts.parseJsonConfigFileContent(readCfg.config, ts.sys, path.dirname(configPath)).options;

  const virtualFile = path.resolve(ROOT, 'probe-f4a-consumer.mts');
  const source = [
    "import type {",
    "  Synth6kBaker,",
    "  S6kAntiRepeatOptions,",
    "  S6kEncodeLayerOptions,",
    "  S6kEncodeLayerResult,",
    "  S6kEncodeLayerPairOptions,",
    "  S6kEncodeLayerPairResult,",
    "  S6kPassthroughCallback,",
    "} from './types/baker.js';",
    "import type {",
    "  GelatinSynth6kInstance,",
    "  S6kAtlasArray,",
    "  S6kEncodeLayerResult as IndexEncodeLayerResult,",
    "  S6kEncodeLayerPairResult as IndexEncodeLayerPairResult,",
    "} from './types/index.js';",
    "import { resolveAntiRepeatParams } from './types/index.js';",
    "",
    "declare const b: Synth6kBaker;",
    "declare const s6k: GelatinSynth6kInstance;",
    "declare const atlas: S6kAtlasArray;",
    "declare const a: GPUTexture;",
    "declare const n: GPUTexture;",
    "declare const p: Uint8Array;",
    "",
    "export async function verifyF4aConsumer(): Promise<void> {",
    "  // Exact types712.mjs rectangular pair options & result checks",
    "  const w: S6kEncodeLayerPairOptions = { width: 8 };",
    "  const h: S6kEncodeLayerPairOptions = { height: 16 };",
    "  const pairRes: S6kEncodeLayerPairResult = await b.encodeRGBA8LayerPair(p, p, a, 0, 0, { dstTexB: n, width: 8, height: 16 });",
    "  const pw: number = pairRes.width;",
    "  const ph: number = pairRes.height;",
    "  const pfb: GPUTextureFormat = pairRes.formatB;",
    "",
    "  // Single-layer non-optional width/height + callback ctx.{width,height}",
    "  const cb: S6kPassthroughCallback = ({ width, height }) => { void (width + height); };",
    "  const layerOpts: S6kEncodeLayerOptions = { width: 8, height: 16 };",
    "  const layerRes: S6kEncodeLayerResult = await b.encodeRGBA8Layer(cb, a, 0, layerOpts);",
    "  const lw: number = layerRes.width;",
    "  const lh: number = layerRes.height;",
    "",
    "  // All 5 forwarding wrappers in types/index.d.ts",
    "  const r1: IndexEncodeLayerResult = await atlas.encodeLayer(0, p, layerOpts);",
    "  const r2: IndexEncodeLayerPairResult = await atlas.encodeLayerPair(0, p, 1, p, { width: 8, height: 16 });",
    "  const r3: IndexEncodeLayerResult = await s6k.encodeLayerToTexture(a, 0, p, layerOpts);",
    "  const r4: IndexEncodeLayerResult = await s6k.encodeLayerToAtlas(p, 0, atlas, 0, layerOpts);",
    "  const r5: IndexEncodeLayerPairResult = await s6k.encodeLayerPairToAtlas(p, 0, p, 0, atlas, 0, 1, { dstTexB: n, width: 8, height: 16 });",
    "  const fw: number = r1.width + r2.width + r3.width + r4.width + r5.width;",
    "  const fh: number = r1.height + r2.height + r3.height + r4.height + r5.height;",
    "  const fbs: GPUTextureFormat[] = [r2.formatB, r5.formatB];",
    "",
    "  // S6kAtlasArray.isASTC / isCompressed, resolveAntiRepeatParams().tileOffset & S6kAntiRepeatOptions.flowMaxTurn",
    "  const flags: boolean[] = [atlas.isASTC, atlas.isCompressed];",
    "  const arOpts: S6kAntiRepeatOptions = { enabled: true, rotateMode: 'flow', flowTex: n, flowStrength: 0.5, flowMaxTurn: [12.5, 4.0] };",
    "  const resolved = resolveAntiRepeatParams(arOpts);",
    "  const [offX, offY]: [number, number] = resolved.tileOffset;",
    "  void [w, h, pw, ph, pfb, lw, lh, fw, fh, fbs, flags, offX, offY];",
    "}",
  ].join('\n');

  const host = ts.createCompilerHost(options);
  const origGetSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, languageVersion, ...rest) => (
    path.resolve(fileName) === virtualFile
      ? ts.createSourceFile(fileName, source, ts.ScriptTarget.ES2022)
      : origGetSourceFile(fileName, languageVersion, ...rest)
  );
  const program = ts.createProgram([virtualFile], options, host);
  const diags = ts.getPreEmitDiagnostics(program).map((d) => {
    const msg = ts.flattenDiagnosticMessageText(d.messageText, ' ');
    return `TS${d.code}: ${msg}`;
  });
  assert.deepEqual(diags, [], `F4a consumer fixture TypeScript diagnostics:\n${diags.join('\n')}`);
});
