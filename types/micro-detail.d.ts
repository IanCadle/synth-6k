// TypeScript declarations for `synth-6k/micro-detail` (exact parity with `src/s6k-micro-detail.js`)

import type { S6kDecodedPreset, S6kPresetInput } from './codec.js';

export type S6kMicroDetailMode = 0 | 1 | 2 | 3;

export type S6kMicroDetailModeName = 'off' | 'granular' | 'fibrous' | 'glaze';

export type S6kMicroDetailModeInput = S6kMicroDetailMode | S6kMicroDetailModeName;

export type S6kMicroDetailAnisoRatio = 1 | 2 | 4 | 8;

export interface S6kMicroDetailParams {
  mode: S6kMicroDetailMode;
  strength: number;
  normalScale: number;
  roughScale: number;
  /** Always locked to `0` (albedo is never modified by procedural micro-detail). */
  albedoScale: 0;
  anisoRatio: S6kMicroDetailAnisoRatio;
  /** Snapped to `0` (horizontal U fibers) or `Math.PI / 2` (vertical V fibers). */
  anisoAngleRad: number;
  /** Minimum magnification (`>= 4.0`) at which micro-detail begins fading in. */
  fadeStartMag: number;
}

export interface S6kMicroDetailInferOptions {
  mode?: S6kMicroDetailModeInput | 'auto' | null;
  strength?: number;
  normalScale?: number;
  roughScale?: number;
  albedoScale?: number;
  anisoRatio?: number;
  anisoAngleRad?: number;
  fadeStartMag?: number;
}

export interface S6kMicroDetailMetaInput {
  sections?: {
    NTCB?: { outMean?: ArrayLike<number> };
    NCAP?: { outMean?: ArrayLike<number> };
  };
  outMean?: ArrayLike<number>;
  coreF32?: ArrayLike<number>;
  meanRough?: number;
  meanRoughness?: number;
  roughness?: number;
}

export type S6kMicroDetailPresetOrMeta =
  | S6kDecodedPreset
  | S6kPresetInput
  | S6kMicroDetailMetaInput
  | number
  | null
  | undefined;

export interface S6kMicroDetailFootprintResult {
  M: number;
  rhoJ: number;
  rhoAJ: number;
  gate: number;
  validFootprint: boolean;
  vec4: Float32Array;
}

export interface S6kMicroDetailBandWeight {
  band: number;
  weight: number;
}

export interface S6kMicroDetailApplyResult {
  normalTS: [number, number, number];
  roughness: number;
  vec4: Float32Array;
  gradH: [number, number];
  microVal: number;
  finalMask: number;
  combinedRms: number;
  bandWeights: S6kMicroDetailBandWeight[];
}

export interface S6kMicroDetailApplyOptions {
  cTex?: ArrayLike<number>;
  fTex?: ArrayLike<number>;
  bakedSize?: number | ArrayLike<number>;
  isClamp?: number | boolean;
  seed?: number;
  fp: ArrayLike<number> | S6kMicroDetailFootprintResult;
  baseNrmTS?: ArrayLike<number>;
  baseRough?: number;
  surfaceMask?: number;
  edgeMask?: number;
  /**
   * Tangent-space normal Y orientation sign:
   * - `+1` (default): standard Synth-6K / WebGPU Studio convention where bitangent aligns with `+dP/dv`.
   * - `-1`: ONLY when the caller has ALREADY flipped the base normal's Y channel (e.g. DirectX-to-OpenGL Y flip)
   *   before calling `s6k_micro_detail_apply` / `evalMicroDetailApplyCpu`.
   */
  normalYSign?: number;
  params?: Partial<S6kMicroDetailParams> | Float32Array | null;
  params0?: ArrayLike<number> | null;
  params1?: ArrayLike<number> | null;
}

export interface S6kMicroDetailEdgeSamples {
  c0: ArrayLike<number>;
  cE: ArrayLike<number>;
  cW: ArrayLike<number>;
  cS: ArrayLike<number>;
  cN: ArrayLike<number>;
}

export interface S6kMicroDetailEvalOptions {
  cTex?: ArrayLike<number>;
  fTex?: ArrayLike<number>;
  dTexDx: ArrayLike<number>;
  dTexDy: ArrayLike<number>;
  bakedSize?: number | ArrayLike<number>;
  isClamp?: number | boolean;
  seed?: number;
  baseNrmTS?: ArrayLike<number>;
  baseRough?: number;
  surfaceMask?: number;
  edgeMask?: number | null;
  edgeSamples?: S6kMicroDetailEdgeSamples | null;
  /**
   * Tangent-space normal Y orientation sign:
   * - `+1` (default): `+dP/dv` Studio/Synth-6K convention.
   * - `-1`: ONLY when the caller already flipped base normal Y before calling the helper.
   */
  normalYSign?: number;
  params?: Partial<S6kMicroDetailParams> | Float32Array | null;
  params0?: ArrayLike<number> | null;
  params1?: ArrayLike<number> | null;
}

export interface S6kMicroDetailEvalResult extends S6kMicroDetailApplyResult {
  fp: S6kMicroDetailFootprintResult;
  edgeMask: number;
}

export declare const S6K_MICRO_DETAIL_MODE: Readonly<{
  OFF: 0;
  GRANULAR: 1;
  FIBROUS: 2;
  GLAZE: 3;
}>;

export declare const S6K_MICRO_DETAIL_DEFAULTS: Readonly<{
  OFF: Readonly<S6kMicroDetailParams>;
  GRANULAR: Readonly<S6kMicroDetailParams>;
  FIBROUS: Readonly<S6kMicroDetailParams>;
  GLAZE: Readonly<S6kMicroDetailParams>;
}>;

export declare function inferMicroDetailParams(
  decodedOrMeta?: S6kMicroDetailPresetOrMeta,
  opts?: S6kMicroDetailInferOptions | null,
): S6kMicroDetailParams;

export declare function packMicroDetailUniform(
  params?: Partial<S6kMicroDetailParams> | S6kMicroDetailModeInput | null,
  out?: Float32Array | ArrayBuffer | ArrayBufferView | null,
  byteOffset?: number,
): Float32Array;

export declare function getMicroDetailWgsl(): string;

export declare function evalMicroDetailFootprintCpu(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  params0OrUniform: ArrayLike<number> | Partial<S6kMicroDetailParams> | null,
  params1?: ArrayLike<number> | null,
): S6kMicroDetailFootprintResult;

export declare function evalMicroDetailEdgeMaskCpu(
  c0: ArrayLike<number>,
  cE: ArrayLike<number>,
  cW: ArrayLike<number>,
  cS: ArrayLike<number>,
  cN: ArrayLike<number>,
): number;

export declare function evalMicroDetailApplyCpu(opts: S6kMicroDetailApplyOptions): S6kMicroDetailApplyResult;
export declare function evalMicroDetailApplyCpu(
  cTex: ArrayLike<number>,
  fTex: ArrayLike<number>,
  bakedSize: number | ArrayLike<number>,
  isClamp: number | boolean,
  seed: number,
  fp: ArrayLike<number> | S6kMicroDetailFootprintResult,
  baseNrmTS: ArrayLike<number>,
  baseRough: number,
  surfaceMask: number,
  edgeMask: number,
  normalYSign: number,
  params0: ArrayLike<number> | Partial<S6kMicroDetailParams> | null,
  params1?: ArrayLike<number> | null,
): S6kMicroDetailApplyResult;

export declare function evalMicroDetailCpu(opts: S6kMicroDetailEvalOptions): S6kMicroDetailEvalResult;
