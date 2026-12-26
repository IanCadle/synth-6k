// TypeScript declarations for Synth-6K v6.0 & `@gelatin/engine` (v1.7 / v1.8 / v19-ready) integration

export declare const S6K_MAGIC: 0x324B3653;
export declare const S6K_RAW_MAGIC: 0x57523653;
export declare const S6K_VERSION_MAJOR: 2;
export declare const S6K_VERSION_MINOR: 0;
export declare const CORE_WORDS: 2176;
export declare const CORE_VEC4S: 544;
export declare const CORE_UNPACKED_BYTES: 8704;
export declare const CLASSIC_MAX_BYTES: 6144;
export declare const ULTRA_MAX_BYTES: 16384;
export declare const BLUEPRINT_MAX_BYTES: 163840;
export declare const NTC_MAX_BYTES: 1572864;
export declare const HALO_PX: 64;
export declare const QUAD_CORE: 1024;
export declare const VIRTUAL_APRON: 4;
export declare const S6K_HARMONIC_MAX: 6;
export declare const S6K_NCA_HEADER_WORDS: 256;

export declare const S6K_PROFILE: Readonly<{
  CLASSIC_6K: 0;
  ULTRA_16K: 1;
  BLUEPRINT_160K: 2;
  NTC_1536K: 3;
}>;

export declare const S6K_CODEC: Readonly<{
  RAW_F32: 0;
  F16_DELTA_TRANSPOSE: 1;
  ABAC32_F16: 2;
  ABAC32_NCAP: 3;
  RANS_NTCB: 4;
}>;

export declare const S6K_AUX_TYPE: Readonly<{
  NONE: 0;
  METALLIC: 1;
  TRANSLUCENCY: 2;
}>;

export declare const S6K_CHANNEL_MASK: Readonly<{
  NONE: 0x00;
  METALLIC: 0x01;
  THICKNESS: 0x02;
  OPACITY: 0x04;
  EMISSIVE_RAMP: 0x08;
  EMISSIVE_RGB: 0x10;
  ANISOTROPY: 0x20;
}>;

export declare const S6K_NCAP_FLAG: Readonly<{
  WBITS_MASK: 0x03;
  MULTI_HARMONIC: 0x04;
  ALPHA_META: 0x08;
  EMISSIVE_HDR: 0x10;
  V5: 0x80;
}>;

export declare const S6K_EMISSIVE_MODE: Readonly<{
  NONE: 0;
  RAMP4: 1;
  RGB_YCOCG: 2;
}>;

export declare const S6K_FOURCC: Readonly<{
  CORE: number;
  HARM: number;
  ATOM: number;
  MPDE: number;
  OT3P: number;
  NCAP: number;
  NTCB: number;
}>;

export declare const S6K_NTCB_FLAG: Readonly<{
  BORDER_CLAMP: 0x01;
  HAS_FINE_NCA: 0x02;
  ALPHA_META: 0x04;
  EMISSIVE_HDR: 0x08;
}>;

export declare const S6K_NTCB_LIMITS: Readonly<{
  C0: 16;
  C1: 8;
  D_IN: 56;
  H_MLP: 64;
  NUM_HIDDEN: 2;
  D_OUT: 16;
  GPU_VEC4S: 2224;
  GPU_WORDS: 8896;
  MIN_GRID_DIM: 16;
  MAX_GRID_DIM: 2048;
  MIN_BITS: 2;
  MAX_BITS: 8;
  RANS_M_BITS: 12;
  RANS_M: 4096;
  MODE_Q_HALO_TIER2: 12;
  MODE_Q_HALO_TIER3: 0;
}>;

export declare const SHARED_FILTER_F32: Float32Array;
export declare const W: Readonly<Record<string, number>>;

export type S6kAuxType = 0 | 1 | 2;
export type S6kEmissiveMode = 0 | 1 | 2;
export type S6kAuxChannel = 0 | 1 | 2 | 3 | 'r' | 'g' | 'b' | 'a' | 'R' | 'G' | 'B' | 'A' | 'gray' | 'grayscale' | null;
export type S6kFormat = 'bc7' | 'bc7-rgba-unorm' | 'bc7+bc5' | 'rgba8';
export type S6kColorSpace = 'linear' | 'srgb';
export type S6kBcMode = 'color' | 'data' | 'normal' | 'uniform';

