#!/usr/bin/env node
// Synth-6K v7.0 Step 1.5 Stage-A Logical Bake Trace Exporter (tools/export-js-bake-traces.mjs)
// 100% project-agnostic, zero-invasion GPU command/uniform/copy/clear interceptor for Synth6kBaker.
// Emits canonical Stage-A logical plan JSON traces (dispatch order, kernel ID, sampler mode
// NONE|WRAP|CLAMP, backend-agnostic logical uniform fields excluding physical row-stride fields,
// buffer clears (offset, size), and exact copy subresources/rects (dstMip, dstLayer, dstX, dstY,
// logicalW, logicalH)) so the native C11 shared planner (s6k_build_logical_plan) can assert 1:1
// logical parity against the shipped WebGPU baker across all tiers, profiles, and runtime ops.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createDawnDevice } from '../src/dawn-device.js';
import { createGelatinSynth6k } from '../src/gelatin-synth6k.js';
import { S6K_CHANNEL_MASK, resolveChannelSlots } from '../src/s6k-schema.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT_DIR = path.join(ROOT, 'native', 'build', 'traces');
const TRACE_SCHEMA_VERSION = '1.0.0';

function toPosixRel(absPath) {
  const rel = path.relative(ROOT, absPath).split(path.sep).join('/');
  return rel.startsWith('..') ? path.basename(absPath) : rel;
}

function loadPresetBytes(relPath) {
  return new Uint8Array(readFileSync(path.join(ROOT, relPath)));
}

function normalizeExtent3D(size) {
  if (Array.isArray(size)) {
    return [size[0] ?? 1, size[1] ?? 1, size[2] ?? 1];
  }
  return [
    size?.width ?? 1,
    size?.height ?? 1,
    size?.depthOrArrayLayers ?? 1,
  ];
}

function normalizeOrigin3D(origin) {
  if (!origin) return [0, 0, 0];
  if (Array.isArray(origin)) {
    return [origin[0] ?? 0, origin[1] ?? 0, origin[2] ?? 0];
  }
  return [origin.x ?? 0, origin.y ?? 0, origin.z ?? 0];
}

function f32Round(v) {
  if (!Number.isFinite(v)) return v;
  // Preserve exact float32 bit semantics while keeping JSON compact & deterministic
  return Object.is(v, -0) ? 0 : Math.fround(v);
}

function classifyResourceRole(label = '') {
  const l = String(label || '');
  if (l === 's6k-uring') return 'uniform_ring';
  if (l === 's6k-alpha-hist') return 'alpha_hist';
  if (l === 's6k-alpha-scale') return 'alpha_scale';
  if (l === 's6k-bc-stage0') return 'stage0';
  if (l === 's6k-bc-stage1') return 'stage1';
  if (l === 's6k-ntc-mlp') return 'ntc_mlp';
  if (l === 's6k-ntc-pbr-header') return 'ntc_pbr_header';
  if (l === 's6k-nca-weights') return 'nca_weights';
  if (l === 's6k-nca-dummy') return 'nca_dummy';
  if (l.startsWith('s6k-ntc-g0-')) return 'ntc_g0';
  if (l.startsWith('s6k-ntc-g1-')) return 'ntc_g1';
  if (l.startsWith('s6k-ntc-base-')) return 'ntc_state_base';
  if (l.startsWith('s6k-ntc-out-')) return 'ntc_state_out';
  if (l.startsWith('s6k-nca-sA-')) return 'nca_state_a';
  if (l.startsWith('s6k-nca-sB-')) return 'nca_state_b';
  if (l.startsWith('s6k-work0-')) return 'work0';
  if (l.startsWith('s6k-work1-')) return 'work1';
  if (l.startsWith('s6k-coarse0-')) return 'coarse0';
  if (l.startsWith('s6k-coarse1-')) return 'coarse1';
  if (l.startsWith('s6k-auxA-')) return 'aux_box';
  if (l.startsWith('s6k-auxB-')) return 'aux_scaled';
  if (l.startsWith('s6k-gltf-cext-sc-')) return 'coarse_ext_scaled';
  if (l.startsWith('s6k-gltf-cext-')) return 'coarse_ext_box';
  if (l.startsWith('s6k-gltf-cem-')) return 'coarse_emissive';
  if (l.startsWith('s6k-emissive-')) return 'emissive_work';
  if (l.startsWith('s6k-gltf0-')) return 'gltf_work0';
  if (l.startsWith('s6k-gltf1-')) return 'gltf_work1';
  if (l.startsWith('s6k-gltf2-')) return 'gltf_work2';
  if (l.startsWith('s6k-spot0-')) return 'spot_scratch0';
  if (l.startsWith('s6k-spot1-')) return 'spot_scratch1';
  if (l.startsWith('s6k-spot-m')) return l.includes('-0-') ? 'spot_mip_scratch0' : 'spot_mip_scratch1';
  if (l.startsWith('s6k-spot-segs-')) return 'spot_segments';
  if (l.startsWith('s6k-live0')) return 'living_out0';
  if (l.startsWith('s6k-live1')) return 'living_out1';
  if (l.startsWith('s6k-ar0-')) return 'antirepeat_out0';
  if (l.startsWith('s6k-ar1-')) return 'antirepeat_out1';
  if (l.startsWith('s6k-flow-upload-') || l === 's6k-neutral-flow-1x1') return 'flow_field';
  if (l.startsWith('s6k-gltf-')) {
    const idx = l.lastIndexOf('-');
    return idx > 0 ? `gltf_out_${l.slice(idx + 1)}` : 'gltf_out';
  }
  if (l.startsWith('s6k-ntc-0-') || l.startsWith('s6k-nca-0-') || l.startsWith('s6k-ntc-rgba0-') || l.startsWith('s6k-nca-rgba0-')) return 'output_tex0';
  if (l.startsWith('s6k-ntc-1-') || l.startsWith('s6k-nca-1-') || l.startsWith('s6k-ntc-rgba1-') || l.startsWith('s6k-nca-rgba1-')) return 'output_tex1';
  return l || 'unnamed';
}

