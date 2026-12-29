/// <reference types="@webgpu/types" />
// TypeScript declarations for `synth-6k/virtual-cache`

import type { S6kCompressionMode, Synth6kBaker } from './baker.js';
import type { S6kPresetInput } from './codec.js';
import type { GpuResourceLedger } from './ledger.js';

export type S6kVirtualCacheOutputProfile = 'pbr-2tex' | 'detail-hybrid';

export interface S6kVirtualTileCacheOptions {
  maxMaterials?: number;
  poolSlots?: number;
  coarseSize?: number;
  virtualSize?: number;
  tileSize?: number;
  outputProfile?: S6kVirtualCacheOutputProfile;
  compression?: S6kCompressionMode;
  normalRange?: number;
  linearAlbedoMips?: boolean;
  bc5Normals?: boolean;
}

export interface S6kVirtualTileCacheRegisterOptions {
  normalRange?: number;
  linearAlbedoMips?: boolean;
}

export interface S6kVirtualTileCacheStats {
  maxMaterials: number;
  registeredMaterials: number;
  poolSlots: number;
  occupiedSlots: number;
  outputProfile: S6kVirtualCacheOutputProfile;
  compression: 'bc' | 'astc' | 'uncompressed';
  format0: GPUTextureFormat;
  format1: GPUTextureFormat;
  formatNormal: GPUTextureFormat;
  formatScalar: GPUTextureFormat | null;
  normalRange: number;
  linearAlbedoMips: boolean;
  coarseSize: number;
  tileSize: number;
  apronW: number;
  coarseBytes: number;
  finePoolBytes: number;
  totalResidentBytes: number;
  coarseMiB: number;
  finePoolMiB: number;
  totalResidentMiB: number;
}

export declare class S6kVirtualTileCache {
  baker: Synth6kBaker;
  device: GPUDevice;
  ledger: GpuResourceLedger | null;
  maxMaterials: number;
  poolSlots: number;
  coarseSize: number;
  virtualSize: number;
  tileSize: number;
  apronW: number;
  outputProfile: S6kVirtualCacheOutputProfile;
  compression: 'bc' | 'astc' | 'uncompressed';
  isBC: boolean;
  isASTC: boolean;
  isCompressed: boolean;
  format0: GPUTextureFormat;
  format1: GPUTextureFormat;
  formatNormal: GPUTextureFormat;
  formatScalar: GPUTextureFormat | null;
  normalRange: number;
  linearAlbedoMips: boolean;
  bc5Normals: boolean;
  coarseTex0: GPUTexture;
  coarseTex1: GPUTexture;
  poolTex0: GPUTexture;
  poolTex1: GPUTexture;
  coarseNormalTex: GPUTexture;
  coarseScalarTex: GPUTexture | null;
  poolNormalTex: GPUTexture;
  poolScalarTex: GPUTexture | null;
  pageTableBuf: GPUBuffer;
  feedbackGpuBuf: GPUBuffer;
  constructor(baker: Synth6kBaker, opts?: S6kVirtualTileCacheOptions);
  registerMaterial(matId: number, presetInput: S6kPresetInput, matOpts?: S6kVirtualTileCacheRegisterOptions): Promise<{ matId: number; coarseBakeMs: number; stale?: boolean }>;
  ensureQuadrant(matId: number, qx: number, qy: number): Promise<{ hit: boolean; slot: number; stale?: boolean; deferred?: boolean; bakeMs: number }>;
  serviceFeedback(opts?: { maxTilesPerFrame?: number }): Promise<Array<{ hit: boolean; slot: number; stale?: boolean; deferred?: boolean; bakeMs: number }>>;
  stats(): S6kVirtualTileCacheStats;
  dispose(): void;
}