export interface S6kChannelSlots {
  channelMask: number;
  extCount: number;
  metallicSlot: number;
  thicknessSlot: number;
  opacitySlot: number;
  emissiveSlot: number;
  emissiveMode: S6kEmissiveMode;
  anisoSlot: number;
}

export interface S6kHarmonicWave {
  kx: number;
  ky: number;
  amp: number;
  phi: number;
}

export interface S6kNcapSection {
  isV5: boolean;
  hiddenH: number;
  numLevels: number;
  flags: number;
  weightBits: 6 | 7 | 8;
  channelMask: number;
  slots: S6kChannelSlots;
  auxType: S6kAuxType;
  auxMean: number;
  auxStd: number;
  extMean: Float32Array;
  extStd: Float32Array;
  harmonics: S6kHarmonicWave[];
  alphaCutoff: number;
  alphaSlope: number;
  alphaCoverage0: number;
  emissiveIntensity: number;
  emissiveRamp: Float32Array;
  levelSteps: Uint8Array;
  phaseFreq: Int8Array;
  anchorGain: Float32Array;
  outMean: Float32Array;
  outStd: Float32Array;
  gpuWeightsF32: Float32Array;
}

export interface S6kNcapEncodeInput {
  isV5?: boolean;
  hiddenH: number;
  numLevels: number;
  flags?: number;
  weightBits?: 6 | 7 | 8;
  channelMask?: number;
  auxType?: S6kAuxType;
  auxMean?: number;
  auxStd?: number;
  extMean?: ArrayLike<number>;
  extStd?: ArrayLike<number>;
  harmonics?: ReadonlyArray<S6kHarmonicWave>;
  harmonicK?: ArrayLike<number>;
  harmonicAmpU8?: ArrayLike<number>;
  harmonicPhiU8?: ArrayLike<number>;
  alphaCutoff?: number;
  alphaSlope?: number;
  alphaCoverage0?: number;
  emissiveIntensity?: number;
  emissiveRamp?: ArrayLike<number>;
  levelSteps: ArrayLike<number>;
  phaseFreq?: ArrayLike<number>;
  anchorGain?: ArrayLike<number>;
  outMean: ArrayLike<number>;
  outStd: ArrayLike<number>;
  w1_q: Int8Array;
  w1_s: Float32Array;
  w2_q: Int8Array;
  w2_s: Float32Array;
  e_q: Int8Array;
  e_s: Float32Array;
  tb_q: Int8Array;
  tb_s: number;
  ns_q: Uint8Array;
  ns_s: number;
}

export interface S6kNtcbSection {
  version: number;
  flags: number;
  borderClamp: boolean;
  hasFineNca: boolean;
  channelMask: number;
  slots: S6kChannelSlots;
  auxType: S6kAuxType;
  auxMean: number;
  auxStd: number;
  W0: number;
  H0: number;
  C0: number;
  bits0: number;
  W1: number;
  H1: number;
  C1: number;
  bits1: number;
  H_mlp: number;
  numHidden: number;
  maxResidual: number;
  outMean: Float32Array;
  outStd: Float32Array;
  extMean: Float32Array;
  extStd: Float32Array;
  alphaCutoff: number;
  alphaSlope: number;
  alphaCoverage0: number;
  emissiveIntensity: number;
  emissiveRamp: Float32Array;
  g0Min: Float32Array;
  g0Scale: Float32Array;
  g1Min: Float32Array;
  g1Scale: Float32Array;
  g0Rgba: Uint8Array;
  g1Rgba: Uint8Array;
  uNtcF32: Float32Array;
  pbrWeightsF32: Float32Array;
  byteBreakdown: { mlpBytes: number; g0Bytes: number; g1Bytes: number; totalBytes: number };
}