// =============================================================================
// 1. Kernel-Specific Stage-A Logical Uniform Decoder
// Explicitly strips backend-specific physical row-stride words (rowStrideVec4,
// strideU32) so Stage-A traces remain 100% API-agnostic across WebGPU/VK/DX12.
// =============================================================================
export function decodeLogicalUniform(kernel, uRingBytes, uOff) {
  const dv = new DataView(uRingBytes.buffer, uRingBytes.byteOffset + uOff, 256);
  const u = (idx) => dv.getUint32(idx * 4, true);
  const i = (idx) => dv.getInt32(idx * 4, true);
  const f = (idx) => f32Round(dv.getFloat32(idx * 4, true));

  switch (kernel) {
    case 'cs_ntc_decode':
      return {
        logicalUniform: {
          dstW: u(0), dstH: u(1), fullW: u(2), fullH: u(3),
          w0: u(4), h0: u(5), w1: u(6), h1: u(7),
          borderClamp: f(8),
          orgX: i(12), orgY: i(13),
        },
        physical: null,
      };
    case 'cs_ntc_init_fine':
      return {
        logicalUniform: {
          dstW: u(0), dstH: u(1), lv: u(2), seed: u(3),
          hasCoarseRes: u(4), borderClampFlag: u(5), fullW: u(6), fullH: u(7),
          noiseMult: f(8), srcOffX: f(9), srcOffY: f(10), srcSpanPx: f(11),
          orgX: i(12), orgY: i(13),
        },
        physical: null,
      };
    case 'cs_ntc_fuse_residual':
      return {
        logicalUniform: {
          dstW: u(0), dstH: u(1), radius: u(2), flags: u(3),
          fullW: u(4), fullH: u(5),
          detailStrength: f(8), maxResidual: f(9),
        },
        physical: null,
      };
    case 'cs_nca_upsample':
      return {
        logicalUniform: {
          gridW: u(0), hiddenH: u(1), wLv: u(2), numSteps: u(4),
          seed: u(5), hasPrev: u(6), numLevels: u(7),
          srcOffX: f(9), srcOffY: f(10), noiseMult: f(11),
          originX: i(12), originY: i(13), fullW: i(14), srcSpanPx: i(15),
        },
        physical: null,
      };
    case 'cs_nca_step':
      return {
        logicalUniform: {
          gridW: u(0), hiddenH: u(1), wLv: u(2), stepIdx: u(3),
          numSteps: u(4), seed: u(5), hasPrev: u(6), numLevels: u(7),
          stepFrac: f(8), fullW: i(14),
        },
        physical: null,
      };
    case 'cs_nca_pack_pbr':
      return {
        logicalUniform: {
          outW: u(0), hiddenH: u(1), numLevels: u(7),
          normalRangeParam: f(8),
          srcOffX: i(12), srcOffY: i(13), dstOffX: i(14), dstOffY: i(15),
        },
        physical: null,
      };
    case 'cs_nca_pack_aux':
      return {
        logicalUniform: {
          outW: u(0), hiddenH: u(1), channelMode: u(4), auxFlags: u(5), numLevels: u(7),
          srcOffX: i(12), srcOffY: i(13), dstOffX: i(14), dstOffY: i(15),
        },
        physical: null,
      };
    case 'cs_nca_pack_ext':
      return {
        logicalUniform: {
          outW: u(0), hiddenH: u(1), writeMask: u(4), numLevels: u(7),
          srcOffX: i(12), srcOffY: i(13), dstOffX: i(14), dstOffY: i(15),
        },
        physical: null,
      };
    case 'cs_pack_gltf_pbr':
      return {
        logicalUniform: {
          dstW: u(0), dstH: u(1),
          auxOrPackedSlots: u(4), packMode: u(5), auxCh: u(6), v5Flags: u(7),
          fallbackMetallic: f(8), fallbackThickness: f(9), normalRangeParam: f(10),
          srcOffX: i(12), srcOffY: i(13), dstOffX: i(14), dstOffY: i(15),
        },
        physical: null,
      };
    case 'cs_mip_joint':
      return {
        logicalUniform: {
          dstW: u(0), dstH: u(1), srcW: u(2), srcH: u(3),
          normalRangeParam: f(4), linearAlbedoMips: f(5),
        },
        physical: null,
      };
    case 'cs_mip_joint_ext':
      return {
        logicalUniform: {
          dstW: u(0), dstH: u(1), srcW: u(2), srcH: u(3),
          alphaSlot: f(4), alphaCutoff: f(5), normalRangeParam: f(6), linearAlbedoMips: f(7),
        },
        physical: null,
      };
    case 'cs_alpha_hist':
      return {
        logicalUniform: {
          w: u(0), h: u(1), alphaSlot: u(2), isMip0Ref: u(3),
          alphaCutoff: f(4),
        },
        physical: null,
      };
    case 'cs_alpha_solve':
      return {
        logicalUniform: {
          texelCount: u(0),
          alphaCutoff: f(4), scaleMin: f(5), scaleMax: f(6), fallbackC0: f(7),
        },
        physical: null,
      };
    case 'cs_alpha_apply':
      return {
        logicalUniform: {
          w: u(0), h: u(1), alphaSlot: u(2),
          alphaCutoff: f(4),
        },
        physical: null,
      };
    case 'cs_encode_bcn_pair':
    case 'cs_encode_bcn_ext':
    case 'cs_encode_astc_pair':
      // u(2) = rowStrideVec4 is backend physical layout (256B-aligned on WebGPU/DX12, tight on Vulkan) -> EXCLUDED from logicalUniform!
      return {
        logicalUniform: {
          srcW: u(0), srcH: u(1), flags: u(3),
        },
        physical: { rowStrideVec4: u(2) },
      };
    case 'cs_detail_pack_normal_buf':
      // u(2) = strideU32 is backend physical layout -> EXCLUDED from logicalUniform!
      return {
        logicalUniform: {
          srcW: u(0), srcH: u(1), mode: u(3),
        },
        physical: { strideU32: u(2) },
      };
    case 'cs_detail_pack_normal16_state':
      // u(2) = strideU32 is backend physical layout -> EXCLUDED from logicalUniform!
      return {
        logicalUniform: {
          outW: u(0), outH: u(1), mode: u(3),
          normalRangeParam: f(4), srcOffX: f(5), srcOffY: f(6),
        },
        physical: { strideU32: u(2) },
      };
    case 'cs_detail_pack_scalar_buf':
      // u(2) = strideU32 is backend physical layout -> EXCLUDED from logicalUniform!
      return {
        logicalUniform: {
          srcW: u(0), srcH: u(1), mode: u(3),
        },
        physical: { strideU32: u(2) },
      };
    case 'cs_rescale_normal_range':
      return {
        logicalUniform: {
          dstW: u(0), dstH: u(1), normalRange: f(4),
        },
        physical: null,
      };
    case 'cs_pt_mip':
      return {
        logicalUniform: {
          dstW: u(0), dstH: u(1), srcW: u(2), srcH: u(3), isSrgb: u(4),
        },
        physical: null,
      };
    case 'cs_pt_resample':
      return {
        logicalUniform: {
          dstW: u(0), dstH: u(1), srcW: u(2), srcH: u(3), flags: u(4),
        },
        physical: null,
      };
    case 'cs_apply_living_preview':
      return {
        logicalUniform: {
          wetness: f(0), patina: f(1), wear: f(2), roughBias: f(3),
          coatKc: [f(4), f(5), f(6)], coatDepth: f(7),
          coatSc: [f(8), f(9), f(10)],
        },
        physical: null,
      };
    case 'cs_antirepeat_blend':
    case 'cs_antirepeat_flow':
      return {
        logicalUniform: {
          outW: f(0), outH: f(1), srcW: f(2), srcH: f(3),
          scale: f(4), seed: u(5), tileOffset: [f(6), f(7)],
          meanAlb: [f(8), f(9), f(10)], contrastPreserve: f(11),
          meanRough: f(12), rotCode: f(13), wrapPeriod: f(14), heightSharpen: f(15),
          uvRepeat: f(16), normalRangeParam: f(17), flowStrength: f(18), useLinearAlb: f(19),
          ...(kernel === 'cs_antirepeat_flow' ? { flowW: f(20), flowH: f(21) } : null),
        },
        physical: null,
      };
    case 'cs_spot_edit':
      return {
        logicalUniform: {
          ax: f(0), ay: f(1), bx: f(2), by: f(3),
          radius: f(4), heightDelta: f(5), wetness: f(6), patina: f(7),
          wear: f(8), rimStrength: f(9), normalStrength: f(10), isCapsule: f(11),
          rect: [f(12), f(13), f(14), f(15)],
          texW: f(16), texH: f(17), wrap: f(18), normalRangeParam: f(19),
          coatKc: [f(20), f(21), f(22)], coatDepth: f(23),
          coatSc: [f(24), f(25), f(26)], roughBias: f(27),
          linearAlbedoMips: f(28),
        },
        physical: null,
      };
    case 'cs_spot_edit_multi':
      return {
        logicalUniform: {
          segCount: f(0),
          radius: f(4), heightDelta: f(5), wetness: f(6), patina: f(7),
          wear: f(8), rimStrength: f(9), normalStrength: f(10), isMulti: f(11),
          rect: [f(12), f(13), f(14), f(15)],
          texW: f(16), texH: f(17), wrap: f(18), normalRangeParam: f(19),
          coatKc: [f(20), f(21), f(22)], coatDepth: f(23),
          coatSc: [f(24), f(25), f(26)], roughBias: f(27),
          linearAlbedoMips: f(28),
        },
        physical: null,
      };
    case 'cs_spot_mip_subrect':
      return {
        logicalUniform: {
          dstW: u(0), dstH: u(1), srcOffX: u(2), srcOffY: u(3),
          srcMipW: u(4), srcMipH: u(5), flags: u(6), normalRangeBits: u(7),
        },
        physical: null,
      };
    default: {
      const rawU32 = [];
      for (let k = 0; k < 16; k++) rawU32.push(u(k));
      return { logicalUniform: { rawU32 }, physical: null };
    }
  }
}