export interface S6kNtcbEncodeInput {
  W0: number;
  H0: number;
  W1: number;
  H1: number;
  C0?: 16;
  C1?: 8;
  H_mlp?: 64;
  numHidden?: 2;
  bits0: number;
  bits1: number;
  flags?: number;
  borderClamp?: boolean;
  hasFineNca?: boolean;
  channelMask?: number;
  maxResidual?: number;
  outMean: ArrayLike<number>;
  outStd: ArrayLike<number>;
  extMean?: ArrayLike<number>;
  extStd?: ArrayLike<number>;
  alphaCutoff?: number;
  alphaSlope?: number;
  alphaCoverage0?: number;
  emissiveIntensity?: number;
  emissiveRamp?: ArrayLike<number>;
  g0Min: ArrayLike<number>;
  g0Scale: ArrayLike<number>;
  g1Min: ArrayLike<number>;
  g1Scale: ArrayLike<number>;
  w0_s: ArrayLike<number>;
  b0: ArrayLike<number>;
  w1_s: ArrayLike<number>;
  b1: ArrayLike<number>;
  w2_s: ArrayLike<number>;
  b2: ArrayLike<number>;
  w0_q: Int8Array;
  w1_q: Int8Array;
  w2_q: Int8Array;
  g0_q: Uint8Array;
  g1_q: Uint8Array;
}

export interface S6kDecodedPreset {
  magic: number;
  version: string;
  profile: number;
  flags: number;
  totalBytes: number;
  crc32c: number;
  seed: number;
  nativeResLog2: number;
  haloPx: number;
  coreWords: number;
  physSizeM: number;
  heightScaleM: number;
  slug: string;
  coreF32: Float32Array;
  sections: {
    HARM?: Float32Array;
    ATOM?: Float32Array;
    MPDE?: Float32Array;
    OT3P?: Float32Array;
    NCAP?: S6kNcapSection;
    NTCB?: S6kNtcbSection;
    [name: string]: Float32Array | S6kNcapSection | S6kNtcbSection | undefined;
  };
  sectionStats: Array<{
    name: string;
    codec: number;
    words: number;
    encodedBytes: number;
  }>;
}

export type S6kPresetInput = Uint8Array | ArrayBuffer | ArrayBufferView | Float32Array | S6kDecodedPreset;

export type S6kPassthroughCallback = (ctx: {
  device: GPUDevice;
  texture: GPUTexture;
  view: GPUTextureView;
  size: number;
  layer: number;
}) => void | Promise<void>;

export type S6kPassthroughSource =
  | GPUTexture
  | Uint8Array
  | ArrayBuffer
  | ArrayBufferView
  | ImageBitmap
  | HTMLCanvasElement
  | OffscreenCanvas
  | HTMLImageElement
  | S6kPassthroughCallback;

export type GelatinGpuContext =
  | GPUDevice
  | { device: GPUDevice }
  | { renderer: { device?: GPUDevice; getDevice?: () => GPUDevice } }
  | { gpu: { device?: GPUDevice; getDevice?: () => GPUDevice } }
  | { getDevice: () => GPUDevice };

export interface S6kLedgerSnapshot {
  liveBytes: number;
  peakBytes: number;
  steadyMiB: number;
  peakMiB: number;
  activeHandles: number;
  allocCount?: number;
  destroyCount?: number;
  byCategoryBytes?: Record<string, number>;
  byCategoryMiB?: Record<string, number>;
  liveMB?: number;
  peakMB?: number;
  liveTextures?: number;
  liveBuffers?: number;
  source?: 'gelatin' | string;
}

export declare class GpuResourceLedger {
  device: GPUDevice;
  liveBytes: number;
  peakBytes: number;
  allocCount: number;
  destroyCount: number;
  constructor(device: GPUDevice);
  createBuffer(desc: GPUBufferDescriptor, category?: string): GPUBuffer;
  createTexture(desc: GPUTextureDescriptor, category?: string): GPUTexture;
  snapshot(): S6kLedgerSnapshot;
}

export interface S6kEnsureReadyOptions {
  legacy?: boolean;
  nca?: boolean;
  living?: boolean;
  v5Ext?: boolean;
  v6Ntc?: boolean;
}

export interface S6kBakeAuxPackTarget {
  dstTex: GPUTexture;
  prevTex?: GPUTexture | null;
  channelMode: 0 | 1 | 2 | 3 | 4;
  initZero?: boolean;
  forceAlphaOne?: boolean;
}

export interface S6kBakeMaterialOptions {
  size?: number;
  mode?: 'auto' | 'tiled' | 'monolithic';
  format?: S6kFormat;
  generateMips?: boolean;
  seedOffset?: number;
  detailSeed?: number | null;
  detailStrength?: number;
  maxResidual?: number | null;
  unbounded?: boolean;
  overrideOtEnabled?: boolean | null;
  overrideDtcwtJ?: number | null;
  captureDiagnostics?: boolean;
  targetTex0?: GPUTexture | null;
  targetTex1?: GPUTexture | null;
  targetLayer?: number | null;
  targetLayer0?: number | null;
  targetLayer1?: number | null;
  wait?: boolean;
  auxPack?: S6kBakeAuxPackTarget | null;
}

export interface S6kBakedMaterial {
  slug: string;
  tex0: GPUTexture | null;
  tex1: GPUTexture | null;
  albedoRoughTex: GPUTexture | null;
  normalAoHeightTex: GPUTexture | null;
  format0: GPUTextureFormat;
  format1: GPUTextureFormat;
  layer0: number | null;
  layer1: number | null;
  isBC: boolean;
  isNca?: boolean;
  isNtc?: boolean;
  isBlueprint?: boolean;
  isV5?: boolean;
  isV6?: boolean;
  borderClamp?: boolean;
  profile?: number;
  hiddenH?: number;
  channelMask?: number;
  auxType?: S6kAuxType;
  numLevels?: number;
  size: number;
  mipCount: number;
  bakeMs: number;
  residentBytes: number;
  residentMiB: number;
  height512: Float32Array | null;
  aoHeightScale: number;
  ledgerSnapshot: S6kLedgerSnapshot | null;
  readMipRGBA8(which: 0 | 1 | '0' | '1' | 'tex0' | 'tex1', mip?: number): Promise<Uint8Array>;
  readMipRawBytes(which: 0 | 1 | '0' | '1' | 'tex0' | 'tex1', mip?: number): Promise<Uint8Array>;
  destroy(): void;
}

export interface S6kEncodeLayerOptions {
  size?: number | null;
  width?: number | null;
  height?: number | null;
  generateMips?: boolean;
  mipCount?: number | null;
  srcLayer?: number;
  srcWidth?: number | null;
  srcHeight?: number | null;
  hasMips?: boolean;
  colorSpace?: S6kColorSpace;
  bcMode?: S6kBcMode | null;
  enableMode5?: boolean;
  uniformWeights?: boolean;
  wrap?: boolean;
  wait?: boolean;
}

export interface S6kEncodeLayerPairOptions {
  dstTexB?: GPUTexture;
  size?: number | null;
  generateMips?: boolean;
  mipCount?: number | null;
  srcLayerA?: number;
  srcLayerB?: number;
  srcWidthA?: number | null;
  srcHeightA?: number | null;
  srcWidthB?: number | null;
  srcHeightB?: number | null;
  hasMips?: boolean;
  hasMipsA?: boolean;
  hasMipsB?: boolean;
  colorSpace?: S6kColorSpace;
  colorSpaceA?: S6kColorSpace;
  colorSpaceB?: S6kColorSpace;
  bcModeA?: S6kBcMode;
  bcModeB?: S6kBcMode;
  enableMode5?: boolean;
  uniformWeights?: boolean;
  wrap?: boolean;
  wrapA?: boolean;
  wrapB?: boolean;
  wait?: boolean;
}

export interface S6kPackAuxOptions {
  size?: number | null;
  dstLayer?: number;
  initZero?: boolean;
  forceAlphaOne?: boolean;
  generateMips?: boolean;
  seedOffset?: number;
  detailSeed?: number | null;
  detailStrength?: number;
  maxResidual?: number | null;
  wait?: boolean;
}

export interface S6kPackAuxResult {
  slug: string;
  auxType: S6kAuxType;
  channelMode: number;
  size: number;
  mipCount: number;
  layer: number;
  bakeMs: number;
}

export interface S6kBakeGelatinMaterialOptions {
  size?: number;
  format?: 'bc7' | 'bc7-rgba-unorm' | 'rgba8';
  generateMips?: boolean;
  includeHeight?: boolean;
  includeAux?: boolean;
  seedOffset?: number;
  detailSeed?: number | null;
  detailStrength?: number;
  maxResidual?: number | null;
  fallbackMetallic?: number;
  fallbackThickness?: number;
  label?: string | null;
  wait?: boolean;
}