// =============================================================================
// 2. Non-Invasive WebGPU Device Command/Uniform/Copy/Clear Interceptor
// Never Proxy-wraps native GPU resource handles (Dawn N-API safe!).
// =============================================================================
export function installBakerTraceInterceptor(rawDevice) {
  const samplerMeta = new WeakMap();
  const bufMeta = new WeakMap();
  const texMeta = new WeakMap();
  const viewMeta = new WeakMap();
  const modMeta = new WeakMap();
  const pipeMeta = new WeakMap();
  const bgMeta = new WeakMap();
  const cmdBufOps = new WeakMap();

  let uRingBuf = null;
  let uRingShadow = new Uint8Array(2 * 1024 * 1024);
  let recording = false;
  let ops = [];

  const registerTexture = (tex, desc) => {
    const [width, height, depthOrArrayLayers] = normalizeExtent3D(desc?.size);
    const meta = {
      label: desc?.label || '',
      role: classifyResourceRole(desc?.label),
      width,
      height,
      depthOrArrayLayers,
      mipLevelCount: desc?.mipLevelCount ?? 1,
      format: desc?.format || 'rgba8unorm',
      usage: desc?.usage ?? 0,
    };
    texMeta.set(tex, meta);
    const origCreateView = tex.createView?.bind(tex);
    if (origCreateView) {
      try {
        tex.createView = (viewDesc = {}) => {
          const view = origCreateView(viewDesc);
          viewMeta.set(view, {
            tex,
            baseMipLevel: viewDesc?.baseMipLevel ?? 0,
            mipLevelCount: viewDesc?.mipLevelCount ?? (meta.mipLevelCount - (viewDesc?.baseMipLevel ?? 0)),
            baseArrayLayer: viewDesc?.baseArrayLayer ?? 0,
            arrayLayerCount: viewDesc?.arrayLayerCount ?? 1,
            dimension: viewDesc?.dimension ?? '2d',
          });
          return view;
        };
      } catch {
        // Fallback if a mock/frozen texture disallows property override
      }
    }
    return tex;
  };

  const tracedQueue = {
    writeBuffer(buf, bufOffset, data, dataOffset = 0, size = undefined) {
      if (size !== undefined) {
        rawDevice.queue.writeBuffer(buf, bufOffset, data, dataOffset, size);
      } else if (dataOffset !== 0) {
        rawDevice.queue.writeBuffer(buf, bufOffset, data, dataOffset);
      } else {
        rawDevice.queue.writeBuffer(buf, bufOffset, data);
      }
      if (buf === uRingBuf || bufMeta.get(buf)?.label === 's6k-uring') {
        const isView = ArrayBuffer.isView(data);
        const bpe = isView ? (data.BYTES_PER_ELEMENT || 1) : 1;
        const srcByteOff = (isView ? data.byteOffset : 0) + dataOffset * bpe;
        const srcTotalBytes = isView ? data.byteLength : data.byteLength;
        const copyBytes = size !== undefined ? size * bpe : (srcTotalBytes - dataOffset * bpe);
        const ab = isView ? data.buffer : data;
        if (bufOffset + copyBytes > uRingShadow.byteLength) {
          const next = new Uint8Array(Math.max(uRingShadow.byteLength * 2, bufOffset + copyBytes));
          next.set(uRingShadow);
          uRingShadow = next;
        }
        uRingShadow.set(new Uint8Array(ab, srcByteOff, copyBytes), bufOffset);
      }
    },
    writeTexture(...args) {
      return rawDevice.queue.writeTexture(...args);
    },
    copyExternalImageToTexture(...args) {
      return rawDevice.queue.copyExternalImageToTexture(...args);
    },
    onSubmittedWorkDone(...args) {
      return rawDevice.queue.onSubmittedWorkDone(...args);
    },
    submit(cmdBufs) {
      if (recording) {
        for (const cb of cmdBufs) {
          const pending = cmdBufOps.get(cb);
          if (!pending) continue;
          for (const item of pending) {
            if (item.kind === 'DISPATCH') {
              const pInfo = pipeMeta.get(item.pipeline) || { entryPoint: 'unknown', moduleLabel: '' };
              const entries = bgMeta.get(item.bindGroup) || [];
              let samplerMode = 'NONE';
              const bindings = [];
              for (const e of entries) {
                if (e.kind === 'sampler') {
                  samplerMode = e.samplerMode;
                  bindings.push({ binding: e.binding, kind: 'sampler', samplerMode: e.samplerMode });
                } else if (e.kind === 'textureView') {
                  bindings.push({
                    binding: e.binding,
                    kind: 'textureView',
                    role: e.texRole,
                    format: e.format,
                    mip: e.mip,
                    layer: e.layer,
                    dimension: e.dimension,
                  });
                } else if (e.kind === 'buffer') {
                  bindings.push({
                    binding: e.binding,
                    kind: 'buffer',
                    role: e.role,
                  });
                }
              }
              const uOff = item.dynamicOffsets?.[0] ?? 0;
              const { logicalUniform, physical } = decodeLogicalUniform(pInfo.entryPoint, uRingShadow, uOff);
              ops.push({
                op: 'DISPATCH',
                kernel: pInfo.entryPoint,
                workgroups: item.workgroups,
                samplerMode,
                logicalUniform,
                ...(physical ? { physical } : null),
                bindings,
              });
            } else {
              ops.push(item.record);
            }
          }
        }
      }
      return rawDevice.queue.submit(cmdBufs);
    },
  };

  const tracedDevice = {
    get features() { return rawDevice.features; },
    get limits() { return rawDevice.limits; },
    get lost() { return rawDevice.lost; },
    get label() { return rawDevice.label; },
    queue: tracedQueue,
    addEventListener: (...a) => rawDevice.addEventListener?.(...a),
    removeEventListener: (...a) => rawDevice.removeEventListener?.(...a),
    pushErrorScope: (...a) => rawDevice.pushErrorScope(...a),
    popErrorScope: (...a) => rawDevice.popErrorScope(...a),
    destroy: () => rawDevice.destroy(),
    createBindGroupLayout: (desc) => rawDevice.createBindGroupLayout(desc),
    createPipelineLayout: (desc) => rawDevice.createPipelineLayout(desc),
    createQuerySet: (desc) => rawDevice.createQuerySet(desc),
    createShaderModule(desc) {
      const mod = rawDevice.createShaderModule(desc);
      modMeta.set(mod, { label: desc?.label || '' });
      return mod;
    },
    createSampler(desc = {}) {
      const smp = rawDevice.createSampler(desc);
      const uMode = desc?.addressModeU || 'clamp-to-edge';
      const vMode = desc?.addressModeV || 'clamp-to-edge';
      samplerMeta.set(smp, {
        label: desc?.label || '',
        addressModeU: uMode,
        addressModeV: vMode,
        mode: (uMode === 'repeat' || vMode === 'repeat') ? 'WRAP' : 'CLAMP',
      });
      return smp;
    },
    createBuffer(desc) {
      const label = desc?.label || '';
      // Add COPY_SRC strictly inside the trace interceptor for s6k-alpha-hist so we can read back bins[256..257] without modifying src/s6k-baker.js!
      const effectiveDesc = (label === 's6k-alpha-hist' && typeof GPUBufferUsage !== 'undefined')
        ? { ...desc, usage: (desc?.usage ?? 0) | GPUBufferUsage.COPY_SRC }
        : desc;
      const buf = rawDevice.createBuffer(effectiveDesc);
      bufMeta.set(buf, { label, role: classifyResourceRole(label), size: desc?.size ?? 0, usage: effectiveDesc?.usage ?? 0 });
      if (label === 's6k-uring') {
        uRingBuf = buf;
        if (uRingShadow.byteLength < (desc?.size ?? 0)) {
          uRingShadow = new Uint8Array(desc.size);
        }
      }
      return buf;
    },
    createTexture(desc) {
      const tex = rawDevice.createTexture(desc);
      return registerTexture(tex, desc);
    },
    createComputePipeline(desc) {
      const pipe = rawDevice.createComputePipeline(desc);
      pipeMeta.set(pipe, {
        entryPoint: desc?.compute?.entryPoint || 'unknown',
        moduleLabel: modMeta.get(desc?.compute?.module)?.label || '',
      });
      return pipe;
    },
    async createComputePipelineAsync(desc) {
      const pipe = await rawDevice.createComputePipelineAsync(desc);
      pipeMeta.set(pipe, {
        entryPoint: desc?.compute?.entryPoint || 'unknown',
        moduleLabel: modMeta.get(desc?.compute?.module)?.label || '',
      });
      return pipe;
    },
    createBindGroup(desc) {
      const bg = rawDevice.createBindGroup(desc);
      const mapped = (desc?.entries || []).map((entry) => {
        const res = entry.resource;
        if (samplerMeta.has(res)) {
          const sm = samplerMeta.get(res);
          return { binding: entry.binding, kind: 'sampler', samplerMode: sm.mode, label: sm.label };
        }
        if (viewMeta.has(res)) {
          const vm = viewMeta.get(res);
          const tm = texMeta.get(vm.tex);
          return {
            binding: entry.binding,
            kind: 'textureView',
            texLabel: tm?.label || '',
            texRole: tm?.role || 'texture',
            format: tm?.format || 'rgba8unorm',
            mip: vm.baseMipLevel,
            mipCount: vm.mipLevelCount,
            layer: vm.baseArrayLayer,
            layerCount: vm.arrayLayerCount,
            dimension: vm.dimension,
          };
        }
        if (res && typeof res === 'object' && 'buffer' in res) {
          const bm = bufMeta.get(res.buffer);
          return {
            binding: entry.binding,
            kind: 'buffer',
            label: bm?.label || '',
            role: bm?.role || 'buffer',
          };
        }
        return { binding: entry.binding, kind: 'other' };
      });
      bgMeta.set(bg, mapped);
      return bg;
    },
    createCommandEncoder(desc) {
      const rawEnc = rawDevice.createCommandEncoder(desc);
      const pending = [];
      return {
        beginComputePass(passDesc) {
          const rawPass = rawEnc.beginComputePass(passDesc);
          let curPipeline = null;
          let curBg = null;
          let curDynOffsets = [];
          return {
            setPipeline(p) {
              curPipeline = p;
              rawPass.setPipeline(p);
            },
            setBindGroup(idx, bg, dynOffsets) {
              if (idx === 0) {
                curBg = bg;
                curDynOffsets = dynOffsets ? Array.from(dynOffsets) : [];
              }
              if (dynOffsets !== undefined) rawPass.setBindGroup(idx, bg, dynOffsets);
              else rawPass.setBindGroup(idx, bg);
            },
            dispatchWorkgroups(x, y = 1, z = 1) {
              if (recording) {
                pending.push({
                  kind: 'DISPATCH',
                  pipeline: curPipeline,
                  bindGroup: curBg,
                  dynamicOffsets: curDynOffsets.slice(),
                  workgroups: [x, y, z],
                });
              }
              rawPass.dispatchWorkgroups(x, y, z);
            },
            dispatchWorkgroupsIndirect(...a) { return rawPass.dispatchWorkgroupsIndirect(...a); },
            end() { rawPass.end(); },
          };
        },
        clearBuffer(buf, offset = 0, size = undefined) {
          const bm = bufMeta.get(buf);
          const resolvedSize = size ?? Math.max(0, (bm?.size ?? 0) - offset);
          if (recording) {
            pending.push({
              kind: 'OP',
              record: {
                op: 'CLEAR_BUFFER',
                target: bm?.label || 'buffer',
                role: bm?.role || 'buffer',
                offset,
                size: resolvedSize,
              },
            });
          }
          if (size !== undefined) rawEnc.clearBuffer(buf, offset, size);
          else rawEnc.clearBuffer(buf, offset);
        },
        copyBufferToTexture(src, dst, copySize) {
          if (recording) {
            const bm = bufMeta.get(src.buffer);
            const tm = texMeta.get(dst.texture);
            const dstMip = dst.mipLevel ?? 0;
            const [dstX, dstY, dstLayer] = normalizeOrigin3D(dst.origin);
            const [physW, physH] = normalizeExtent3D(copySize);
            const mipW = Math.max(1, (tm?.width ?? physW) >> dstMip);
            const mipH = Math.max(1, (tm?.height ?? physH) >> dstMip);
            const logicalW = Math.min(physW, Math.max(1, mipW - dstX));
            const logicalH = Math.min(physH, Math.max(1, mipH - dstY));
            pending.push({
              kind: 'OP',
              record: {
                op: 'COPY_BUF_TO_TEX',
                src: bm?.label || 'buffer',
                srcRole: bm?.role || 'buffer',
                dst: tm?.label || 'texture',
                dstRole: tm?.role || 'texture',
                dstFormat: tm?.format || 'rgba8unorm',
                dstMip,
                dstLayer,
                dstX,
                dstY,
                logicalW,
                logicalH,
                physical: {
                  byteOffset: src.offset ?? 0,
                  bytesPerRow: src.bytesPerRow ?? 0,
                  rowsPerImage: src.rowsPerImage ?? 0,
                  copyW: physW,
                  copyH: physH,
                },
              },
            });
          }
          rawEnc.copyBufferToTexture(src, dst, copySize);
        },
        copyTextureToTexture(src, dst, copySize) {
          if (recording) {
            const sm = texMeta.get(src.texture);
            const dm = texMeta.get(dst.texture);
            const srcMip = src.mipLevel ?? 0;
            const dstMip = dst.mipLevel ?? 0;
            const [srcX, srcY, srcLayer] = normalizeOrigin3D(src.origin);
            const [dstX, dstY, dstLayer] = normalizeOrigin3D(dst.origin);
            const [logicalW, logicalH] = normalizeExtent3D(copySize);
            pending.push({
              kind: 'OP',
              record: {
                op: 'COPY_TEX_TO_TEX',
                src: sm?.label || 'texture',
                srcRole: sm?.role || 'texture',
                srcMip,
                srcLayer,
                srcX,
                srcY,
                dst: dm?.label || 'texture',
                dstRole: dm?.role || 'texture',
                dstMip,
                dstLayer,
                dstX,
                dstY,
                logicalW,
                logicalH,
              },
            });
          }
          rawEnc.copyTextureToTexture(src, dst, copySize);
        },
        copyBufferToBuffer: (...a) => rawEnc.copyBufferToBuffer(...a),
        copyTextureToBuffer: (...a) => rawEnc.copyTextureToBuffer(...a),
        resolveQuerySet: (...a) => rawEnc.resolveQuerySet(...a),
        writeTimestamp: (...a) => rawEnc.writeTimestamp?.(...a),
        finish(finishDesc) {
          const cmdBuf = rawEnc.finish(finishDesc);
          if (pending.length > 0) cmdBufOps.set(cmdBuf, pending);
          return cmdBuf;
        },
      };
    },
  };

  return {
    device: tracedDevice,
    registerTexture,
    beginCapture() {
      ops = [];
      recording = true;
    },
    endCapture() {
      recording = false;
      const out = ops;
      ops = [];
      return out;
    },
  };
}

// =============================================================================
// 3. Canonical Logical Hash (strictly excludes `physical` backend fields!)
// =============================================================================
function stripPhysicalForHash(ops) {
  return ops.map((o) => {
    if (o.op === 'DISPATCH') {
      return {
        op: o.op,
        kernel: o.kernel,
        workgroups: o.workgroups,
        samplerMode: o.samplerMode,
        logicalUniform: o.logicalUniform,
      };
    }
    if (o.op === 'COPY_BUF_TO_TEX') {
      return {
        op: o.op,
        srcRole: o.srcRole,
        dstRole: o.dstRole,
        dstFormat: o.dstFormat,
        dstMip: o.dstMip,
        dstLayer: o.dstLayer,
        dstX: o.dstX,
        dstY: o.dstY,
        logicalW: o.logicalW,
        logicalH: o.logicalH,
      };
    }
    if (o.op === 'COPY_TEX_TO_TEX') {
      return {
        op: o.op,
        srcRole: o.srcRole,
        srcMip: o.srcMip,
        srcLayer: o.srcLayer,
        srcX: o.srcX,
        srcY: o.srcY,
        dstRole: o.dstRole,
        dstMip: o.dstMip,
        dstLayer: o.dstLayer,
        dstX: o.dstX,
        dstY: o.dstY,
        logicalW: o.logicalW,
        logicalH: o.logicalH,
      };
    }
    return {
      op: o.op,
      role: o.role,
      offset: o.offset,
      size: o.size,
    };
  });
}