export interface GelatinPbrMaterialProps {
  color: [number, number, number];
  roughness: number;
  metallic: number;
  normalStrength: number;
  aoStrength: number;
  baseColorTexture: GPUTexture;
  normalTexture: GPUTexture;
  metallicRoughnessTexture: GPUTexture;
  occlusionTexture: GPUTexture;
  alphaMode?: 'MASK';
  alphaCutoff?: number;
  doubleSided?: boolean;
  emissiveTexture?: GPUTexture;
  emissive?: [number, number, number];
  emissiveIntensity?: number;
  anisotropyTexture?: GPUTexture;
  anisotropy?: number;
  anisoAngle?: number;
  thicknessTexture?: GPUTexture;
  thickness?: number;
}

export interface S6kGelatinMaterial {
  slug: string;
  baseColorTexture: GPUTexture;
  normalTexture: GPUTexture;
  metallicRoughnessTexture: GPUTexture;
  occlusionTexture: GPUTexture;
  heightTexture: GPUTexture | null;
  thicknessTexture: GPUTexture | null;
  emissiveTexture: GPUTexture | null;
  anisotropyTexture: GPUTexture | null;
  materialProps: GelatinPbrMaterialProps;
  channelMask: number;
  slots: S6kChannelSlots;
  auxType: S6kAuxType;
  hasMetallic: boolean;
  hasThickness: boolean;
  hasTranslucency: boolean;
  hasOpacity: boolean;
  hasEmissive: boolean;
  hasAnisotropy: boolean;
  isNtc?: boolean;
  isBlueprint?: boolean;
  borderClamp?: boolean;
  alphaCutoff: number | null;
  emissiveIntensity: number;
  format: GPUTextureFormat;
  isBC: boolean;
  size: number;
  mipCount: number;
  bakeMs: number;
  residentBytes: number;
  residentMiB: number;
  dispose(): void;
  destroy(): void;
}

export interface S6kAtlasPresetSlot {
  preset: S6kPresetInput;
  albedoRoughLayer?: number | null;
  normalAoHeightLayer?: number | null;
  layer?: number | null;
  layer0?: number | null;
  layer1?: number | null;
  auxChannel?: S6kAuxChannel;
  seedOffset?: number;
  detailSeed?: number | null;
  detailStrength?: number;
  maxResidual?: number | null;
  unbounded?: boolean;
  mode?: 'auto' | 'tiled' | 'monolithic';
  overrideOtEnabled?: boolean | null;
  overrideDtcwtJ?: number | null;
  name?: string;
}

export interface S6kAtlasPassthroughSlot {
  layer: number;
  source?: S6kPassthroughSource | null;
  copyFromLayer?: number | null;
  passthrough?: boolean;
  mipCount?: number | null;
  srcLayer?: number;
  srcWidth?: number | null;
  srcHeight?: number | null;
  hasMips?: boolean;
  colorSpace?: S6kColorSpace;
  bcMode?: S6kBcMode | null;
  enableMode5?: boolean;
  uniformWeights?: boolean;
  wrap?: boolean;
  name?: string;
}

export type S6kAtlasSlot = S6kAtlasPresetSlot | S6kAtlasPassthroughSlot;

export interface S6kAtlasLayerReport {
  kind: 's6k' | 'passthrough' | 'copy' | 'reserved';
  slug: string;
  layer0: number | null;
  layer1: number | null;
  auxChannel?: S6kAuxChannel;
  copiedFrom?: number;
  bakeMs: number;
  aoHeightScale?: number;
}

export interface S6kAtlasProgressEvent extends S6kAtlasLayerReport {
  index: number;
  completed: number;
  total: number;
  slot: S6kAtlasSlot;
}

export interface S6kBakeAtlasArrayOptions {
  size?: number;
  format?: 'bc7' | 'bc7-rgba-unorm' | 'rgba8';
  generateMips?: boolean;
  layerCount?: number | null;
  totalLayers?: number | null;
  targetTexture?: GPUTexture | null;
  mode?: 'auto' | 'tiled' | 'monolithic';
  extraUsage?: number;
  label?: string;
  passthroughLayers?: readonly S6kAtlasPassthroughSlot[] | null;
  auxLayer?: number | null;
  auxForceAlphaOne?: boolean;
  pipeline?: boolean;
  onProgress?: ((ev: S6kAtlasProgressEvent) => void) | null;
}