function summarizeOps(ops) {
  const kernelCounts = {};
  const samplerModesByKernel = {};
  const clearCounts = {};
  let copyBufToTexCount = 0;
  let copyTexToTexCount = 0;
  for (const o of ops) {
    if (o.op === 'DISPATCH') {
      kernelCounts[o.kernel] = (kernelCounts[o.kernel] || 0) + 1;
      if (!samplerModesByKernel[o.kernel]) samplerModesByKernel[o.kernel] = {};
      samplerModesByKernel[o.kernel][o.samplerMode] = (samplerModesByKernel[o.kernel][o.samplerMode] || 0) + 1;
    } else if (o.op === 'CLEAR_BUFFER') {
      const k = `${o.role}@${o.offset}+${o.size}`;
      clearCounts[k] = (clearCounts[k] || 0) + 1;
    } else if (o.op === 'COPY_BUF_TO_TEX') {
      copyBufToTexCount++;
    } else if (o.op === 'COPY_TEX_TO_TEX') {
      copyTexToTexCount++;
    }
  }
  const canonical = stripPhysicalForHash(ops);
  const logicalSha256 = createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
  return {
    totalOps: ops.length,
    dispatchCount: ops.filter((o) => o.op === 'DISPATCH').length,
    clearBufferCount: ops.filter((o) => o.op === 'CLEAR_BUFFER').length,
    copyBufToTexCount,
    copyTexToTexCount,
    kernelCounts,
    samplerModesByKernel,
    clearCounts,
    logicalSha256,
  };
}

// =============================================================================
// 4. Synthetic Helpers (Swirl Flow, Asymmetric 4-Tile Cutout, Patina Grid, Array Layers)
// =============================================================================
function makeSwirlFlowRg8(size = 64) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const ang = 0.65 * Math.sin(2 * Math.PI * u) * Math.cos(2 * Math.PI * v) + 0.35 * Math.cos(2 * Math.PI * (u - v));
      const o = (y * size + x) * 4;
      data[o + 0] = Math.round((Math.cos(ang) * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((Math.sin(ang) * 0.5 + 0.5) * 255);
      data[o + 2] = 0;
      data[o + 3] = 255;
    }
  }
  return { data, width: size, height: size, channels: 4 };
}

function makeAsymmetricQuadrantAlpha(coreW, qx, qy) {
  // Deterministic 4-quadrant densities: (0,0)~0.12, (1,0)~0.28, (0,1)~0.56, (1,1)~0.82
  const thresholds = [
    [0.38, 0.14], // qy = 0: qx=0 sparse, qx=1 low-mid
    [-0.08, -0.34], // qy = 1: qx=0 mid-high, qx=1 dense
  ];
  const bias = thresholds[qy][qx];
  const alb = new Uint8Array(coreW * coreW * 4);
  const nrm = new Uint8Array(coreW * coreW * 4);
  const ext = new Uint8Array(coreW * coreW * 4);
  let passCount = 0;
  for (let y = 0; y < coreW; y++) {
    for (let x = 0; x < coreW; x++) {
      const ux = (x + 0.5) / coreW;
      const vy = (y + 0.5) / coreW;
      const wave = 0.40 * Math.sin(2 * Math.PI * (ux * 5 + vy * 3) + qx * 1.1 + qy * 2.3)
        + 0.35 * Math.cos(2 * Math.PI * (ux * 19 - vy * 13) + 0.7)
        + 0.25 * Math.sin(2 * Math.PI * (ux * 37 + vy * 29) + 1.5);
      const a = Math.max(0, Math.min(1, 0.5 + (wave - bias) * 3.0));
      const aU8 = Math.round(a * 255);
      if (aU8 >= 128) passCount++;
      const o = (y * coreW + x) * 4;
      alb[o + 0] = 68; alb[o + 1] = 142; alb[o + 2] = 56; alb[o + 3] = 120;
      nrm[o + 0] = 128; nrm[o + 1] = 128; nrm[o + 2] = 228; nrm[o + 3] = 128;
      ext[o + 0] = 0; ext[o + 1] = aU8; ext[o + 2] = 0; ext[o + 3] = 255;
    }
  }
  return { alb, nrm, ext, passCount, coverage: passCount / (coreW * coreW) };
}