export interface S6kAtlasArray {
  texture: GPUTexture;
  view: GPUTextureView;
  createView(desc?: GPUTextureViewDescriptor): GPUTextureView;
  format: GPUTextureFormat;
  isBC: boolean;
  size: number;
  layerCount: number;
  auxLayer: number | null;
  mipCount: number;
  totalBakeMs: number;
  residentBytes: number;
  residentMiB: number;
  layers: S6kAtlasLayerReport[];
  encodeLayer(layer: number, source: S6kPassthroughSource, opts?: S6kEncodeLayerOptions): Promise<{ bakeMs: number; layer: number; size: number; width: number; height: number; mipCount: number; format: GPUTextureFormat }>;
  encodeLayerPair(layerA: number, sourceA: S6kPassthroughSource, layerB: number, sourceB: S6kPassthroughSource, opts?: S6kEncodeLayerPairOptions): Promise<{ bakeMs: number; layers: [number, number]; size: number; mipCount: number; format: GPUTextureFormat }>;
  packAuxChannel(preset: S6kPresetInput, channelIdx: S6kAuxChannel, dstLayer?: number, opts?: S6kPackAuxOptions): Promise<S6kPackAuxResult>;
  copyLayer(srcLayer: number, dstLayer: number, opts?: { mipCount?: number | null; wait?: boolean }): Promise<void>;
  ledgerSnapshot: S6kLedgerSnapshot | null;
  dispose(): void;
  destroy(): void;
}

export interface S6kLiveUniformParams {
  wetness?: number;
  patina?: number;
  edgeWear?: number;
  wear?: number;
  roughBias?: number;
  coatKc?: readonly [number, number, number] | null;
  coatSc?: readonly [number, number, number] | null;
  coatDepth?: number;
  meanRough?: number | null;
  meanAlbLin?: readonly [number, number, number] | null;
  nonTileBlend?: number;
  preset?: S6kDecodedPreset | Float32Array | null;
}

export declare class Synth6kBaker {
  device: GPUDevice;
  ledger: GpuResourceLedger | null;
  supportsBC: boolean;
  pipelineCompileMs: number;
  static normalizeAuxChannelMode(channelIdx: S6kAuxChannel): 0 | 1 | 2 | 3 | 4;
  constructor(device: GPUDevice, opts?: { ledger?: GpuResourceLedger | null });
  ensureReady(opts?: S6kEnsureReadyOptions): Promise<void>;
  bakeMaterial(presetInput: S6kPresetInput, opts?: S6kBakeMaterialOptions): Promise<S6kBakedMaterial>;
  bakeGltfPbr(presetInput: S6kPresetInput, opts?: S6kBakeGelatinMaterialOptions): Promise<S6kGelatinMaterial>;
  packAuxChannel(presetInput: S6kPresetInput, dstAuxTex: GPUTexture, channelIdx?: S6kAuxChannel, opts?: S6kPackAuxOptions): Promise<S6kPackAuxResult>;
  encodeRGBA8Layer(source: S6kPassthroughSource, dstTex: GPUTexture, dstLayer?: number, opts?: S6kEncodeLayerOptions): Promise<{ bakeMs: number; layer: number; size: number; width: number; height: number; mipCount: number; format: GPUTextureFormat }>;
  encodeRGBA8LayerPair(sourceA: S6kPassthroughSource, sourceB: S6kPassthroughSource, dstTex: GPUTexture, layerA: number, layerB: number, opts?: S6kEncodeLayerPairOptions): Promise<{ bakeMs: number; layers: [number, number]; size: number; mipCount: number; format: GPUTextureFormat }>;
  bakeVirtualApronTile(presetInput: S6kPresetInput, qx: number, qy: number, dstBc0: GPUTexture, dstBc1: GPUTexture, slotLayer: number, opts?: { virtualSize?: number; apron?: number; seedOffset?: number; bc5Normals?: boolean }): Promise<{ bakeMs: number; apronW: number; slotLayer: number }>;
  applyLivingPreview(src0Tex: GPUTexture, src1Tex: GPUTexture, size: number, opts?: { wetness?: number; patina?: number; wear?: number; roughBias?: number; coatKc?: readonly [number, number, number]; coatSc?: readonly [number, number, number]; coatDepth?: number }): Promise<{ tex0: GPUTexture; tex1: GPUTexture; readRGBA8(which: 0 | 1): Promise<Uint8Array>; destroy(): void }>;
  readTextureMipRGBA8(texture: GPUTexture, mip: number, w: number, layer?: number, h?: number): Promise<Uint8Array>;
  readTextureMipRaw(texture: GPUTexture, mip: number, w: number, layer?: number, isBC?: boolean): Promise<Uint8Array>;
  verifyWaveletImpulse(size?: number, levels?: number): Promise<{ size: number; levels: number; maxAbsErr: number; energyRatio: number; passed: boolean }>;
  verifyCavityEndpoints(): Promise<{ tested: number; violations: number; passed: boolean }>;
  verifyGradWrap(presetInput: S6kPresetInput, opts?: { size?: number }): Promise<{ nonFinite: number; maxWrapErrU: number; maxWrapErrV: number; maxWrapErrUV: number; maxEdgeErr: number; maxGradErr: number; passed: boolean }>;
  releaseScratch(): void;
  dispose(): void;
}

export declare class S6kVirtualTileCache {
  baker: Synth6kBaker;
  device: GPUDevice;
  ledger: GpuResourceLedger | null;
  maxMaterials: number;
  poolSlots: number;
  coarseSize: number;
  virtualSize: number;
  apronW: number;
  coarseTex0: GPUTexture;
  coarseTex1: GPUTexture;
  poolTex0: GPUTexture;
  poolTex1: GPUTexture;
  pageTableBuf: GPUBuffer;
  feedbackGpuBuf: GPUBuffer;
  constructor(baker: Synth6kBaker, opts?: { maxMaterials?: number; poolSlots?: number; coarseSize?: number; virtualSize?: number; bc5Normals?: boolean });
  registerMaterial(matId: number, presetInput: S6kPresetInput): Promise<{ matId: number; coarseBakeMs: number }>;
  ensureQuadrant(matId: number, qx: number, qy: number): Promise<{ hit: boolean; slot: number; bakeMs: number }>;
  serviceFeedback(opts?: { maxTilesPerFrame?: number }): Promise<Array<{ hit: boolean; slot: number; bakeMs: number }>>;
  stats(): { maxMaterials: number; registeredMaterials: number; poolSlots: number; occupiedSlots: number; coarseMiB: number | null; finePoolMiB: number | null; totalResidentMiB: number | null };
  dispose(): void;
}

export interface CreateGelatinSynth6kOptions {
  ledger?: GpuResourceLedger | null;
  trackVram?: 'auto' | boolean;
  label?: string;
}

export interface GelatinSynth6kInstance {
  device: GPUDevice;
  baker: Synth6kBaker;
  ledger: GpuResourceLedger | null;
  gelatinLedger: { snapshot(topN?: number): S6kLedgerSnapshot; resetPeak?(): void } | null;
  hasGelatinLedger: boolean;
  supportsBC: boolean;
  ensureReady(opts?: S6kEnsureReadyOptions): Promise<Synth6kBaker>;
  bakeMaterial(presetInput: S6kPresetInput, opts?: S6kBakeMaterialOptions): Promise<S6kBakedMaterial>;
  bakeGelatinMaterial(presetInput: S6kPresetInput, opts?: S6kBakeGelatinMaterialOptions): Promise<S6kGelatinMaterial>;
  bakeAtlasArray(slots?: readonly S6kAtlasSlot[], opts?: S6kBakeAtlasArrayOptions): Promise<S6kAtlasArray>;
  encodeLayerToTexture(targetTexture: GPUTexture | { texture: GPUTexture }, layer: number, source: S6kPassthroughSource, opts?: S6kEncodeLayerOptions): Promise<{ bakeMs: number; layer: number; size: number; width: number; height: number; mipCount: number; format: GPUTextureFormat }>;
  encodeLayerToAtlas(srcTex: S6kPassthroughSource, srcLayer: number, dstAtlas: GPUTexture | S6kAtlasArray, dstLayer: number, opts?: S6kEncodeLayerOptions): Promise<{ bakeMs: number; layer: number; size: number; width: number; height: number; mipCount: number; format: GPUTextureFormat }>;
  encodeLayerPairToAtlas(srcA: S6kPassthroughSource, srcLayerA: number, srcB: S6kPassthroughSource, srcLayerB: number, dstAtlas: GPUTexture | S6kAtlasArray, dstLayerA: number, dstLayerB: number, opts?: S6kEncodeLayerPairOptions): Promise<{ bakeMs: number; layers: [number, number]; size: number; mipCount: number; format: GPUTextureFormat }>;
  packAuxChannel(presetInput: S6kPresetInput, dstTexOrAtlas: GPUTexture | S6kAtlasArray, channelIdx?: S6kAuxChannel, opts?: S6kPackAuxOptions): Promise<S6kPackAuxResult>;
  copyAtlasLayer(atlasOrTex: GPUTexture | S6kAtlasArray, srcLayer: number, dstLayer: number, opts?: { mipCount?: number | null; wait?: boolean }): Promise<void>;
  createVirtualCache(opts?: { maxMaterials?: number; poolSlots?: number; coarseSize?: number; virtualSize?: number; bc5Normals?: boolean }): S6kVirtualTileCache;
  packLiveUniform: typeof packLiveUniform;
  releaseScratch(): void;
  vramSnapshot(): S6kLedgerSnapshot | null;
  dispose(): void;
}