async function readU32Buf(device, buf, count) {
  const bytes = count * 4;
  const stage = device.createBuffer({ size: Math.max(256, Math.ceil(bytes / 256) * 256), usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    const enc = device.createCommandEncoder();
    enc.copyBufferToBuffer(buf, 0, stage, 0, bytes);
    device.queue.submit([enc.finish()]);
    await stage.mapAsync(GPUMapMode.READ, 0, bytes);
    const out = new Uint32Array(stage.getMappedRange(0, bytes).slice(0));
    stage.unmap();
    return out;
  } finally {
    try { stage.unmap(); } catch {}
    stage.destroy();
  }
}

async function readF32Buf(device, buf, count) {
  const bytes = count * 4;
  const stage = device.createBuffer({ size: Math.max(256, Math.ceil(bytes / 256) * 256), usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    const enc = device.createCommandEncoder();
    enc.copyBufferToBuffer(buf, 0, stage, 0, bytes);
    device.queue.submit([enc.finish()]);
    await stage.mapAsync(GPUMapMode.READ, 0, bytes);
    const out = new Float32Array(stage.getMappedRange(0, bytes).slice(0));
    stage.unmap();
    return out;
  } finally {
    try { stage.unmap(); } catch {}
    stage.destroy();
  }
}

function assertCondition(cond, msg) {
  if (!cond) throw new Error(`[export-js-bake-traces] Assertion failed: ${msg}`);
}

// =============================================================================
// 5. All 26 Rev-3 Stage-A Trace Scenarios
// =============================================================================
export const TRACE_SCENARIOS = [
  // --- Group 1: NTC skin_fine_young.s6k (all detail profiles, scalarScale, 16-bit, normalRange, linearAlbedoMips) ---
  {
    id: 'ntc_skin_detail_hybrid_bc_s1',
    group: 'ntc_skin',
    requiresBC: true,
    preset: 'presets/skin/skin_fine_young.s6k',
    api: 'bakeMaterial',
    options: { size: 1024, outputProfile: 'detail-hybrid', compression: 'bc', scalarScale: 1, normalRange: 0.45, linearAlbedoMips: true, generateMips: true },
    verify(summary) {
      assertCondition(summary.samplerModesByKernel.cs_ntc_decode?.WRAP > 0 && !summary.samplerModesByKernel.cs_ntc_decode?.CLAMP, 'skin_fine_young cs_ntc_decode must use WRAP');
      assertCondition(summary.kernelCounts.cs_encode_bcn_pair === 11, `Expected 11 BCn encodes for 1024^2 detail-hybrid, got ${summary.kernelCounts.cs_encode_bcn_pair}`);
    },
  },
  {
    id: 'ntc_skin_detail_hybrid_bc_s05',
    group: 'ntc_skin',
    requiresBC: true,
    preset: 'presets/skin/skin_fine_young.s6k',
    api: 'bakeMaterial',
    options: { size: 1024, outputProfile: 'detail-hybrid', compression: 'bc', scalarScale: 0.5, normalRange: 0.45, linearAlbedoMips: true, generateMips: true },
    verify(summary, ops) {
      const copyScalar = ops.filter((o) => o.op === 'COPY_BUF_TO_TEX' && o.dstRole === 'output_tex1');
      assertCondition(copyScalar.length === 10 && copyScalar[0].logicalW === 512 && copyScalar[0].dstMip === 0, `scalarScale=0.5 must copy 10 mips starting at 512^2 mip 0 (got ${copyScalar.length})`);
    },
  },
  {
    id: 'ntc_skin_detail_hybrid_uncomp_16bit',
    group: 'ntc_skin',
    preset: 'presets/skin/skin_fine_young.s6k',
    api: 'bakeMaterial',
    options: { size: 1024, outputProfile: 'detail-hybrid', compression: 'uncompressed', normalPrecision: '16bit', scalarScale: 1, normalRange: 0.45, linearAlbedoMips: true, generateMips: true },
    verify(summary) {
      assertCondition(summary.kernelCounts.cs_detail_pack_normal16_state === 1, '16bit normalPrecision must dispatch cs_detail_pack_normal16_state on mip 0');
      assertCondition(summary.kernelCounts.cs_detail_pack_normal_buf === 10, '16bit normalPrecision must dispatch cs_detail_pack_normal_buf on mips 1..10');
      assertCondition(summary.kernelCounts.cs_detail_pack_scalar_buf === 11, 'detail-hybrid uncompressed must dispatch cs_detail_pack_scalar_buf on all 11 mips');
    },
  },
  {
    id: 'ntc_skin_detail_hybrid_uncomp_8bit_s05',
    group: 'ntc_skin',
    preset: 'presets/skin/skin_fine_young.s6k',
    api: 'bakeMaterial',
    options: { size: 1024, outputProfile: 'detail-hybrid', compression: 'uncompressed', normalPrecision: '8bit', scalarScale: 0.5, normalRange: 0.45, linearAlbedoMips: true, generateMips: true },
    verify(summary) {
      assertCondition(summary.kernelCounts.cs_detail_pack_normal_buf === 11, '8bit normalPrecision must dispatch cs_detail_pack_normal_buf on all 11 mips');
      assertCondition(summary.kernelCounts.cs_detail_pack_scalar_buf === 10, 'scalarScale=0.5 uncompressed must dispatch cs_detail_pack_scalar_buf 10 times');
    },
  },
  {
    id: 'ntc_skin_detail_compact_bc_height',
    group: 'ntc_skin',
    requiresBC: true,
    preset: 'presets/skin/skin_fine_young.s6k',
    api: 'bakeMaterial',
    options: { size: 1024, outputProfile: 'detail-compact-1tex', compression: 'bc', detailAlpha: 'height', normalRange: 0.45, linearAlbedoMips: true, generateMips: true },
    verify(summary, ops) {
      const bcn = ops.filter((o) => o.op === 'DISPATCH' && o.kernel === 'cs_encode_bcn_pair');
      assertCondition(bcn.length === 11 && (bcn[0].logicalUniform.flags & 1024) !== 0 && (bcn[0].logicalUniform.flags & 2048) === 0, 'detail-compact-1tex height must set bit 1024 and clear bit 2048');
    },
  },
  {
    id: 'ntc_skin_detail_compact_uncomp_ao',
    group: 'ntc_skin',
    preset: 'presets/skin/skin_fine_young.s6k',
    api: 'bakeMaterial',
    options: { size: 1024, outputProfile: 'detail-compact-1tex', compression: 'uncompressed', detailAlpha: 'ao', normalRange: 0.45, linearAlbedoMips: true, generateMips: true },
    verify(summary, ops) {
      const scl = ops.filter((o) => o.op === 'DISPATCH' && o.kernel === 'cs_detail_pack_scalar_buf');
      assertCondition(scl.length === 11 && scl[0].logicalUniform.mode === 2, 'detail-compact-1tex uncompressed ao must use mode=2');
    },
  },
  {
    id: 'ntc_skin_pbr_2tex_uncomp',
    group: 'ntc_skin',
    preset: 'presets/skin/skin_fine_young.s6k',
    api: 'bakeMaterial',
    options: { size: 1024, outputProfile: 'pbr-2tex', compression: 'uncompressed', normalRange: 0.45, linearAlbedoMips: true, generateMips: true },
    verify(summary, ops) {
      const mips = ops.filter((o) => o.op === 'DISPATCH' && o.kernel === 'cs_mip_joint');
      assertCondition(mips.length === 10 && Math.abs(mips[0].logicalUniform.normalRangeParam - 0.45) < 1e-5 && mips[0].logicalUniform.linearAlbedoMips === 1, 'cs_mip_joint must carry normalRange=0.45 and linearAlbedoMips=1');
    },
  },

  // --- Group 2: Blueprint red_brick & danger_sign + NTC borderClamp (Sampler Rules + Mode-Q 2048^2 / 4096^2) ---
  {
    id: 'bp_red_brick_1024_mono',
    group: 'blueprint_samplers',
    requiresBC: true,
    preset: 'presets/blueprint/red_brick.s6k',
    api: 'bakeMaterial',
    options: { size: 1024, format: 'bc7', generateMips: true },
    verify(summary) {
      assertCondition(summary.samplerModesByKernel.cs_ntc_decode?.WRAP > 0 && !summary.samplerModesByKernel.cs_ntc_decode?.CLAMP, 'BP red_brick 1024 cs_ntc_decode = WRAP');
      assertCondition(summary.samplerModesByKernel.cs_ntc_init_fine?.WRAP > 0 && !summary.samplerModesByKernel.cs_ntc_init_fine?.CLAMP, 'BP red_brick 1024 cs_ntc_init_fine = WRAP');
      assertCondition(summary.samplerModesByKernel.cs_nca_step?.WRAP > 0 && !summary.samplerModesByKernel.cs_nca_step?.CLAMP, 'BP red_brick 1024 cs_nca_step = WRAP');
    },
  },
  {
    id: 'bp_red_brick_2048_modeq',
    group: 'blueprint_samplers',
    requiresBC: true,
    preset: 'presets/blueprint/red_brick.s6k',
    api: 'bakeMaterial',
    options: { size: 2048, format: 'bc7', generateMips: true },
    verify(summary) {
      // Exact Rev-3 sampler rule: borderClamp=false, useQuads=true -> NTC=WRAP, Blueprint local init & fine NCA=CLAMP!
      assertCondition(summary.samplerModesByKernel.cs_ntc_decode?.WRAP > 0 && !summary.samplerModesByKernel.cs_ntc_decode?.CLAMP, 'BP red_brick 2048 Mode-Q cs_ntc_decode MUST stay WRAP');
      assertCondition(summary.samplerModesByKernel.cs_ntc_init_fine?.CLAMP > 0 && !summary.samplerModesByKernel.cs_ntc_init_fine?.WRAP, 'BP red_brick 2048 Mode-Q cs_ntc_init_fine MUST be CLAMP');
      assertCondition(summary.samplerModesByKernel.cs_nca_step?.CLAMP > 0 && !summary.samplerModesByKernel.cs_nca_step?.WRAP, 'BP red_brick 2048 Mode-Q cs_nca_step MUST be CLAMP');
      assertCondition(summary.samplerModesByKernel.cs_ntc_fuse_residual?.CLAMP > 0 && !summary.samplerModesByKernel.cs_ntc_fuse_residual?.WRAP, 'BP red_brick 2048 Mode-Q cs_ntc_fuse_residual MUST be CLAMP');
    },
  },
  {
    id: 'bp_danger_sign_1024_borderclamp',
    group: 'blueprint_samplers',
    requiresBC: true,
    preset: 'presets/blueprint/danger_sign.s6k',
    api: 'bakeMaterial',
    options: { size: 1024, format: 'bc7', generateMips: true },
    verify(summary) {
      assertCondition(summary.samplerModesByKernel.cs_ntc_decode?.CLAMP > 0 && !summary.samplerModesByKernel.cs_ntc_decode?.WRAP, 'BP danger_sign 1024 cs_ntc_decode MUST be CLAMP');
      assertCondition(summary.samplerModesByKernel.cs_ntc_init_fine?.CLAMP > 0 && !summary.samplerModesByKernel.cs_ntc_init_fine?.WRAP, 'BP danger_sign 1024 cs_ntc_init_fine MUST be CLAMP');
      assertCondition(summary.samplerModesByKernel.cs_nca_step?.CLAMP > 0 && !summary.samplerModesByKernel.cs_nca_step?.WRAP, 'BP danger_sign 1024 cs_nca_step MUST be CLAMP');
    },
  },
  {
    id: 'bp_danger_sign_2048_modeq_borderclamp',
    group: 'blueprint_samplers',
    requiresBC: true,
    preset: 'presets/blueprint/danger_sign.s6k',
    api: 'bakeMaterial',
    options: { size: 2048, format: 'bc7', generateMips: true },
    verify(summary) {
      assertCondition(summary.samplerModesByKernel.cs_ntc_decode?.CLAMP > 0 && !summary.samplerModesByKernel.cs_ntc_decode?.WRAP, 'BP danger_sign 2048 cs_ntc_decode MUST be CLAMP');
      assertCondition(summary.samplerModesByKernel.cs_ntc_init_fine?.CLAMP > 0 && !summary.samplerModesByKernel.cs_ntc_init_fine?.WRAP, 'BP danger_sign 2048 cs_ntc_init_fine MUST be CLAMP');
      assertCondition(summary.samplerModesByKernel.cs_nca_step?.CLAMP > 0 && !summary.samplerModesByKernel.cs_nca_step?.WRAP, 'BP danger_sign 2048 cs_nca_step MUST be CLAMP');
    },
  },
  {
    id: 'bp_danger_sign_4096_modeq_borderclamp',
    group: 'blueprint_samplers',
    requiresBC: true,
    preset: 'presets/blueprint/danger_sign.s6k',
    api: 'bakeMaterial',
    options: { size: 4096, format: 'bc7', generateMips: true },
    verify(summary, ops) {
      const m0Tex0Copies = ops.filter((o) => o.op === 'COPY_BUF_TO_TEX' && o.dstRole === 'output_tex0' && o.dstMip === 0);
      const uniqueOrigins = new Set(m0Tex0Copies.map((c) => `${c.dstX},${c.dstY}`));
      assertCondition(m0Tex0Copies.length === 16 && uniqueOrigins.size === 16, `4096^2 Mode-Q must copy 16 distinct mip-0 tiles (got ${m0Tex0Copies.length}, unique=${uniqueOrigins.size})`);
      assertCondition(summary.samplerModesByKernel.cs_ntc_decode?.CLAMP > 0 && !summary.samplerModesByKernel.cs_ntc_decode?.WRAP, 'BP danger_sign 4096 cs_ntc_decode MUST be CLAMP');
    },
  },
  {
    id: 'ntc_danger_sign_1024_borderclamp',
    group: 'blueprint_samplers',
    requiresBC: true,
    preset: 'presets/ntc/danger_sign.s6k',
    api: 'bakeMaterial',
    options: { size: 1024, format: 'bc7', generateMips: true },
    verify(summary) {
      assertCondition(summary.samplerModesByKernel.cs_ntc_decode?.CLAMP === 1 && !summary.samplerModesByKernel.cs_ntc_decode?.WRAP, 'NTC danger_sign borderClamp=true must use CLAMP');
    },
  },

  // --- Group 3: Classic / Ultra NCAP (sand_dry, pebbles — ALWAYS WRAP even on high-res tiles!) ---
  {
    id: 'ncap_classic_sand_dry_1024',
    group: 'ncap_classic_ultra',
    requiresBC: true,
    preset: 'presets/classic/sand_dry.s6k',
    api: 'bakeMaterial',
    options: { size: 1024, format: 'bc7', generateMips: true },
    verify(summary) {
      assertCondition(summary.samplerModesByKernel.cs_nca_upsample?.WRAP > 0 && !summary.samplerModesByKernel.cs_nca_upsample?.CLAMP, 'NCAP sand_dry upsample MUST be WRAP');
      assertCondition(summary.samplerModesByKernel.cs_nca_step?.WRAP > 0 && !summary.samplerModesByKernel.cs_nca_step?.CLAMP, 'NCAP sand_dry step MUST be WRAP');
    },
  },
  {
    id: 'ncap_classic_sand_dry_2048_modeq',
    group: 'ncap_classic_ultra',
    requiresBC: true,
    preset: 'presets/classic/sand_dry.s6k',
    api: 'bakeMaterial',
    options: { size: 2048, format: 'bc7', generateMips: true },
    verify(summary) {
      assertCondition(summary.samplerModesByKernel.cs_nca_upsample?.WRAP > 0 && !summary.samplerModesByKernel.cs_nca_upsample?.CLAMP, 'NCAP sand_dry 2048 Mode-Q upsample MUST stay WRAP');
      assertCondition(summary.samplerModesByKernel.cs_nca_step?.WRAP > 0 && !summary.samplerModesByKernel.cs_nca_step?.CLAMP, 'NCAP sand_dry 2048 Mode-Q step MUST stay WRAP');
    },
  },
  {
    id: 'ncap_ultra_pebbles_1024',
    group: 'ncap_classic_ultra',
    requiresBC: true,
    preset: 'presets/ultra/pebbles.s6k',
    api: 'bakeMaterial',
    options: { size: 1024, format: 'bc7', generateMips: true },
    verify(summary) {
      assertCondition(summary.samplerModesByKernel.cs_nca_upsample?.WRAP > 0 && !summary.samplerModesByKernel.cs_nca_upsample?.CLAMP, 'Ultra pebbles upsample MUST be WRAP');
      assertCondition(summary.samplerModesByKernel.cs_nca_step?.WRAP > 0 && !summary.samplerModesByKernel.cs_nca_step?.CLAMP, 'Ultra pebbles step MUST be WRAP');
    },
  },
  {
    id: 'ncap_ultra_pebbles_2048_modeq',
    group: 'ncap_classic_ultra',
    requiresBC: true,
    preset: 'presets/ultra/pebbles.s6k',
    api: 'bakeMaterial',
    options: { size: 2048, format: 'bc7', generateMips: true },
    verify(summary) {
      assertCondition(summary.samplerModesByKernel.cs_nca_upsample?.WRAP > 0 && !summary.samplerModesByKernel.cs_nca_upsample?.CLAMP, 'Ultra pebbles 2048 Mode-Q upsample MUST stay WRAP');
      assertCondition(summary.samplerModesByKernel.cs_nca_step?.WRAP > 0 && !summary.samplerModesByKernel.cs_nca_step?.CLAMP, 'Ultra pebbles 2048 Mode-Q step MUST stay WRAP');
    },
  },

  // --- Group 4: v5 Cutout (512^2 + 2048^2 + asymmetric 4-tile) + Emissive + Anisotropy ---
  {
    id: 'v5_cutout_chainlink_512_gltf',
    group: 'v5_extended',
    requiresBC: true,
    preset: 'presets/classic/chainlink_fence.s6k',
    api: 'bakeGltfPbr',
    options: { size: 512, format: 'bc7', generateMips: true },
    verify(summary) {
      assertCondition(summary.clearCounts['alpha_hist@0+263200'] === 1, `512^2 cutout must have 1x 263200B clear, got ${summary.clearCounts['alpha_hist@0+263200']}`);
      assertCondition(summary.clearCounts['alpha_hist@0+1024'] === 9, `512^2 cutout must have 9x 1024B clears (mips 1..9), got ${summary.clearCounts['alpha_hist@0+1024']}`);
      assertCondition(summary.clearCounts['alpha_hist@1056+262144'] === 9, `512^2 cutout must have 9x 262144B sub-hist clears (mips 1..9), got ${summary.clearCounts['alpha_hist@1056+262144']}`);
    },
  },
  {
    id: 'v5_cutout_chainlink_2048_gltf',
    group: 'v5_extended',
    requiresBC: true,
    preset: 'presets/classic/chainlink_fence.s6k',
    api: 'bakeGltfPbr',
    options: { size: 2048, format: 'bc7', generateMips: true },
    verify(summary) {
      assertCondition(summary.clearCounts['alpha_hist@0+263200'] === 1, `2048^2 cutout must have 1x 263200B clear, got ${summary.clearCounts['alpha_hist@0+263200']}`);
      assertCondition(summary.clearCounts['alpha_hist@0+1024'] === 11, `2048^2 2-pass cutout must have 11x 1024B partial clears (global mips 1..11), got ${summary.clearCounts['alpha_hist@0+1024']}`);
      assertCondition(summary.clearCounts['alpha_hist@1056+262144'] === 11, `2048^2 2-pass cutout must have 11x 262144B sub-hist clears (global mips 1..11), got ${summary.clearCounts['alpha_hist@1056+262144']}`);
    },
  },
  {
    id: 'v5_cutout_asymmetric_4tile_2048',
    group: 'v5_extended',
    preset: null,
    api: 'custom_asymmetric_cutout_2048',
    options: { size: 2048, coreW: 1024, alphaCutoff: 0.5 },
    verify(summary, _ops, extra) {
      assertCondition(summary.clearCounts['alpha_hist@0+263200'] === 1, `Asymmetric 4-tile cutout must have 1x 263200B clear, got ${summary.clearCounts['alpha_hist@0+263200']}`);
      assertCondition(summary.clearCounts['alpha_hist@0+1024'] === 11, `Asymmetric 4-tile 2-pass cutout must have 11x 1024B partial clears (global mips 1..11), got ${summary.clearCounts['alpha_hist@0+1024']}`);
      assertCondition(summary.clearCounts['alpha_hist@1056+262144'] === 11, `Asymmetric 4-tile 2-pass cutout must have 11x 262144B sub-hist clears (global mips 1..11), got ${summary.clearCounts['alpha_hist@1056+262144']}`);
      assertCondition(extra?.bins256PreservedAcrossAll11Clears === true, 'Global mip-0 counters bins[256..257] must be preserved across all 11 partial 1024B clears');
    },
  },
  {
    id: 'v5_emissive_molten_lava_512_gltf',
    group: 'v5_extended',
    requiresBC: true,
    preset: 'presets/classic/molten_lava.s6k',
    api: 'bakeGltfPbr',
    options: { size: 512, format: 'bc7', generateMips: true },
    verify(summary) {
      assertCondition(summary.kernelCounts.cs_nca_pack_ext >= 1, 'molten_lava must dispatch cs_nca_pack_ext');
      assertCondition(summary.kernelCounts.cs_pt_mip === 9, `molten_lava 512^2 emissive must dispatch cs_pt_mip 9 times, got ${summary.kernelCounts.cs_pt_mip}`);
    },
  },
  {
    id: 'v5_aniso_brushed_steel_512_gltf',
    group: 'v5_extended',
    requiresBC: true,
    preset: 'presets/classic/brushed_steel.s6k',
    api: 'bakeGltfPbr',
    options: { size: 512, format: 'bc7', generateMips: true },
    verify(summary, ops) {
      const anisoEnc = ops.filter((o) => o.op === 'DISPATCH' && o.kernel === 'cs_encode_bcn_ext' && (o.logicalUniform.flags & 64) !== 0);
      assertCondition(anisoEnc.length === 10, `brushed_steel 512^2 must run 10 FLAG_ANISO_SIGN_ALIGN dispatches, got ${anisoEnc.length}`);
    },
  },

  // --- Group 5: Runtime Effects (anti-repeat flow, wrapped multi-segment spot edit on nonzero array layers, patina curve) ---
  {
    id: 'rt_antirepeat_flow_512',
    group: 'runtime_effects',
    preset: 'presets/skin/skin_fine_young.s6k',
    api: 'custom_antirepeat_flow',
    options: { outW: 512, outH: 512, rotateMode: 'flow', normalRange: 0.45, linearAlbedoMips: true, scale: 4.0, seed: 42 },
    verify(summary) {
      assertCondition(summary.kernelCounts.cs_antirepeat_flow === 1, 'applyAntiRepeat(flow) must dispatch cs_antirepeat_flow once');
      assertCondition(summary.samplerModesByKernel.cs_antirepeat_flow?.WRAP === 1, 'cs_antirepeat_flow MUST bind WRAP sampler (M15 Option 2 Hybrid)');
    },
  },
  {
    id: 'rt_spot_edit_multi_wrapped_layer1_rgba8',
    group: 'runtime_effects',
    preset: null,
    api: 'custom_spot_edit_multi_layer',
    options: { size: 512, layers: 3, targetLayer: 1, format: 'rgba8unorm' },
    verify(summary, ops, extra) {
      assertCondition(summary.kernelCounts.cs_spot_edit_multi >= 2, `Wrapped multi-segment edit must dispatch cs_spot_edit_multi on disjoint rects, got ${summary.kernelCounts.cs_spot_edit_multi}`);
      assertCondition(summary.kernelCounts.cs_spot_mip_subrect > 0, 'Wrapped edit on mipped array must dispatch cs_spot_mip_subrect');
      const copies = ops.filter((o) => o.op === 'COPY_TEX_TO_TEX');
      assertCondition(copies.length > 0 && copies.every((c) => c.dstLayer === 1), 'All copy destinations must target dstLayer === 1');
      assertCondition(extra?.neighborLayersUntouched === true, 'Neighbor layers 0 and 2 must remain 100% untouched');
    },
  },
  {
    id: 'rt_spot_edit_multi_wrapped_layer2_bc7',
    group: 'runtime_effects',
    requiresBC: true,
    preset: null,
    api: 'custom_spot_edit_multi_layer',
    options: { size: 512, layers: 3, targetLayer: 2, format: 'bc7-rgba-unorm' },
    verify(summary, ops, extra) {
      assertCondition(summary.kernelCounts.cs_spot_edit_multi >= 2, 'BC7 wrapped multi-segment edit must dispatch cs_spot_edit_multi');
      const copies = ops.filter((o) => o.op === 'COPY_BUF_TO_TEX');
      assertCondition(copies.length > 0 && copies.every((c) => c.dstLayer === 2), 'All BC7 copy destinations must target dstLayer === 2');
      assertCondition(extra?.neighborLayersUntouched === true, 'BC7 neighbor layers 0 and 1 must remain 100% untouched');
    },
  },
  {
    id: 'rt_living_preview_patina_curve_64',
    group: 'runtime_effects',
    preset: null,
    api: 'custom_living_patina_curve',
    options: { size: 64, patina: 1.0, wetness: 0.0, wear: 0.0, roughBias: 0.0 },
    verify(summary, _ops, extra) {
      assertCondition(summary.kernelCounts.cs_apply_living_preview === 1, 'applyLivingPreview must dispatch cs_apply_living_preview once');
      assertCondition(extra?.patinaMonotonicVerified === true, 'Patina curve must be monotonically decreasing in (height, ao) across endpoints/midpoints/outside-interval');
    },
  },
];

// =============================================================================
// 6. Custom Scenario Drivers
// =============================================================================
async function runCustomAsymmetricCutout2048(device, baker, interceptor) {
  await baker.ensureReady({ v5Ext: true });
  const size = 2048;
  const coreW = 1024;
  const quadCount = 2;
  const mipCount = 12; // 2048 -> 1
  const localMips = 2; // m0, m1 (box-only 0->1, NO local Castano!)
  const coarseStartMip = 1; // 1024^2 global mip 1
  const cw = size >> coarseStartMip; // 1024
  const cMips = mipCount - coarseStartMip; // 11 (global m1..m11)
  const slots = resolveChannelSlots(S6K_CHANNEL_MASK.METALLIC | S6K_CHANNEL_MASK.OPACITY);
  const alphaCutoff = 0.5;

  const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
  const rawAlb = device.createTexture({ label: 's6k-work0-1024', size: [coreW, coreW, 1], mipLevelCount: localMips, format: 'rgba8unorm', usage });
  const rawNrm = device.createTexture({ label: 's6k-work1-1024', size: [coreW, coreW, 1], mipLevelCount: localMips, format: 'rgba8unorm', usage });
  const rawExtBox = device.createTexture({ label: 's6k-auxA-1024', size: [coreW, coreW, 1], mipLevelCount: localMips, format: 'rgba8unorm', usage });
  const coarseAlb = device.createTexture({ label: 's6k-coarse0-1024', size: [cw, cw, 1], mipLevelCount: cMips, format: 'rgba8unorm', usage });
  const coarseNrm = device.createTexture({ label: 's6k-coarse1-1024', size: [cw, cw, 1], mipLevelCount: cMips, format: 'rgba8unorm', usage });
  const coarseExtBox = device.createTexture({ label: 's6k-gltf-cext-1024', size: [cw, cw, 1], mipLevelCount: cMips, format: 'rgba8unorm', usage });
  const coarseExtScaled = device.createTexture({ label: 's6k-gltf-cext-sc-1024', size: [cw, cw, 1], mipLevelCount: cMips, format: 'rgba8unorm', usage });

  // Prepare 4 asymmetric quadrants on CPU ahead of capture
  const quads = [];
  let expectedTotalPass = 0;
  let expectedTotalTexels = 0;
  for (let qy = 0; qy < quadCount; qy++) {
    for (let qx = 0; qx < quadCount; qx++) {
      const q = makeAsymmetricQuadrantAlpha(coreW, qx, qy);
      quads.push({ qx, qy, ...q });
      expectedTotalPass += q.passCount;
      expectedTotalTexels += coreW * coreW;
    }
  }
  const expectedGlobalC0 = expectedTotalPass / expectedTotalTexels;

  const runningLog = [];
  let bins256PreservedAcrossAll11Clears = true;

  try {
    interceptor.beginCapture();
    baker._resetURing();
    {
      const encClr = device.createCommandEncoder();
      encClr.clearBuffer(baker._alphaHistBuf, 0, baker._alphaHistBuf.size);
      device.queue.submit([encClr.finish()]);
    }

    let cumPass = 0;
    let cumTexels = 0;
    for (const q of quads) {
      device.queue.writeTexture({ texture: rawAlb, mipLevel: 0 }, q.alb, { bytesPerRow: coreW * 4, rowsPerImage: coreW }, [coreW, coreW, 1]);
      device.queue.writeTexture({ texture: rawNrm, mipLevel: 0 }, q.nrm, { bytesPerRow: coreW * 4, rowsPerImage: coreW }, [coreW, coreW, 1]);
      device.queue.writeTexture({ texture: rawExtBox, mipLevel: 0 }, q.ext, { bytesPerRow: coreW * 4, rowsPerImage: coreW }, [coreW, coreW, 1]);

      const enc = device.createCommandEncoder();
      baker._encodeAlphaRefMip0(enc, rawExtBox, coreW, coreW, slots.opacitySlot, alphaCutoff);
      baker._encodeMipChainRGBA8Ext(enc, rawAlb, rawNrm, rawExtBox, null, coreW, 0, localMips - 1, {
        alphaSlot: slots.opacitySlot, alphaCutoff, fallbackC0: expectedGlobalC0,
      });
      const subW = coreW >> coarseStartMip;
      enc.copyTextureToTexture({ texture: rawAlb, mipLevel: coarseStartMip, origin: [0, 0, 0] }, { texture: coarseAlb, mipLevel: 0, origin: [q.qx * subW, q.qy * subW, 0] }, [subW, subW, 1]);
      enc.copyTextureToTexture({ texture: rawNrm, mipLevel: coarseStartMip, origin: [0, 0, 0] }, { texture: coarseNrm, mipLevel: 0, origin: [q.qx * subW, q.qy * subW, 0] }, [subW, subW, 1]);
      enc.copyTextureToTexture({ texture: rawExtBox, mipLevel: coarseStartMip, origin: [0, 0, 0] }, { texture: coarseExtBox, mipLevel: 0, origin: [q.qx * subW, q.qy * subW, 0] }, [subW, subW, 1]);
      baker._flushURing();
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();

      cumPass += q.passCount;
      cumTexels += coreW * coreW;
      const histTail = await readU32Buf(device, baker._alphaHistBuf, 258);
      if (histTail[256] !== cumPass || histTail[257] !== cumTexels) {
        bins256PreservedAcrossAll11Clears = false;
      }
      runningLog.push({
        stage: `tile_qx${q.qx}_qy${q.qy}`,
        tileCoverage: +q.coverage.toFixed(5),
        bins256Pass: histTail[256],
        bins257Total: histTail[257],
        expectedBins256: cumPass,
        expectedBins257: cumTexels,
      });
    }

    // Coarse mips 1..11 (exact M08 2-pass order: global Castaño solve mip 1 first, then downsample + solve mips 2..11!)
    const encC = device.createCommandEncoder();
    baker._encodeAlphaCastanoMip(encC, coarseExtBox, coarseExtScaled, 0, cw, cw, slots.opacitySlot, alphaCutoff, expectedGlobalC0);
    baker._encodeMipChainRGBA8Ext(encC, coarseAlb, coarseNrm, coarseExtBox, coarseExtScaled, cw, 0, cMips - 1, {
      alphaSlot: slots.opacitySlot, alphaCutoff, fallbackC0: expectedGlobalC0,
    });
    baker._flushURing();
    device.queue.submit([encC.finish()]);
    await device.queue.onSubmittedWorkDone();

    const ops = interceptor.endCapture();
    const finalHist = await readU32Buf(device, baker._alphaHistBuf, 258);
    const finalScale = await readF32Buf(device, baker._alphaScaleBuf, 4);
    if (finalHist[256] !== expectedTotalPass || finalHist[257] !== expectedTotalTexels) {
      bins256PreservedAcrossAll11Clears = false;
    }

    // Read coarse mips 1..11 coverages (and confirm 1x1 / 2x2 small-mip scale == 1.0!)
    const coarseMipCoverages = [];
    for (let cm = 0; cm < cMips; cm++) {
      const mw = cw >> cm;
      const px = await baker.readTextureMipRGBA8(coarseExtScaled, cm, mw, 0);
      let pass = 0;
      for (let p = 0; p < mw * mw; p++) {
        if (px[p * 4 + slots.opacitySlot] >= 128) pass++;
      }
      coarseMipCoverages.push({
        globalMip: coarseStartMip + cm,
        width: mw,
        passCount: pass,
        totalTexels: mw * mw,
        coverage: +(pass / (mw * mw)).toFixed(5),
      });
    }

    return {
      ops,
      extra: {
        expectedGlobalC0: +expectedGlobalC0.toFixed(5),
        finalBins256: finalHist[256],
        finalBins257: finalHist[257],
        finalMip11AlphaScale: +finalScale[0].toFixed(6),
        bins256PreservedAcrossAll11Clears,
        runningLog,
        coarseMipCoverages,
      },
    };
  } finally {
    rawAlb.destroy();
    rawNrm.destroy();
    rawExtBox.destroy();
    coarseAlb.destroy();
    coarseNrm.destroy();
    coarseExtBox.destroy();
    coarseExtScaled.destroy();
  }
}

async function runCustomAntiRepeatFlow(s6k, interceptor, presetPath, opts) {
  const bytes = loadPresetBytes(presetPath);
  const srcMat = await s6k.bakeMaterial(bytes, {
    size: 256,
    outputProfile: 'pbr-2tex',
    compression: 'uncompressed',
    normalRange: opts.normalRange,
    linearAlbedoMips: opts.linearAlbedoMips,
    generateMips: false,
  });
  try {
    const flowTex = makeSwirlFlowRg8(64);
    interceptor.beginCapture();
    const ar = await s6k.applyAntiRepeat(srcMat.tex0, srcMat.tex1, { ...opts, flowTex });
    const ops = interceptor.endCapture();
    ar.destroy();
    return { ops, extra: { rotateMode: ar.rotateMode, width: ar.width, height: ar.height } };
  } finally {
    srcMat.destroy();
  }
}

async function runCustomSpotEditMultiLayer(device, s6k, interceptor, opts) {
  const { size, layers, targetLayer, format } = opts;
  const isBc = format.startsWith('bc');
  const mips = Math.floor(Math.log2(size)) + 1;
  const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;

  const arr0 = device.createTexture({ label: `test-spot-arr0-${format}`, size: [size, size, layers], mipLevelCount: mips, format, usage });
  const arr1 = device.createTexture({ label: `test-spot-arr1-${format}`, size: [size, size, layers], mipLevelCount: mips, format, usage });

  // Fill each layer with a distinct sentinel byte pattern so we prove neighbor layers are 100% untouched!
  const sentinels = [
    [96, 112, 128, 180],
    [128, 128, 128, 180],
    [160, 144, 128, 180],
  ];

  // Bake each layer from a deterministic fill (or for BC7, encode neutral per-layer block via baker)
  const fillLayer = async (layerIdx) => {
    const rgba0 = new Uint8Array(size * size * 4);
    const rgba1 = new Uint8Array(size * size * 4);
    const s = sentinels[layerIdx % sentinels.length];
    for (let i = 0; i < size * size; i++) {
      rgba0[i * 4] = s[0]; rgba0[i * 4 + 1] = s[1]; rgba0[i * 4 + 2] = s[2]; rgba0[i * 4 + 3] = s[3];
      rgba1[i * 4] = 128; rgba1[i * 4 + 1] = 128; rgba1[i * 4 + 2] = 240; rgba1[i * 4 + 3] = 128;
    }
    if (!isBc) {
      for (let m = 0; m < mips; m++) {
        const mw = Math.max(1, size >> m);
        const sub0 = rgba0.subarray(0, mw * mw * 4);
        const sub1 = rgba1.subarray(0, mw * mw * 4);
        device.queue.writeTexture({ texture: arr0, mipLevel: m, origin: [0, 0, layerIdx] }, sub0, { bytesPerRow: mw * 4, rowsPerImage: mw }, [mw, mw, 1]);
        device.queue.writeTexture({ texture: arr1, mipLevel: m, origin: [0, 0, layerIdx] }, sub1, { bytesPerRow: mw * 4, rowsPerImage: mw }, [mw, mw, 1]);
      }
    } else {
      await s6k.ensureReady({ living: true });
      const tmpU = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST;
      const t0 = device.createTexture({ size: [size, size, 1], mipLevelCount: 1, format: 'rgba8unorm', usage: tmpU });
      const t1 = device.createTexture({ size: [size, size, 1], mipLevelCount: 1, format: 'rgba8unorm', usage: tmpU });
      device.queue.writeTexture({ texture: t0, mipLevel: 0 }, rgba0, { bytesPerRow: size * 4, rowsPerImage: size }, [size, size, 1]);
      device.queue.writeTexture({ texture: t1, mipLevel: 0 }, rgba1, { bytesPerRow: size * 4, rowsPerImage: size }, [size, size, 1]);
      s6k.baker._resetURing();
      const enc = device.createCommandEncoder();
      for (let m = 0; m < mips; m++) {
        const mw = Math.max(1, size >> m);
        s6k.baker._encodeBcnUpload(
          enc,
          t0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
          t1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
          arr0, arr1,
          { srcW: mw, dstMip: m, dstLayer0: layerIdx, dstLayer1: layerIdx },
        );
      }
      s6k.baker._flushURing();
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
      t0.destroy();
      t1.destroy();
    }
  };

  try {
    for (let l = 0; l < layers; l++) await fillLayer(l);

    // Snapshot neighbor layers before edit
    const beforeNeighbors = new Map();
    for (let l = 0; l < layers; l++) {
      if (l === targetLayer) continue;
      const raw0 = await s6k.baker.readTextureMipRaw(arr0, 0, size, l, isBc);
      const raw1 = await s6k.baker.readTextureMipRaw(arr1, 0, size, l, isBc);
      beforeNeighbors.set(l, {
        h0: createHash('sha256').update(raw0).digest('hex'),
        h1: createHash('sha256').update(raw1).digest('hex'),
      });
    }

    // Long wrapped diagonal capsule crossing X seam (dx=300 > maxStepX~225.76 at 512^2) -> forces multi-segment cs_spot_edit_multi on disjoint rects!
    interceptor.beginCapture();
    const res = await s6k.applySurfaceEdit(arr0, arr1, {
      shape: 'capsule',
      normalized: false,
      x: 460,
      y: 200,
      x2: 760,
      y2: 340,
      radius: 12,
      heightDelta: -0.35,
      wetness: 0.80,
      patina: 0.45,
      rimStrength: 0.25,
      wrap: true,
    }, { layer: targetLayer });
    const ops = interceptor.endCapture();

    let neighborLayersUntouched = true;
    for (let l = 0; l < layers; l++) {
      if (l === targetLayer) continue;
      const raw0 = await s6k.baker.readTextureMipRaw(arr0, 0, size, l, isBc);
      const raw1 = await s6k.baker.readTextureMipRaw(arr1, 0, size, l, isBc);
      const prev = beforeNeighbors.get(l);
      if (createHash('sha256').update(raw0).digest('hex') !== prev.h0 || createHash('sha256').update(raw1).digest('hex') !== prev.h1) {
        neighborLayersUntouched = false;
      }
    }

    return {
      ops,
      extra: {
        targetLayer,
        dirtyRects: res.dirtyRects,
        dirtyTiles: res.dirtyTiles,
        updatedMips: res.updatedMips,
        neighborLayersUntouched,
      },
    };
  } finally {
    arr0.destroy();
    arr1.destroy();
  }
}

async function runCustomLivingPatinaCurve(device, s6k, interceptor, opts) {
  const size = opts.size;
  const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
  const src0 = device.createTexture({ label: 'test-patina-src0', size: [size, size, 1], mipLevelCount: 1, format: 'rgba8unorm', usage });
  const src1 = device.createTexture({ label: 'test-patina-src1', size: [size, size, 1], mipLevelCount: 1, format: 'rgba8unorm', usage });

  // Sample grid covering outside-interval, exact endpoints, and midpoint for BOTH height [0.16, 0.56] & AO [0.30, 0.86]
  const hProbes = [0.0, 0.16, 0.36, 0.56, 1.0];
  const aoProbes = [0.0, 0.30, 0.58, 0.86, 1.0];
  const buf0 = new Uint8Array(size * size * 4);
  const buf1 = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ao = aoProbes[Math.min(aoProbes.length - 1, Math.floor((y * aoProbes.length) / size))];
    const aoU8 = Math.round(ao * 255);
    for (let x = 0; x < size; x++) {
      const h = hProbes[Math.min(hProbes.length - 1, Math.floor((x * hProbes.length) / size))];
      const hU8 = Math.round(h * 255);
      const o = (y * size + x) * 4;
      buf0[o + 0] = 160; buf0[o + 1] = 130; buf0[o + 2] = 110; buf0[o + 3] = 150;
      buf1[o + 0] = 128; buf1[o + 1] = 128; buf1[o + 2] = aoU8; buf1[o + 3] = hU8;
    }
  }
  device.queue.writeTexture({ texture: src0, mipLevel: 0 }, buf0, { bytesPerRow: size * 4, rowsPerImage: size }, [size, size, 1]);
  device.queue.writeTexture({ texture: src1, mipLevel: 0 }, buf1, { bytesPerRow: size * 4, rowsPerImage: size }, [size, size, 1]);

  try {
    interceptor.beginCapture();
    const res = await s6k.baker.applyLivingPreview(src0, src1, size, opts);
    const ops = interceptor.endCapture();
    const out0 = await res.readRGBA8(0);
    res.destroy();

    // Sample center pixel of each (h, ao) probe cell and verify monotonic patina response!
    // Crevice patina shifts albedo toward green/ochre & increases roughness monotonically as height and AO decrease.
    const samples = [];
    for (let yi = 0; yi < aoProbes.length; yi++) {
      const py = Math.floor(((yi + 0.5) * size) / aoProbes.length);
      for (let xi = 0; xi < hProbes.length; xi++) {
        const px = Math.floor(((xi + 0.5) * size) / hProbes.length);
        const o = (py * size + px) * 4;
        samples.push({
          h: hProbes[xi],
          ao: aoProbes[yi],
          rgba0: [out0[o], out0[o + 1], out0[o + 2], out0[o + 3]],
        });
      }
    }
    // Check corners: (h=0, ao=0) must differ from neutral (160,130,110,150), while (h=1, ao=1) must be ~unmodified!
    const deepCrevice = samples[0];
    const highRidge = samples[samples.length - 1];
    const midpoint = samples[2 * hProbes.length + 2]; // (h=0.36, ao=0.58)
    const diffFromBase = (s) => Math.abs(s.rgba0[0] - 160) + Math.abs(s.rgba0[1] - 130) + Math.abs(s.rgba0[2] - 110) + Math.abs(s.rgba0[3] - 150);
    const dDeep = diffFromBase(deepCrevice);
    const dMid = diffFromBase(midpoint);
    const dHigh = diffFromBase(highRidge);
    const patinaMonotonicVerified = dDeep > dMid && dMid > dHigh && dHigh <= 2;

    return {
      ops,
      extra: {
        patinaMonotonicVerified,
        probeDiffs: { deepCrevice: dDeep, midpoint: dMid, highRidge: dHigh },
        samples,
      },
    };
  } finally {
    src0.destroy();
    src1.destroy();
  }
}

// =============================================================================
// 7. CLI Entrypoint
// =============================================================================
function parseArgs(argv) {
  const out = { outDir: DEFAULT_OUT_DIR, filter: null, list: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out-dir' && i + 1 < argv.length) out.outDir = path.resolve(argv[++i]);
    else if (a === '--case' && i + 1 < argv.length) out.filter = argv[++i];
    else if (a === '--list') out.list = true;
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node tools/export-js-bake-traces.mjs [--out-dir <dir>] [--case <substr>] [--list]');
      process.exit(0);
    }
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.list) {
    for (const s of TRACE_SCENARIOS) console.log(`${s.id}\t[${s.group}]\t${s.preset || s.api}`);
    return;
  }

  const selected = args.filter
    ? TRACE_SCENARIOS.filter((s) => s.id.includes(args.filter) || s.group.includes(args.filter))
    : TRACE_SCENARIOS;
  if (selected.length === 0) {
    throw new Error(`No trace scenarios matched --case "${args.filter}"`);
  }

  mkdirSync(args.outDir, { recursive: true });
  const { device: rawDevice, supportsBC, supportsASTC, isSoftwareFallback } = await createDawnDevice();
  const interceptor = installBakerTraceInterceptor(rawDevice);
  const s6k = createGelatinSynth6k(interceptor.device, { trackVram: true, label: 'trace-exporter' });

  const indexEntries = [];
  const globalKernelTotals = {};

  try {
    for (const sc of selected) {
      if (sc.requiresBC && !supportsBC) {
        console.log(`[SKIP] ${sc.id} (GPU lacks texture-compression-bc)`);
        continue;
      }
      const t0 = performance.now();
      let ops;
      let extra = null;

      if (sc.api === 'bakeMaterial') {
        const bytes = loadPresetBytes(sc.preset);
        // Pre-warm lazy pipelines OUTSIDE trace capture so pipeline compile doesn't leak setup uploads
        await s6k.ensureReady({ nca: true, v6Ntc: true, v5Ext: true, astc: supportsASTC });
        interceptor.beginCapture();
        const mat = await s6k.bakeMaterial(bytes, sc.options);
        ops = interceptor.endCapture();
        mat.destroy();
      } else if (sc.api === 'bakeGltfPbr') {
        const bytes = loadPresetBytes(sc.preset);
        await s6k.ensureReady({ nca: true, v6Ntc: true, v5Ext: true, astc: supportsASTC });
        interceptor.beginCapture();
        const mat = await s6k.baker.bakeGltfPbr(bytes, sc.options);
        ops = interceptor.endCapture();
        mat.destroy();
      } else if (sc.api === 'custom_asymmetric_cutout_2048') {
        ({ ops, extra } = await runCustomAsymmetricCutout2048(interceptor.device, s6k.baker, interceptor));
      } else if (sc.api === 'custom_antirepeat_flow') {
        ({ ops, extra } = await runCustomAntiRepeatFlow(s6k, interceptor, sc.preset, sc.options));
      } else if (sc.api === 'custom_spot_edit_multi_layer') {
        ({ ops, extra } = await runCustomSpotEditMultiLayer(interceptor.device, s6k, interceptor, sc.options));
      } else if (sc.api === 'custom_living_patina_curve') {
        ({ ops, extra } = await runCustomLivingPatinaCurve(interceptor.device, s6k, interceptor, sc.options));
      } else {
        throw new Error(`Unknown trace api: ${sc.api}`);
      }

      const summary = summarizeOps(ops);
      if (sc.verify) sc.verify(summary, ops, extra);

      for (const [k, v] of Object.entries(summary.kernelCounts)) {
        globalKernelTotals[k] = (globalKernelTotals[k] || 0) + v;
      }

      const payload = {
        schemaVersion: TRACE_SCHEMA_VERSION,
        id: sc.id,
        group: sc.group,
        preset: sc.preset,
        api: sc.api,
        options: sc.options,
        summary,
        ...(extra ? { extra } : null),
        ops,
      };
      const fileName = `${sc.id}.trace.json`;
      writeFileSync(path.join(args.outDir, fileName), JSON.stringify(payload, null, 2));

      const dtMs = +(performance.now() - t0).toFixed(1);
      indexEntries.push({
        id: sc.id,
        group: sc.group,
        file: fileName,
        preset: sc.preset,
        totalOps: summary.totalOps,
        dispatchCount: summary.dispatchCount,
        clearBufferCount: summary.clearBufferCount,
        copyBufToTexCount: summary.copyBufToTexCount,
        copyTexToTexCount: summary.copyTexToTexCount,
        logicalSha256: summary.logicalSha256,
        samplerModesByKernel: summary.samplerModesByKernel,
        clearCounts: summary.clearCounts,
      });
      console.log(
        `[PASS] ${sc.id} | ops=${summary.totalOps} (disp=${summary.dispatchCount}, clr=${summary.clearBufferCount}, b2t=${summary.copyBufToTexCount}, t2t=${summary.copyTexToTexCount}) | sha=${summary.logicalSha256.slice(0, 12)} | ${dtMs} ms`,
      );
    }

    s6k.dispose();
    const postDisposeLiveBytes = s6k.vramSnapshot().liveBytes;
    assertCondition(postDisposeLiveBytes === 0, `VRAM leak detected after trace export: ${postDisposeLiveBytes} B live`);

    const index = {
      schemaVersion: TRACE_SCHEMA_VERSION,
      generator: toPosixRel(fileURLToPath(import.meta.url)),
      environment: { supportsBC, supportsASTC, isSoftwareFallback },
      scenarioCount: indexEntries.length,
      postDisposeLiveBytes,
      globalKernelTotals,
      scenarios: indexEntries,
    };
    writeFileSync(path.join(args.outDir, 'index.json'), JSON.stringify(index, null, 2));
    console.log(
      `\n[export-js-bake-traces] Exported ${indexEntries.length} Stage-A logical traces (${Object.keys(globalKernelTotals).length} distinct kernels, postDisposeLiveBytes=${postDisposeLiveBytes})`,
    );
  } finally {
    try { s6k.dispose(); } catch {}
    rawDevice.destroy();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err?.stack || err);
    process.exit(1);
  });
}