export declare function resolveGpuDevice(deviceOrCtx: GelatinGpuContext): GPUDevice;
export declare function getGelatinVramLedger(deviceOrCtx: GelatinGpuContext): { snapshot(topN?: number): S6kLedgerSnapshot; resetPeak?(): void } | null;
export declare function packLiveUniform(params?: S6kLiveUniformParams, out?: Float32Array): Float32Array;
export declare function createGelatinSynth6k(deviceOrCtx: GelatinGpuContext, opts?: CreateGelatinSynth6kOptions): GelatinSynth6kInstance;

export declare function resolveChannelSlots(channelMask?: number): S6kChannelSlots;
export declare function bcnRowStrideVec4(w: number): { blocksX: number; bytesPerRow: number; strideVec4: number };
export declare function mipChainBytesBC(size: number, blockBytes?: number): number;
export declare function mipChainBytesRGBA8(size: number): number;
export declare function createDefaultCorePreset(seed?: number): Float32Array;
export declare function crc32c(bytes: Uint8Array, start?: number, end?: number): number;
export declare function encodeS6k(opts: {
  slug?: string;
  profile?: number;
  flags?: number;
  seed?: number;
  nativeResLog2?: number;
  haloPx?: number;
  physSizeM?: number;
  heightScaleM?: number;
  coreF32: Float32Array;
  extraSections?: { HARM?: Float32Array; ATOM?: Float32Array; MPDE?: Float32Array; OT3P?: Float32Array; NCAP?: S6kNcapEncodeInput; NTCB?: S6kNtcbEncodeInput };
  useAbac?: boolean;
}): Uint8Array;
export declare function decodeS6k(input: Uint8Array | ArrayBuffer): S6kDecodedPreset;
export declare function encodeNcapSection(ncap: S6kNcapEncodeInput): { bytes: Uint8Array; gpuWords: number };
export declare function decodeNcapSection(slice: Uint8Array): S6kNcapSection;
export declare function encodeNtcbSection(ntcb: S6kNtcbEncodeInput): { bytes: Uint8Array; byteBreakdown: { mlpBytes: number; g0Bytes: number; g1Bytes: number; totalBytes: number } };
export declare function decodeNtcbSection(slice: Uint8Array): S6kNtcbSection;
export declare function rans4EncodeRgbaGroup(planes4: ReadonlyArray<Uint8Array>, W: number, H: number, bits: number): Uint8Array;
export declare function rans4DecodeRgbaGroup(slice: Uint8Array, W: number, H: number, bits: number, dstRgba: Uint8Array, dstByteOffset?: number): Uint8Array;
export declare function f16ToF32(h: number): number;
export declare function f32ToF16(val: number): number;
export declare function abac32Encode(rawBytes: Uint8Array): Uint8Array;
export declare function abac32Decode(packed: Uint8Array, rawLen: number): Uint8Array;
