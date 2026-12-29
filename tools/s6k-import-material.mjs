#!/usr/bin/env node
// Synth-6K v6.2 Custom PBR Folder-to-.s6k Importer CLI (tools/s6k-import-material.mjs)
// Zero-friction 1-command adoption CLI: auto-detects industry PBR maps (Poly Haven, AmbientCG,
// Substance Painter, Quixel Megascans, glTF), packs separate AO/Roughness/Metallic into ARM or
// flips DirectX normal Y when needed, generates a self-contained temp manifest, invokes the
// appropriate Synth-6K trainer + packer, and prints a copy-paste WebGPU `bakeGelatinMaterial()` snippet.

import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

export const SUPPORTED_IMAGE_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.tga', '.tif', '.tiff', '.bmp',
]);

export const VALID_TIERS = Object.freeze(['classic', 'ultra', 'blueprint', 'ntc', 'ntc-4k', 'auto']);
export const VALID_BORDERS = Object.freeze(['wrap', 'clamp']);
export const VALID_NCA_MODES = Object.freeze(['fast', 'quality']);

const MAX_CONTAINER_KB = 16384; // 16 MiB S6K_CODEC_LIMITS.MAX_FILE_BYTES
const DEFAULT_TIER_CAPS_KB = Object.freeze({
  classic: 6,
  ultra: 16,
  blueprint: 160,
  ntc: 1536,
  'ntc-4k': 4608,
});

const EXT_PRIORITY = Object.freeze({
  '.png': 50,
  '.tif': 40,
  '.tiff': 40,
  '.tga': 35,
  '.webp': 25,
  '.jpg': 20,
  '.jpeg': 20,
  '.bmp': 10,
});

export class ImportValidationError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'ImportValidationError';
    this.details = details;
  }
}

/**
 * Sanitize an arbitrary folder or asset name into a safe lowercase `.s6k` slug.
 */
export function sanitizeSlug(rawName) {
  if (typeof rawName !== 'string' || !rawName.trim()) {
    return 'custom_material';
  }
  const base = path.basename(rawName.trim());
  const ext = path.extname(base).toLowerCase();
  const stem = (SUPPORTED_IMAGE_EXTS.has(ext) || ext === '.s6k')
    ? base.slice(0, base.length - ext.length)
    : base;
  const cleaned = stem
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64)
    .replace(/_+$/g, '');
  return cleaned || 'custom_material';
}

/**
 * Tokenize a filename stem on separators and camelCase / alphanumeric boundaries.
 * Examples:
 *   "Bricks051_4K-JPG_NormalGL" -> ["bricks", "051", "4k", "jpg", "normal", "gl"]
 *   "Mat_BaseColor"             -> ["mat", "base", "color"]
 *   "seaside_rock_nor_gl_4k"    -> ["seaside", "rock", "nor", "gl", "4k"]
 *   "Mat_OcclusionRoughnessMetallic" -> ["mat", "occlusion", "roughness", "metallic"]
 */
function tokenizeStem(filePath) {
  const ext = path.extname(filePath);
  const stem = path.basename(filePath, ext);
  const splitCamel = stem
    .replace(/OpenGL/gi, '_opengl_')
    .replace(/DirectX/gi, '_directx_')
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/(normal|nor|nrm)(gl|dx)\b/gi, '$1_$2')
    .replace(/(base)(color|colour)\b/gi, '$1_$2')
    .replace(/(ambient)(occlusion)\b/gi, '$1_$2');
  const rawTokens = splitCamel
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return { stem, ext: ext.toLowerCase(), tokens: rawTokens, joined: rawTokens.join('_') };
}

function resolutionScore(tokens) {
  for (const tok of tokens) {
    if (tok === '8k' || tok === '8192') return 40;
    if (tok === '4k' || tok === '4096') return 30;
    if (tok === '2k' || tok === '2048') return 20;
    if (tok === '1k' || tok === '1024') return 10;
  }
  return 15;
}

const IGNORE_NON_MAP_TOKENS = new Set([
  'preview', 'thumb', 'thumbnail', 'render', 'sphere', 'contact', 'sheet', 'icon', 'swatch',
]);

const TRAILING_META_TOKENS = new Set([
  'jpg', 'jpeg', 'png', 'webp', 'tga', 'tif', 'tiff', 'bmp', 'exr',
  'srgb', 'lin', 'linear', 'raw', '8bit', '16bit', '32bit',
  'map', 'tex', 'texture', 'image', 'img', 'baked', 'final',
]);

function isTrailingMetaToken(tok) {
  if (TRAILING_META_TOKENS.has(tok)) return true;
  if (/^\d+k$/.test(tok)) return true;           // 1k, 2k, 4k, 8k
  if (/^(512|1024|2048|4096|8192)$/.test(tok)) return true;
  if (/^lod\d+$/.test(tok)) return true;         // lod0, lod1
  if (/^v\d+$/.test(tok)) return true;           // v1, v2
  if (/^u\d+$/.test(tok)) return true;           // u1
  if (/^\d{4}$/.test(tok)) return true;          // 1001 UDIM
  return false;
}

// Ordered pattern table matched against token spans; right-most suffix alignment breaks prefix
// collisions like `metal_plate_diff_4k.jpg` (albedo) or `rough_plaster_nor_gl_4k.jpg` (normal).
const PBR_PATTERNS = [
  // Packed ARM / ORM / RMA / MRA / glTF Metallic-Roughness (checked with higher specificity than single channels)
  { seq: ['occlusion', 'roughness', 'metallic'], slot: 'arm', specificity: 112, convention: 'arm' },
  { seq: ['occlusion', 'roughness', 'metalness'], slot: 'arm', specificity: 112, convention: 'arm' },
  { seq: ['ao', 'roughness', 'metallic'], slot: 'arm', specificity: 112, convention: 'arm' },
  { seq: ['ao', 'rough', 'metal'], slot: 'arm', specificity: 110, convention: 'arm' },
  { seq: ['roughness', 'metallic', 'occlusion'], slot: 'arm', specificity: 112, convention: 'rma' },
  { seq: ['roughness', 'metalness', 'occlusion'], slot: 'arm', specificity: 112, convention: 'rma' },
  { seq: ['roughness', 'metallic', 'ao'], slot: 'arm', specificity: 112, convention: 'rma' },
  { seq: ['roughness', 'metalness', 'ao'], slot: 'arm', specificity: 112, convention: 'rma' },
  { seq: ['metallic', 'roughness', 'occlusion'], slot: 'arm', specificity: 112, convention: 'mra' },
  { seq: ['metalness', 'roughness', 'occlusion'], slot: 'arm', specificity: 112, convention: 'mra' },
  { seq: ['metallic', 'roughness', 'ao'], slot: 'arm', specificity: 112, convention: 'mra' },
  { seq: ['metalness', 'roughness', 'ao'], slot: 'arm', specificity: 112, convention: 'mra' },
  { seq: ['metallic', 'roughness'], slot: 'arm', specificity: 108, convention: 'gltf-mr' },
  { seq: ['metalness', 'roughness'], slot: 'arm', specificity: 108, convention: 'gltf-mr' },
  { seq: ['metallicroughness'], slot: 'arm', specificity: 108, convention: 'gltf-mr' },
  { seq: ['metalnessroughness'], slot: 'arm', specificity: 108, convention: 'gltf-mr' },
  { seq: ['roughness', 'metallic'], slot: 'arm', specificity: 106, convention: 'gltf-mr' },
  { seq: ['roughness', 'metalness'], slot: 'arm', specificity: 106, convention: 'gltf-mr' },
  { seq: ['roughnessmetallic'], slot: 'arm', specificity: 106, convention: 'gltf-mr' },
  { seq: ['roughnessmetalness'], slot: 'arm', specificity: 106, convention: 'gltf-mr' },
  { seq: ['metal', 'rough'], slot: 'arm', specificity: 104, convention: 'gltf-mr' },
  { seq: ['metalrough'], slot: 'arm', specificity: 104, convention: 'gltf-mr' },
  { seq: ['rough', 'metal'], slot: 'arm', specificity: 104, convention: 'gltf-mr' },
  { seq: ['roughmetal'], slot: 'arm', specificity: 104, convention: 'gltf-mr' },
  { seq: ['arm'], slot: 'arm', specificity: 105, convention: 'arm' },
  { seq: ['orm'], slot: 'arm', specificity: 105, convention: 'arm' },
  { seq: ['rma'], slot: 'arm', specificity: 102, convention: 'rma' },
  { seq: ['mra'], slot: 'arm', specificity: 102, convention: 'mra' },
  { seq: ['mr'], slot: 'arm', specificity: 84, convention: 'gltf-mr' },

  // Emissive (compound forms beat plain 'color')
  { seq: ['emissive', 'color'], slot: 'emissive', specificity: 105 },
  { seq: ['emissive', 'colour'], slot: 'emissive', specificity: 105 },
  { seq: ['emission', 'color'], slot: 'emissive', specificity: 105 },
  { seq: ['emissive'], slot: 'emissive', specificity: 100 },
  { seq: ['emission'], slot: 'emissive', specificity: 98 },
  { seq: ['emit'], slot: 'emissive', specificity: 96 },
  { seq: ['selfillum'], slot: 'emissive', specificity: 95 },
  { seq: ['glow'], slot: 'emissive', specificity: 85 },

  // Opacity / Alpha / Cutout
  { seq: ['opacity'], slot: 'opacity', specificity: 100 },
  { seq: ['alpha'], slot: 'opacity', specificity: 98 },
  { seq: ['cutout'], slot: 'opacity', specificity: 96 },
  { seq: ['transparency'], slot: 'opacity', specificity: 92 },
  { seq: ['transp'], slot: 'opacity', specificity: 88 },
  { seq: ['mask'], slot: 'opacity', specificity: 75 },

  // Normal (OpenGL > Generic > DirectX)
  { seq: ['normal', 'opengl'], slot: 'normal', specificity: 108, normalConvention: 'gl' },
  { seq: ['normal', 'gl'], slot: 'normal', specificity: 108, normalConvention: 'gl' },
  { seq: ['nor', 'gl'], slot: 'normal', specificity: 108, normalConvention: 'gl' },
  { seq: ['nrm', 'gl'], slot: 'normal', specificity: 106, normalConvention: 'gl' },
  { seq: ['norm', 'gl'], slot: 'normal', specificity: 106, normalConvention: 'gl' },
  { seq: ['normalmap'], slot: 'normal', specificity: 96, normalConvention: 'unknown' },
  { seq: ['normal'], slot: 'normal', specificity: 95, normalConvention: 'unknown' },
  { seq: ['nrm'], slot: 'normal', specificity: 94, normalConvention: 'unknown' },
  { seq: ['norm'], slot: 'normal', specificity: 92, normalConvention: 'unknown' },
  { seq: ['nor'], slot: 'normal', specificity: 92, normalConvention: 'unknown' },
  { seq: ['normal', 'directx'], slot: 'normal', specificity: 88, normalConvention: 'dx' },
  { seq: ['normal', 'dx'], slot: 'normal', specificity: 88, normalConvention: 'dx' },
  { seq: ['nor', 'dx'], slot: 'normal', specificity: 88, normalConvention: 'dx' },
  { seq: ['nrm', 'dx'], slot: 'normal', specificity: 86, normalConvention: 'dx' },
  { seq: ['norm', 'dx'], slot: 'normal', specificity: 86, normalConvention: 'dx' },

  // Height / Displacement / Bump
  { seq: ['displacement'], slot: 'height', specificity: 98 },
  { seq: ['heightmap'], slot: 'height', specificity: 98 },
  { seq: ['height'], slot: 'height', specificity: 96 },
  { seq: ['disp'], slot: 'height', specificity: 94 },
  { seq: ['bump'], slot: 'height', specificity: 82 },

  // Roughness
  { seq: ['roughness'], slot: 'roughness', specificity: 100 },
  { seq: ['rough'], slot: 'roughness', specificity: 94 },
  { seq: ['rgh'], slot: 'roughness', specificity: 90 },

  // Ambient Occlusion
  { seq: ['ambient', 'occlusion'], slot: 'ao', specificity: 104 },
  { seq: ['ambientocclusion'], slot: 'ao', specificity: 104 },
  { seq: ['occlusion'], slot: 'ao', specificity: 98 },
  { seq: ['ao'], slot: 'ao', specificity: 96 },
  { seq: ['occ'], slot: 'ao', specificity: 90 },
  { seq: ['cavity'], slot: 'ao', specificity: 70 },

  // Metallic
  { seq: ['metallic'], slot: 'metallic', specificity: 100 },
  { seq: ['metalness'], slot: 'metallic', specificity: 100 },
  { seq: ['metal'], slot: 'metallic', specificity: 90 },
  { seq: ['met'], slot: 'metallic', specificity: 82 },

  // Albedo / Diffuse / BaseColor / Color
  { seq: ['base', 'color'], slot: 'albedo', specificity: 104 },
  { seq: ['base', 'colour'], slot: 'albedo', specificity: 104 },
  { seq: ['basecolor'], slot: 'albedo', specificity: 104 },
  { seq: ['basecolour'], slot: 'albedo', specificity: 104 },
  { seq: ['albedo'], slot: 'albedo', specificity: 102 },
  { seq: ['diffuse'], slot: 'albedo', specificity: 100 },
  { seq: ['diff'], slot: 'albedo', specificity: 98 },
  { seq: ['color'], slot: 'albedo', specificity: 90 },
  { seq: ['colour'], slot: 'albedo', specificity: 90 },
  { seq: ['col'], slot: 'albedo', specificity: 86 },
  { seq: ['bc'], slot: 'albedo', specificity: 82 },
];

/**
 * Classify a single image file into a PBR map slot using suffix-anchored token matching.
 * Returns null if the filename is a preview/thumbnail or does not end in a recognized PBR map token.
 */
function classifyPbrFile(filePath) {
  const { ext, tokens } = tokenizeStem(filePath);
  if (!SUPPORTED_IMAGE_EXTS.has(ext) || tokens.length === 0) return null;
  if (tokens.some((t) => IGNORE_NON_MAP_TOKENS.has(t))) return null;

  // Strip trailing resolution / format / LOD metadata tokens to find the map-type suffix position
  let coreEnd = tokens.length - 1;
  while (coreEnd > 0 && isTrailingMetaToken(tokens[coreEnd])) {
    coreEnd--;
  }

  let best = null;
  for (const pat of PBR_PATTERNS) {
    const plen = pat.seq.length;
    const startIdx = coreEnd - plen + 1;
    if (startIdx < 0) continue;
    let matchesAtCoreEnd = true;
    for (let j = 0; j < plen; j++) {
      if (tokens[startIdx + j] !== pat.seq[j]) { matchesAtCoreEnd = false; break; }
    }
    if (!matchesAtCoreEnd) continue;
    const rank = pat.specificity * 10 + plen * 5;
    if (!best || rank > best.rank) {
      best = { pat, rank, startIdx };
    }
  }

  if (!best) return null;

  // Extract material prefix tokens preceding the matched PBR map suffix (stripping format/res metadata tokens
  // such as `4k`, `jpg`, `png`, `lod0` that appear before the suffix in AmbientCG/Megascans/Substance names).
  let prefixEnd = best.startIdx;
  while (prefixEnd > 0 && isTrailingMetaToken(tokens[prefixEnd - 1])) {
    prefixEnd--;
  }
  const materialPrefix = tokens.slice(0, prefixEnd).join('_');

  const resBonus = resolutionScore(tokens);
  const extBonus = EXT_PRIORITY[ext] ?? 0;
  return {
    slot: best.pat.slot,
    specificity: best.pat.specificity,
    score: best.pat.specificity * 10 + resBonus * 5 + extBonus,
    materialPrefix,
    ...(best.pat.normalConvention ? { normalConvention: best.pat.normalConvention } : null),
    ...(best.pat.convention ? { convention: best.pat.convention } : null),
  };
}

/**
 * Discover PBR texture maps from a folder path (or array of file paths) with optional explicit overrides.
 *
 * @param {string | string[] | null | undefined} inputDirOrFiles
 * @param {Partial<Record<'albedo'|'normal'|'arm'|'roughness'|'ao'|'metallic'|'height'|'opacity'|'emissive', string>>} [explicitMaps]
 */
export function discoverPbrMaps(inputDirOrFiles, explicitMaps = {}) {
  let scannedFiles = [];
  let sourceDir = null;

  if (Array.isArray(inputDirOrFiles)) {
    scannedFiles = inputDirOrFiles.map((f) => String(f)).sort();
  } else if (typeof inputDirOrFiles === 'string' && inputDirOrFiles.trim()) {
    sourceDir = path.resolve(inputDirOrFiles);
    if (!existsSync(sourceDir)) {
      throw new ImportValidationError(`Input directory does not exist: ${sourceDir}`, { inputDir: sourceDir });
    }
    const st = statSync(sourceDir);
    if (!st.isDirectory()) {
      throw new ImportValidationError(
        `--input must be a directory containing PBR images (got file: ${sourceDir}). Pass individual maps with --albedo / --normal instead.`,
        { inputDir: sourceDir },
      );
    }
    scannedFiles = readdirSync(sourceDir, { withFileTypes: true })
      .filter((d) => d.isFile() && !d.name.startsWith('.'))
      .map((d) => path.join(sourceDir, d.name))
      .filter((p) => SUPPORTED_IMAGE_EXTS.has(path.extname(p).toLowerCase()))
      .sort();
  }

  const candidatesBySlot = {
    albedo: [],
    normal: [],
    arm: [],
    roughness: [],
    ao: [],
    metallic: [],
    height: [],
    opacity: [],
    emissive: [],
  };
  const unmatchedFiles = [];

  for (const filePath of scannedFiles) {
    const cls = classifyPbrFile(filePath);
    if (!cls) {
      unmatchedFiles.push(filePath);
      continue;
    }
    candidatesBySlot[cls.slot].push({ path: filePath, ...cls });
  }

  const maps = {
    albedo: null,
    normal: null,
    arm: null,
    roughness: null,
    ao: null,
    metallic: null,
    height: null,
    opacity: null,
    emissive: null,
  };
  const chosenMetaBySlot = {};
  let detectedNormalConvention = 'unknown';
  let detectedArmConvention = 'none';

  for (const slot of Object.keys(candidatesBySlot)) {
    const list = candidatesBySlot[slot];
    if (list.length === 0) continue;
    list.sort((a, b) => (b.score - a.score) || a.path.localeCompare(b.path));
    maps[slot] = list[0].path;
    chosenMetaBySlot[slot] = list[0];
    if (slot === 'normal' && list[0].normalConvention) {
      detectedNormalConvention = list[0].normalConvention;
    }
    if (slot === 'arm' && list[0].convention) {
      detectedArmConvention = list[0].convention;
    }
  }

  // Apply explicit overrides
  const explicitSlots = new Set();
  for (const slot of Object.keys(maps)) {
    const val = explicitMaps?.[slot];
    if (typeof val === 'string' && val.trim()) {
      const resolved = path.resolve(val.trim());
      maps[slot] = resolved;
      explicitSlots.add(slot);
      if (slot === 'normal') {
        const cls = classifyPbrFile(resolved);
        detectedNormalConvention = cls?.normalConvention ?? 'unknown';
      }
      if (slot === 'arm') {
        const cls = classifyPbrFile(resolved);
        detectedArmConvention = cls?.convention ?? 'arm';
      }
    }
  }

  // Determine ARM source mode:
  // - If explicit --arm was provided: use it (repacking automatically if gltf-mr / rma / mra, or combining explicit --ao).
  // - Else if explicit --roughness or --metallic was provided: synthesize packed ARM from separate channels.
  // - Else if an auto-discovered packed ARM/ORM/RMA/MRA/glTF-metallicRoughness exists: use it (repacking when convention != 'arm',
  //   and combining separate AO map when convention === 'gltf-mr' or explicit --ao is provided).
  // - Else if any separate channel (roughness/ao/metallic) exists: synthesize packed ARM from separate channels.
  // - Else: synthesize neutral default ARM (AO=255, Roughness=128, Metallic=0).
  const hasExplicitRM = explicitSlots.has('roughness') || explicitSlots.has('metallic');
  const hasAnySeparateArm = Boolean(maps.roughness || maps.ao || maps.metallic);
  let armMode;
  if (explicitSlots.has('arm')) {
    if (detectedArmConvention === 'gltf-mr') armMode = 'repack-gltf-mr';
    else if (detectedArmConvention === 'rma') armMode = 'repack-rma';
    else if (detectedArmConvention === 'mra') armMode = 'repack-mra';
    else if (explicitSlots.has('ao')) armMode = 'repack-arm-ao';
    else armMode = 'packed';
  } else if (hasExplicitRM) {
    armMode = 'synthesize-separate';
  } else if (maps.arm) {
    if (detectedArmConvention === 'gltf-mr') armMode = 'repack-gltf-mr';
    else if (detectedArmConvention === 'rma') armMode = 'repack-rma';
    else if (detectedArmConvention === 'mra') armMode = 'repack-mra';
    else if (explicitSlots.has('ao')) armMode = 'repack-arm-ao';
    else armMode = 'packed';
  } else if (hasAnySeparateArm) {
    armMode = 'synthesize-separate';
  } else {
    armMode = 'synthesize-default';
  }

  // D9: Guard against silently mixing auto-discovered maps from two different materials in one folder.
  // Only inspect auto-discovered active maps (explicit CLI overrides intentionally bypass this check).
  const activeSlotsForPrefix = ['albedo', 'normal', 'opacity', 'emissive'];
  if (armMode === 'packed' || armMode === 'repack-rma' || armMode === 'repack-mra' || armMode === 'repack-arm-ao') {
    activeSlotsForPrefix.push('arm');
  } else if (armMode === 'repack-gltf-mr') {
    activeSlotsForPrefix.push('arm');
    if (maps.ao) activeSlotsForPrefix.push('ao');
  } else if (armMode === 'synthesize-separate') {
    activeSlotsForPrefix.push('ao', 'roughness', 'metallic');
  }

  const prefixGroups = new Map(); // prefix -> [{ slot, file }]
  for (const slot of activeSlotsForPrefix) {
    if (explicitSlots.has(slot) || !maps[slot]) continue;
    const prefix = chosenMetaBySlot[slot]?.materialPrefix ?? '';
    if (!prefix) continue;
    if (!prefixGroups.has(prefix)) prefixGroups.set(prefix, []);
    prefixGroups.get(prefix).push({ slot, file: path.basename(maps[slot]), path: maps[slot] });
  }
  if (prefixGroups.size > 1) {
    const conflicts = [...prefixGroups.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([prefix, entries]) => ({ prefix, entries }));
    const summaryLines = conflicts.map(
      ({ prefix, entries }) => `  - prefix "${prefix}": ${entries.map((e) => `${e.slot}=${e.file}`).join(', ')}`,
    );
    throw new ImportValidationError(
      `Conflicting material prefixes detected in folder — refusing to mix maps from different materials:\n`
      + `${summaryLines.join('\n')}\n`
      + 'How to fix: place one material per folder, or pass explicit map overrides (--albedo, --normal, --arm / --roughness, etc.).',
      {
        code: 'MIXED_MATERIAL_PREFIXES',
        prefixes: conflicts.map((c) => c.prefix),
        conflicts,
      },
    );
  }

  return {
    sourceDir,
    scannedFiles,
    unmatchedFiles,
    maps,
    candidatesBySlot,
    explicitSlots: [...explicitSlots],
    detectedNormalConvention,
    detectedArmConvention,
    armMode,
  };
}

/**
 * Resolve requested tier + optional KB budget to a concrete Synth-6K tier.
 * `auto` rules:
 *   - `< 256 KB`   -> `blueprint`
 *   - `<= 1536 KB` -> `ntc`
 *   - `> 1536 KB`  -> `ntc-4k`
 *   - (no budget)  -> `ntc`
 */
export function resolveTier(tierArg = 'ntc', budgetKb = null) {
  const tier = String(tierArg || 'ntc').trim().toLowerCase();
  if (!VALID_TIERS.includes(tier)) {
    throw new ImportValidationError(
      `Invalid --tier "${tierArg}". Expected one of: ${VALID_TIERS.join(', ')}.`,
      { tier: tierArg },
    );
  }
  if (budgetKb !== null && budgetKb !== undefined) {
    if (typeof budgetKb !== 'number' || !Number.isFinite(budgetKb) || budgetKb <= 0) {
      throw new ImportValidationError(
        `Invalid --budget-kb "${budgetKb}". Must be a positive finite number.`,
        { budgetKb },
      );
    }
    if (budgetKb > MAX_CONTAINER_KB) {
      throw new ImportValidationError(
        `--budget-kb ${budgetKb} exceeds the 16 MiB (${MAX_CONTAINER_KB} KiB) S6K2 container limit.`,
        { budgetKb, maxContainerKb: MAX_CONTAINER_KB },
      );
    }
  }
  if (tier !== 'auto') return tier;
  if (budgetKb === null || budgetKb === undefined) return 'ntc';
  if (budgetKb < 256) return 'blueprint';
  if (budgetKb <= 1536) return 'ntc';
  return 'ntc-4k';
}

function buildUsageSnippet({ slug, outputFile, tier, hasOpacity, hasEmissive }) {
  const relPath = path.basename(outputFile);
  const bakeSize = tier === 'ntc-4k' ? 4096 : 1024;
  const modeLine = tier === 'ntc-4k' ? "  mode: 'tiled',\n" : '';
  const extraComment = (hasOpacity || hasEmissive)
    ? ` // auto-detects ${[hasOpacity && 'cutout opacity', hasEmissive && 'HDR emissive'].filter(Boolean).join(' + ')}`
    : '';
  return [
    "import { createGelatinSynth6k } from 'synth-6k';",
    "import { decodeS6kAsync } from 'synth-6k/worker';",
    '',
    `const bytes = new Uint8Array(await (await fetch('./${relPath}')).arrayBuffer());`,
    'const decoded = await decodeS6kAsync(bytes);',
    'const s6k = createGelatinSynth6k(renderer); // GPUDevice or Gelatin renderer',
    'const mat = await s6k.bakeGelatinMaterial(decoded, {',
    `  size: ${bakeSize},`,
    `${modeLine}  format: 'auto', // bc7-rgba-unorm -> astc-4x4-unorm -> rgba8unorm`,
    `  includeHeight: true,${extraComment}`,
    '});',
    `// Use mat.materialProps directly with Gelatin Material or bind mat.baseColorTexture / mat.normalTexture (${slug})`,
  ].join('\n');
}

/**
 * Resolve the complete, self-contained import plan (pure function — performs zero disk writes or training).
 */
export function resolveImportPlan(options = {}) {
  const cwd = options.cwd ? path.resolve(options.cwd) : process.cwd();
  const repoRoot = options.repoRoot ? path.resolve(options.repoRoot) : REPO_ROOT;
  const border = String(options.border || 'wrap').trim().toLowerCase();
  if (!VALID_BORDERS.includes(border)) {
    throw new ImportValidationError(
      `Invalid --border "${options.border}". Expected "wrap" or "clamp".`,
      { border: options.border },
    );
  }
  const ncaMode = String(options.mode || 'fast').trim().toLowerCase();
  if (!VALID_NCA_MODES.includes(ncaMode)) {
    throw new ImportValidationError(
      `Invalid --mode "${options.mode}". Expected "fast" or "quality".`,
      { mode: options.mode },
    );
  }

  const budgetKb = (options.budgetKb !== null && options.budgetKb !== undefined && options.budgetKb !== '')
    ? Number(options.budgetKb)
    : null;
  const requestedTier = String(options.tier || 'ntc').trim().toLowerCase();
  const resolvedTier = resolveTier(requestedTier, budgetKb);

  const explicitMaps = {
    albedo: options.albedo,
    normal: options.normal,
    arm: options.arm,
    roughness: options.roughness,
    ao: options.ao,
    metallic: options.metallic,
    height: options.height,
    opacity: options.opacity,
    emissive: options.emissive,
  };

  const hasAnyExplicit = Object.values(explicitMaps).some((v) => typeof v === 'string' && v.trim());
  const hasInput = Array.isArray(options.inputFiles)
    ? options.inputFiles.length > 0
    : Boolean(typeof options.input === 'string' && options.input.trim());

  if (!hasInput && !hasAnyExplicit) {
    throw new ImportValidationError(
      'No PBR source provided. Pass --input <folder> or explicit map flags (--albedo <file> --normal <file> ...).',
      { missing: ['input'] },
    );
  }

  const discovery = discoverPbrMaps(
    Array.isArray(options.inputFiles) ? options.inputFiles : options.input,
    explicitMaps,
  );

  // Verify explicit files exist when running against real filesystem paths (unless skipFileExistsCheck is set)
  if (!options.skipFileExistsCheck) {
    for (const slot of discovery.explicitSlots) {
      const p = discovery.maps[slot];
      if (!existsSync(p)) {
        throw new ImportValidationError(
          `Explicit --${slot} file not found: ${p}`,
          { slot, path: p },
        );
      }
    }
  }

  // Actionable error when required albedo or normal map is missing
  const missingRequired = [];
  if (!discovery.maps.albedo) missingRequired.push('albedo');
  if (!discovery.maps.normal) missingRequired.push('normal');
  if (missingRequired.length > 0) {
    const foundNames = discovery.scannedFiles.map((f) => path.basename(f));
    const foundSummary = foundNames.length > 0
      ? `Found image files: ${foundNames.join(', ')}`
      : (discovery.sourceDir ? `No supported image files (${[...SUPPORTED_IMAGE_EXTS].join(', ')}) found in ${discovery.sourceDir}.` : 'No folder scanned.');
    const hints = [];
    if (missingRequired.includes('albedo')) {
      hints.push('  - Supply --albedo <path> or name your color map with _diff / _albedo / _basecolor / _color');
    }
    if (missingRequired.includes('normal')) {
      hints.push('  - Supply --normal <path> or name your normal map with _nor_gl / _normal / _nrm / _nor_dx');
    }
    throw new ImportValidationError(
      `Missing required PBR map(s): ${missingRequired.join(', ')}.\n${foundSummary}\nHow to fix:\n${hints.join('\n')}`,
      { missing: missingRequired, scannedFiles: discovery.scannedFiles },
    );
  }

  const rawSlugSource = options.name
    || (discovery.sourceDir ? path.basename(discovery.sourceDir) : path.basename(discovery.maps.albedo));
  const slug = sanitizeSlug(rawSlugSource);

  // Resolve output path
  let outputFile;
  if (typeof options.out === 'string' && options.out.trim()) {
    const resolvedOut = path.resolve(cwd, options.out.trim());
    if (resolvedOut.toLowerCase().endsWith('.s6k')) {
      outputFile = resolvedOut;
    } else {
      outputFile = path.join(resolvedOut, `${slug}.s6k`);
    }
  } else {
    outputFile = path.join(cwd, `${slug}.s6k`);
  }

  // Normal convention & DX -> GL green-channel flip
  let needsNormalFlipY = false;
  let normalFlipReason = null;
  if (options.normalDx === true) {
    needsNormalFlipY = true;
    normalFlipReason = '--normal-dx flag requested DirectX->OpenGL green-channel flip';
  } else if (options.normalDx === false) {
    needsNormalFlipY = false;
  } else if (discovery.detectedNormalConvention === 'dx') {
    needsNormalFlipY = true;
    normalFlipReason = 'auto-detected DirectX normal map (_nor_dx / NormalDX); flipping Y channel to OpenGL';
  }

  const needsArmSynthesis = discovery.armMode !== 'packed';
  const workDir = options.workDir || `<temp>/s6k-import-${slug}`;
  const rawDir = path.join(workDir, 'raw');
  const packStageDir = path.join(workDir, 'packed');

  const synthNorFilename = `${slug}_nor_gl.png`;
  const synthArmFilename = `${slug}_arm.png`;

  const manifestFiles = {
    diff: { name: discovery.maps.albedo },
    nor: { name: needsNormalFlipY ? synthNorFilename : discovery.maps.normal },
    arm: { name: needsArmSynthesis ? synthArmFilename : discovery.maps.arm },
  };
  if (discovery.maps.opacity) {
    manifestFiles.opacity = { name: discovery.maps.opacity };
  }
  if (discovery.maps.emissive) {
    manifestFiles.emit = { name: discovery.maps.emissive };
  }
  if (discovery.maps.height) {
    manifestFiles.height = { name: discovery.maps.height };
  }

  const manifest = {
    name: `Synth-6K Custom Import (${slug})`,
    count: 1,
    materials: [
      {
        id: slug,
        source: 'local:custom-import',
        license: 'user-supplied',
        suite: 'custom',
        category: 'custom',
        label: slug,
        borderMode: border,
        files: manifestFiles,
      },
    ],
  };

  const warnings = [];
  const notes = [];
  let armChannels = null;
  if (discovery.armMode === 'synthesize-default') {
    warnings.push(
      'No ARM, Roughness, AO, or Metallic map found; synthesizing neutral ARM (AO=1.0, Roughness=0.5, Metallic=0.0).',
    );
    armChannels = {
      convention: 'default',
      rAo: 'default:255',
      gRoughness: 'default:128',
      bMetallic: 'default:0',
    };
  } else if (discovery.armMode === 'synthesize-separate') {
    const srcParts = [
      `R=AO(${discovery.maps.ao ? path.basename(discovery.maps.ao) : 'default 1.0'})`,
      `G=Roughness(${discovery.maps.roughness ? path.basename(discovery.maps.roughness) : 'default 0.5'})`,
      `B=Metallic(${discovery.maps.metallic ? path.basename(discovery.maps.metallic) : 'default 0.0'})`,
    ];
    notes.push(`Synthesizing packed ARM map: ${srcParts.join(', ')}`);
    armChannels = {
      convention: 'separate',
      aoPath: discovery.maps.ao || null,
      rAo: discovery.maps.ao || 'default:255',
      gRoughness: discovery.maps.roughness || 'default:128',
      bMetallic: discovery.maps.metallic || 'default:0',
    };
  } else if (discovery.armMode === 'repack-gltf-mr') {
    const srcName = path.basename(discovery.maps.arm);
    const aoLabel = discovery.maps.ao ? path.basename(discovery.maps.ao) : 'default 1.0';
    notes.push(`Repacking glTF metallicRoughness (${srcName}) into ARM: R=AO(${aoLabel}), G=Roughness(${srcName}#G), B=Metallic(${srcName}#B)`);
    armChannels = {
      convention: 'gltf-mr',
      packedSrc: discovery.maps.arm,
      aoPath: discovery.maps.ao || null,
      rAo: discovery.maps.ao || 'default:255',
      gRoughness: `${discovery.maps.arm}#G`,
      bMetallic: `${discovery.maps.arm}#B`,
    };
  } else if (discovery.armMode === 'repack-rma') {
    const srcName = path.basename(discovery.maps.arm);
    const hasExplicitAo = discovery.explicitSlots.includes('ao') && Boolean(discovery.maps.ao);
    notes.push(`Swizzling RMA (${srcName}) -> ARM: R=AO(${hasExplicitAo ? path.basename(discovery.maps.ao) : `${srcName}#B`}), G=Roughness(${srcName}#R), B=Metallic(${srcName}#G)`);
    armChannels = {
      convention: 'rma',
      packedSrc: discovery.maps.arm,
      aoPath: hasExplicitAo ? discovery.maps.ao : null,
      rAo: hasExplicitAo ? discovery.maps.ao : `${discovery.maps.arm}#B`,
      gRoughness: `${discovery.maps.arm}#R`,
      bMetallic: `${discovery.maps.arm}#G`,
    };
  } else if (discovery.armMode === 'repack-mra') {
    const srcName = path.basename(discovery.maps.arm);
    const hasExplicitAo = discovery.explicitSlots.includes('ao') && Boolean(discovery.maps.ao);
    notes.push(`Swizzling MRA (${srcName}) -> ARM: R=AO(${hasExplicitAo ? path.basename(discovery.maps.ao) : `${srcName}#B`}), G=Roughness(${srcName}#G), B=Metallic(${srcName}#R)`);
    armChannels = {
      convention: 'mra',
      packedSrc: discovery.maps.arm,
      aoPath: hasExplicitAo ? discovery.maps.ao : null,
      rAo: hasExplicitAo ? discovery.maps.ao : `${discovery.maps.arm}#B`,
      gRoughness: `${discovery.maps.arm}#G`,
      bMetallic: `${discovery.maps.arm}#R`,
    };
  } else if (discovery.armMode === 'repack-arm-ao') {
    const srcName = path.basename(discovery.maps.arm);
    notes.push(`Combining explicit AO (${path.basename(discovery.maps.ao)}) with packed ARM (${srcName}#G,#B)`);
    armChannels = {
      convention: 'arm-ao',
      packedSrc: discovery.maps.arm,
      aoPath: discovery.maps.ao || null,
      rAo: discovery.maps.ao,
      gRoughness: `${discovery.maps.arm}#G`,
      bMetallic: `${discovery.maps.arm}#B`,
    };
  }
  if (needsNormalFlipY && normalFlipReason) {
    notes.push(normalFlipReason);
  }
  const isNcaTier = resolvedTier === 'classic' || resolvedTier === 'ultra';
  const explicitHeight = Boolean(discovery.maps.height && !isNcaTier);
  if (discovery.maps.height) {
    if (isNcaTier) {
      notes.push(
        `Detected height/displacement map (${path.basename(discovery.maps.height)}); Tier 1 ${resolvedTier} integrates Frankot-Chellappa height from Normal + AO (authored height is used by blueprint/ntc/ntc-4k).`,
      );
    } else {
      notes.push(
        `Using authored height/displacement map (${path.basename(discovery.maps.height)}) in manifest for full-resolution training (explicitHeight=true).`,
      );
    }
  }
  if (isNcaTier && border === 'clamp') {
    warnings.push(
      `Tier 1 (${resolvedTier}) is periodic stochastic synthesis and does not support non-tiling --border clamp; consider --tier blueprint or --tier ntc.`,
    );
  }
  if (isNcaTier && budgetKb !== null) {
    warnings.push(
      `--budget-kb (${budgetKb} KiB) is ignored by Tier 1 ${resolvedTier} (fixed ~${DEFAULT_TIER_CAPS_KB[resolvedTier]} KiB NCA profile).`,
    );
  }

  const pythonExe = options.pythonExe || process.env.S6K_PYTHON || process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const trainerScript = path.join(repoRoot, 'tools', isNcaTier ? 's6k-train-nca.py' : 's6k-train-ntc.py');
  const packerScript = path.join(repoRoot, 'tools', 's6k-pack-nca.mjs');
  const effectiveCapKb = isNcaTier
    ? DEFAULT_TIER_CAPS_KB[resolvedTier]
    : (budgetKb !== null ? budgetKb : DEFAULT_TIER_CAPS_KB[resolvedTier]);
  const effectiveCapBytes = Math.round(effectiveCapKb * 1024);

  const trainerArgs = isNcaTier
    ? [
        trainerScript,
        '--bench-dir', workDir,
        '--out-dir', rawDir,
        '--pack-dir', packStageDir,
        '--profile', resolvedTier,
        '--mode', ncaMode,
        '--suite', 'all',
        '--only', slug,
      ]
    : [
        trainerScript,
        '--bench-dir', workDir,
        '--out-dir', rawDir,
        '--pack-dir', packStageDir,
        '--profile', resolvedTier,
        '--suite', 'all',
        '--only', slug,
        ...(resolvedTier === 'ntc-4k' ? ['--train-4k'] : []),
        '--max-kb', String(effectiveCapKb),
        ...(budgetKb !== null
          ? ['--target-kb', String(Number((budgetKb * 0.85).toFixed(1)))]
          : []),
      ];

  const rawFile = path.join(rawDir, `${slug}.s6kraw`);
  const stagedS6kFile = path.join(packStageDir, `${slug}.s6k`);
  const packerArgs = [
    packerScript,
    '--in', rawFile,
    '--out', stagedS6kFile,
    '--profile', resolvedTier,
    ...(!isNcaTier ? ['--max-bytes', String(effectiveCapBytes)] : []),
  ];

  const usageSnippet = buildUsageSnippet({
    slug,
    outputFile,
    tier: resolvedTier,
    hasOpacity: Boolean(discovery.maps.opacity),
    hasEmissive: Boolean(discovery.maps.emissive),
  });

  return {
    slug,
    requestedTier,
    tier: resolvedTier,
    border,
    budgetKb,
    effectiveCapKb,
    effectiveCapBytes,
    explicitHeight,
    outputFile,
    sourceDir: discovery.sourceDir,
    maps: discovery.maps,
    armMode: discovery.armMode,
    detectedArmConvention: discovery.detectedArmConvention,
    detectedNormalConvention: discovery.detectedNormalConvention,
    preprocessing: {
      needsArmSynthesis,
      armOutputName: needsArmSynthesis ? synthArmFilename : null,
      armChannels: needsArmSynthesis ? armChannels : null,
      needsNormalFlipY,
      normalOutputName: needsNormalFlipY ? synthNorFilename : null,
      normalFlipReason,
    },
    manifest,
    commands: {
      trainer: { executable: pythonExe, args: trainerArgs },
      packer: { executable: 'node', args: packerArgs, invokedByTrainer: true },
    },
    warnings,
    notes,
    usageSnippet,
  };
}

const PYTHON_PREPROCESS_SCRIPT = `
import json, os, sys
import numpy as np
from PIL import Image

cfg = json.loads(sys.argv[1])

def _scale_16_to_u8(arr):
    return np.clip(np.rint(arr.astype(np.float32) * (255.0 / 65535.0)), 0.0, 255.0).astype(np.uint8)

def load_gray_u8(path, target_size=None):
    with Image.open(path) as im:
        if im.mode.startswith("I;16") or im.mode == "I":
            arr = np.asarray(im, dtype=np.float32)
            im = Image.fromarray(_scale_16_to_u8(arr), mode="L")
        elif im.mode == "F":
            arr = np.asarray(im, dtype=np.float32)
            if arr.size > 0 and float(arr.max()) <= 1.001 and float(arr.min()) >= -0.001:
                arr = arr * 255.0
            im = Image.fromarray(np.clip(np.rint(arr), 0.0, 255.0).astype(np.uint8), mode="L")
        else:
            raw = np.asarray(im)
            if raw.dtype in (np.uint16, np.int32):
                u8 = _scale_16_to_u8(raw)
                im = Image.fromarray(u8 if u8.ndim == 2 else u8[:, :, :3]).convert("L")
            else:
                im = im.convert("L")
        if target_size is not None and im.size != target_size:
            im = im.resize(target_size, Image.Resampling.BILINEAR)
        return np.asarray(im, dtype=np.uint8)

def load_rgb_u8(path, target_size=None):
    with Image.open(path) as im:
        if im.mode.startswith("I;16") or im.mode == "I":
            u8 = _scale_16_to_u8(np.asarray(im, dtype=np.float32))
            if u8.ndim == 2:
                u8 = np.repeat(u8[:, :, None], 3, axis=2)
            im = Image.fromarray(u8[:, :, :3], mode="RGB")
        elif im.mode == "F":
            arr = np.asarray(im, dtype=np.float32)
            if arr.size > 0 and float(arr.max()) <= 1.001 and float(arr.min()) >= -0.001:
                arr = arr * 255.0
            u8 = np.clip(np.rint(arr), 0.0, 255.0).astype(np.uint8)
            if u8.ndim == 2:
                u8 = np.repeat(u8[:, :, None], 3, axis=2)
            im = Image.fromarray(u8[:, :, :3], mode="RGB")
        else:
            raw = np.asarray(im)
            if raw.dtype in (np.uint16, np.int32):
                u8 = _scale_16_to_u8(raw)
                if u8.ndim == 2:
                    u8 = np.repeat(u8[:, :, None], 3, axis=2)
                im = Image.fromarray(u8[:, :, :3], mode="RGB")
            else:
                im = im.convert("RGB")
        if target_size is not None and im.size != target_size:
            im = im.resize(target_size, Image.Resampling.BILINEAR)
        return np.asarray(im, dtype=np.uint8)

if cfg.get("flipNormal"):
    src = cfg["flipNormal"]["src"]
    dst = cfg["flipNormal"]["dst"]
    arr = load_rgb_u8(src).copy()
    arr[:, :, 1] = 255 - arr[:, :, 1]
    Image.fromarray(arr, mode="RGB").save(dst, format="PNG")

if cfg.get("packArm"):
    spec = cfg["packArm"]
    conv = spec.get("convention", "separate")
    sizes = []
    for k in ("packedSrc", "ao", "roughness", "metallic"):
        if spec.get(k):
            with Image.open(spec[k]) as im:
                sizes.append(im.size)
    if sizes:
        w = max(s[0] for s in sizes)
        h = max(s[1] for s in sizes)
    else:
        with Image.open(spec["fallbackSizeSrc"]) as im:
            w, h = im.size
    sz = (w, h)
    if conv in ("gltf-mr", "rma", "mra", "arm-ao") and spec.get("packedSrc"):
        packed = load_rgb_u8(spec["packedSrc"], sz)
        if conv == "gltf-mr":
            r = load_gray_u8(spec["ao"], sz) if spec.get("ao") else np.full((h, w), 255, dtype=np.uint8)
            g = packed[:, :, 1]
            b = packed[:, :, 2]
        elif conv == "rma":
            r = load_gray_u8(spec["ao"], sz) if spec.get("ao") else packed[:, :, 2]
            g = packed[:, :, 0]
            b = packed[:, :, 1]
        elif conv == "mra":
            r = load_gray_u8(spec["ao"], sz) if spec.get("ao") else packed[:, :, 2]
            g = packed[:, :, 1]
            b = packed[:, :, 0]
        else:  # arm-ao (explicit --ao overriding R of packed ARM)
            r = load_gray_u8(spec["ao"], sz)
            g = packed[:, :, 1]
            b = packed[:, :, 2]
    else:
        r = load_gray_u8(spec["ao"], sz) if spec.get("ao") else np.full((h, w), 255, dtype=np.uint8)
        g = load_gray_u8(spec["roughness"], sz) if spec.get("roughness") else np.full((h, w), 128, dtype=np.uint8)
        b = load_gray_u8(spec["metallic"], sz) if spec.get("metallic") else np.full((h, w), 0, dtype=np.uint8)
    arm = np.stack([r, g, b], axis=-1)
    Image.fromarray(arm, mode="RGB").save(spec["dst"], format="PNG")
`;

function formatCmd(cmd) {
  const quote = (s) => (/[\s"'()]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);
  return [cmd.executable, ...cmd.args].map(quote).join(' ');
}

function formatBytes(bytes) {
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(2)} MiB (${bytes.toLocaleString('en-US')} B)`;
  return `${(bytes / 1024).toFixed(1)} KiB (${bytes.toLocaleString('en-US')} B)`;
}

const PYTHON_PREREQ_PROBE = `
import json, platform
info = {"python": platform.python_version(), "missing": [], "cudaAvailable": False, "torchVersion": None, "cudaDevice": None, "cv2Available": False}
for mod, pkg in (("PIL", "Pillow"), ("numpy", "numpy"), ("torch", "torch")):
    try:
        m = __import__(mod)
        if mod == "torch":
            info["torchVersion"] = getattr(m, "__version__", None)
            info["cudaAvailable"] = bool(m.cuda.is_available())
            if info["cudaAvailable"]:
                try:
                    info["cudaDevice"] = m.cuda.get_device_name(0)
                except Exception:
                    pass
    except Exception:
        info["missing"].append(pkg)
try:
    __import__("cv2")
    info["cv2Available"] = True
except Exception:
    info["cv2Available"] = False
print(json.dumps(info))
`;

/**
 * Probe Python + Pillow + NumPy + PyTorch + CUDA availability in one fast command.
 * Throws an actionable Error if Python/packages are missing or CUDA is unavailable without allowCpu.
 */
export function checkImportPrerequisites({
  pythonExe = process.env.S6K_PYTHON || process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
  allowCpu = false,
  runner = spawnSync,
} = {}) {
  const res = runner(pythonExe, ['-c', PYTHON_PREREQ_PROBE], { encoding: 'utf8' });
  if (res.error) {
    throw new ImportValidationError(
      `Python executable "${pythonExe}" could not be started (${res.error.message}). `
      + 'Install Python 3.10+ and run `pip install -r requirements.txt` (or set the PYTHON env var).',
      { code: 'MISSING_PYTHON', pythonExe, cause: res.error.message },
    );
  }
  if (res.status !== 0) {
    throw new ImportValidationError(
      `Python prerequisite probe failed via "${pythonExe}" (exit ${res.status}). `
      + `Ensure Python 3.10+ is installed and run \`pip install -r requirements.txt\`.\n${(res.stderr || res.stdout || '').trim()}`,
      { code: 'PYTHON_PROBE_FAILED', pythonExe, exitCode: res.status },
    );
  }

  let probe;
  try {
    const lines = String(res.stdout || '').trim().split(/\r?\n/).filter(Boolean);
    probe = JSON.parse(lines[lines.length - 1]);
  } catch (err) {
    throw new ImportValidationError(
      `Unable to parse prerequisite probe output from "${pythonExe}": ${err.message}. `
      + 'Run `pip install -r requirements.txt`.',
      { code: 'PYTHON_PROBE_INVALID', pythonExe },
    );
  }

  const missing = Array.isArray(probe.missing) ? probe.missing : [];
  if (missing.length > 0) {
    throw new ImportValidationError(
      `Missing required Python training package(s): ${missing.join(', ')}. `
      + 'Install all training dependencies with `pip install -r requirements.txt` before importing materials.',
      { code: 'MISSING_PACKAGES', pythonExe, missing },
    );
  }

  const cudaAvailable = Boolean(probe.cudaAvailable);
  const cv2Available = probe.cv2Available !== undefined ? Boolean(probe.cv2Available) : null;
  const warnings = [];
  if (!cudaAvailable) {
    if (!allowCpu) {
      throw new ImportValidationError(
        `CUDA GPU not available in "${pythonExe}" (PyTorch ${probe.torchVersion || 'unknown'}). `
        + 'Synth-6K material training requires CUDA by default because CPU training takes hours per material. '
        + 'Install a CUDA-enabled PyTorch build (`pip install -r requirements.txt` with CUDA wheel index) '
        + 'or pass `--allow-cpu` explicitly if you truly want to run on CPU.',
        { code: 'CUDA_UNAVAILABLE', pythonExe, torchVersion: probe.torchVersion ?? null },
      );
    }
    warnings.push(
      `WARNING: CUDA is unavailable in "${pythonExe}" (PyTorch ${probe.torchVersion || 'unknown'}); proceeding on CPU because --allow-cpu was passed (training may take hours).`,
    );
  }
  if (cv2Available === false) {
    warnings.push(
      `Advisory: opencv-python-headless (cv2) is not installed in "${pythonExe}"; 16-bit PNG loading falls back to slower decoders (~67x slower on 4K RGBA16 PNGs). Install via \`pip install opencv-python-headless\` (or \`pip install -r requirements.txt\`).`,
    );
  }

  return {
    ok: true,
    pythonExe,
    pythonVersion: probe.python ?? null,
    torchVersion: probe.torchVersion ?? null,
    cudaAvailable,
    cudaDevice: probe.cudaDevice ?? null,
    cv2Available,
    allowCpu: Boolean(allowCpu),
    warnings,
  };
}

/**
 * Run Python Pillow preprocessing to synthesize packed ARM and/or flip DirectX normal Y channel.
 */
export function preprocessPbrMaps(plan, workDir) {
  if (!plan.preprocessing.needsArmSynthesis && !plan.preprocessing.needsNormalFlipY) {
    return { armPath: null, normalPath: null };
  }
  const prepCfg = {};
  let normalPath = null;
  let armPath = null;
  if (plan.preprocessing.needsNormalFlipY) {
    normalPath = path.join(workDir, plan.preprocessing.normalOutputName);
    prepCfg.flipNormal = { src: plan.maps.normal, dst: normalPath };
  }
  if (plan.preprocessing.needsArmSynthesis) {
    armPath = path.join(workDir, plan.preprocessing.armOutputName);
    const ch = plan.preprocessing.armChannels || {};
    const conv = ch.convention || 'separate';
    if (conv === 'gltf-mr' || conv === 'rma' || conv === 'mra' || conv === 'arm-ao') {
      const aoPath = Object.prototype.hasOwnProperty.call(ch, 'aoPath')
        ? (typeof ch.aoPath === 'string' && ch.aoPath.length > 0 ? ch.aoPath : null)
        : ((typeof ch.rAo === 'string' && !ch.rAo.startsWith('default:') && !/#[RGBA]$/.test(ch.rAo))
          ? ch.rAo
          : null);
      prepCfg.packArm = {
        convention: conv,
        packedSrc: ch.packedSrc || plan.maps.arm,
        ao: aoPath,
        fallbackSizeSrc: plan.maps.albedo,
        dst: armPath,
      };
    } else {
      prepCfg.packArm = {
        convention: 'separate',
        ao: plan.maps.ao,
        roughness: plan.maps.roughness,
        metallic: plan.maps.metallic,
        fallbackSizeSrc: plan.maps.albedo,
        dst: armPath,
      };
    }
  }
  const prepRes = spawnSync(
    plan.commands.trainer.executable,
    ['-c', PYTHON_PREPROCESS_SCRIPT, JSON.stringify(prepCfg)],
    { encoding: 'utf8' },
  );
  if (prepRes.error) {
    throw new Error(`Failed to invoke Python preprocessor (${plan.commands.trainer.executable}): ${prepRes.error.message}`);
  }
  if (prepRes.status !== 0) {
    throw new Error(
      `PBR map preprocessing failed (exit ${prepRes.status}). Ensure Pillow & NumPy are installed (pip install -r requirements.txt):\n${prepRes.stderr || prepRes.stdout}`,
    );
  }
  return { armPath, normalPath };
}

/**
 * Execute an import plan (or return immediately on dry-run).
 */
export function runImport(options = {}) {
  const dryRun = Boolean(options.dryRun);
  if (dryRun) {
    const plan = resolveImportPlan(options);
    return { ok: true, dryRun: true, plan };
  }

  // Validate map discovery + fail fast on missing Python/Pillow/NumPy/PyTorch/CUDA BEFORE temp disk or preprocessing!
  const prePlan = resolveImportPlan(options);
  const prereq = checkImportPrerequisites({
    pythonExe: prePlan.commands.trainer.executable,
    allowCpu: Boolean(options.allowCpu),
    runner: options.prereqRunner,
  });
  if (prereq.warnings.length > 0 && !options.json) {
    for (const w of prereq.warnings) {
      console.error(`[s6k-import] ${w}`);
    }
  }

  const tStart = performance.now();
  const workDir = mkdtempSync(path.join(os.tmpdir(), 's6k-import-'));
  try {
    const plan = resolveImportPlan({ ...options, workDir });
    if (prereq.warnings.length > 0) {
      plan.warnings.push(...prereq.warnings);
    }
    const rawDir = path.join(workDir, 'raw');
    const packStageDir = path.join(workDir, 'packed');
    mkdirSync(rawDir, { recursive: true });
    mkdirSync(packStageDir, { recursive: true });

    // 1. Write self-contained temporary manifest & preprocess PBR maps
    const tPre0 = performance.now();
    const manifestPath = path.join(workDir, 'manifest.json');
    writeFileSync(manifestPath, JSON.stringify(plan.manifest, null, 2), 'utf8');
    preprocessPbrMaps(plan, workDir);
    const preprocessSec = +((performance.now() - tPre0) / 1000).toFixed(3);

    // 2. Run trainer (which also runs tools/s6k-pack-nca.mjs to produce staged .s6k)
    const tTrain0 = performance.now();
    const stdio = options.json ? ['ignore', 'pipe', 'pipe'] : 'inherit';
    const trainerRunner = options.trainerRunner || spawnSync;
    const trainRes = trainerRunner(
      plan.commands.trainer.executable,
      plan.commands.trainer.args,
      { encoding: 'utf8', stdio },
    );
    const trainSec = +((performance.now() - tTrain0) / 1000).toFixed(3);
    if (trainRes.error) {
      throw new Error(`Failed to spawn trainer (${plan.commands.trainer.executable}): ${trainRes.error.message}`);
    }
    if (trainRes.status !== 0) {
      const detail = options.json ? `\n${trainRes.stderr || trainRes.stdout || ''}` : '';
      throw new Error(`Synth-6K trainer exited with code ${trainRes.status}.${detail}`);
    }

    // 3. Enforce strict pre-move byte cap BEFORE moving staged .s6k to final output path
    const tStage0 = performance.now();
    const stagedS6k = path.join(packStageDir, `${plan.slug}.s6k`);
    if (!existsSync(stagedS6k)) {
      throw new Error(`Trainer finished without writing expected output: ${stagedS6k}`);
    }
    const stagedBytes = statSync(stagedS6k).size;
    if (stagedBytes > plan.effectiveCapBytes) {
      throw new ImportValidationError(
        `Packed preset "${plan.slug}.s6k" (${stagedBytes} B) exceeded ${plan.tier} budget cap (${plan.effectiveCapBytes} B = ${plan.effectiveCapKb} KiB); refusing to move to ${plan.outputFile}.`,
        {
          code: 'BUDGET_EXCEEDED',
          actualBytes: stagedBytes,
          maxBytes: plan.effectiveCapBytes,
          tier: plan.tier,
          outputFile: plan.outputFile,
        },
      );
    }
    mkdirSync(path.dirname(plan.outputFile), { recursive: true });
    try {
      renameSync(stagedS6k, plan.outputFile);
    } catch (err) {
      // Cross-device rename (EXDEV on Windows/Linux when temp dir is on another volume)
      if (err && err.code === 'EXDEV') {
        copyFileSync(stagedS6k, plan.outputFile);
      } else {
        throw err;
      }
    }
    const outputBytes = statSync(plan.outputFile).size;
    const stageSec = +((performance.now() - tStage0) / 1000).toFixed(3);
    const totalSec = +((performance.now() - tStart) / 1000).toFixed(3);

    return {
      ok: true,
      dryRun: false,
      outputFile: plan.outputFile,
      outputBytes,
      timings: {
        preprocessSec,
        trainSec,
        stageSec,
        totalSec,
      },
      plan,
    };
  } finally {
    if (!options.keepTemp) {
      rmSync(workDir, { recursive: true, force: true });
    }
  }
}

export function parseCliArgs(argv) {
  const opts = {
    input: null,
    name: null,
    tier: 'ntc',
    budgetKb: null,
    border: 'wrap',
    mode: 'fast',
    out: null,
    normalDx: undefined,
    allowCpu: false,
    dryRun: false,
    json: false,
    keepTemp: false,
    help: false,
    albedo: null,
    normal: null,
    roughness: null,
    ao: null,
    metallic: null,
    arm: null,
    height: null,
    opacity: null,
    emissive: null,
  };

  const valueFlags = new Map([
    ['--input', 'input'],
    ['-i', 'input'],
    ['--name', 'name'],
    ['-n', 'name'],
    ['--tier', 'tier'],
    ['--profile', 'tier'],
    ['--budget-kb', 'budgetKb'],
    ['--max-kb', 'budgetKb'],
    ['--border', 'border'],
    ['--mode', 'mode'],
    ['--out', 'out'],
    ['-o', 'out'],
    ['--albedo', 'albedo'],
    ['--diff', 'albedo'],
    ['--diffuse', 'albedo'],
    ['--basecolor', 'albedo'],
    ['--color', 'albedo'],
    ['--normal', 'normal'],
    ['--nor', 'normal'],
    ['--nrm', 'normal'],
    ['--roughness', 'roughness'],
    ['--rough', 'roughness'],
    ['--ao', 'ao'],
    ['--occlusion', 'ao'],
    ['--metallic', 'metallic'],
    ['--metal', 'metallic'],
    ['--metalness', 'metallic'],
    ['--arm', 'arm'],
    ['--orm', 'arm'],
    ['--height', 'height'],
    ['--disp', 'height'],
    ['--displacement', 'height'],
    ['--bump', 'height'],
    ['--opacity', 'opacity'],
    ['--alpha', 'opacity'],
    ['--emissive', 'emissive'],
    ['--emit', 'emissive'],
    ['--emission', 'emissive'],
  ]);

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { opts.help = true; continue; }
    if (arg === '--dry-run') { opts.dryRun = true; continue; }
    if (arg === '--json') { opts.json = true; continue; }
    if (arg === '--normal-dx') { opts.normalDx = true; continue; }
    if (arg === '--no-normal-dx') { opts.normalDx = false; continue; }
    if (arg === '--allow-cpu') { opts.allowCpu = true; continue; }
    if (arg === '--keep-temp') { opts.keepTemp = true; continue; }

    let flag = arg;
    let inlineVal = null;
    const eqIdx = arg.indexOf('=');
    if (eqIdx > 0 && arg.startsWith('-')) {
      flag = arg.slice(0, eqIdx);
      inlineVal = arg.slice(eqIdx + 1);
    }

    const key = valueFlags.get(flag);
    if (key) {
      const val = inlineVal !== null ? inlineVal : argv[++i];
      if (val === undefined || (inlineVal === null && val.startsWith('-'))) {
        throw new ImportValidationError(`Flag ${flag} requires a value.`);
      }
      opts[key] = key === 'budgetKb' ? Number(val) : val;
      continue;
    }

    if (!arg.startsWith('-') && !opts.input) {
      opts.input = arg;
      continue;
    }

    throw new ImportValidationError(`Unknown argument: ${arg}. Run with --help for usage.`);
  }

  return opts;
}

function printHelp() {
  console.log(`Synth-6K Custom PBR Material Importer (tools/s6k-import-material.mjs)

Usage:
  node tools/s6k-import-material.mjs --input <pbr-folder> [options]
  node tools/s6k-import-material.mjs --albedo <file> --normal <file> [--roughness <file> ...] [options]

Options:
  --input, -i <dir>           Folder of PBR textures (auto-detects Poly Haven, AmbientCG, Substance, Megascans, glTF)
  --albedo <file>             Explicit Albedo / Diffuse / BaseColor image
  --normal <file>             Explicit Normal map image
  --arm <file>                Explicit packed ARM/ORM image (R=AO, G=Roughness, B=Metallic)
  --roughness <file>          Explicit Roughness map (auto-packed into ARM)
  --ao <file>                 Explicit Ambient Occlusion map (auto-packed into ARM)
  --metallic <file>           Explicit Metallic map (auto-packed into ARM)
  --height <file>             Optional Height / Displacement map (forwarded to manifest for blueprint/ntc/ntc-4k full-res training)
  --opacity <file>            Optional Cutout Opacity / Alpha map
  --emissive <file>           Optional HDR Emissive color map
  --name, -n <slug>           Material slug (defaults to sanitized input folder name)
  --tier <tier>               classic | ultra | blueprint | ntc | ntc-4k | auto (default: ntc)
                              auto: <256 KB -> blueprint, <=1536 KB -> ntc, >1536 KB -> ntc-4k
  --budget-kb <num>           Optional target byte cap in KiB forwarded to trainer & packer
  --border <mode>             wrap | clamp (default: wrap)
  --out, -o <dir-or-file.s6k> Output directory or exact .s6k file path (default: ./<slug>.s6k)
  --normal-dx                 Flip normal green channel (DirectX -> OpenGL); auto-enabled on *_nor_dx / *NormalDX
  --allow-cpu                 Allow CPU-only PyTorch training when CUDA is unavailable (slow; disabled by default)
  --mode <fast|quality>       Tier 1 NCA training mode (default: fast)
  --dry-run                   Inspect detected maps, temp manifest, and commands without running Python/CUDA
  --json                      Emit machine-readable JSON output
  --help, -h                  Show this help text
`);
}

function printHumanResult(result) {
  const { plan } = result;
  const header = result.dryRun
    ? `[s6k-import] DRY RUN — ${plan.slug} (tier=${plan.tier}, border=${plan.border})`
    : `[s6k-import] SUCCESS — ${plan.slug} (tier=${plan.tier}, border=${plan.border})`;
  console.log(header);
  console.log('\nDetected PBR Maps:');
  for (const [slot, filePath] of Object.entries(plan.maps)) {
    if (filePath) {
      console.log(`  ${slot.padEnd(10)} ${filePath}`);
    }
  }
  console.log(`  armMode    ${plan.armMode}`);
  console.log(`  normalConv ${plan.detectedNormalConvention}${plan.preprocessing.needsNormalFlipY ? ' (flipping Y -> OpenGL)' : ''}`);

  if (plan.notes.length > 0) {
    console.log('\nNotes:');
    for (const n of plan.notes) console.log(`  - ${n}`);
  }
  if (plan.warnings.length > 0) {
    console.log('\nWarnings:');
    for (const w of plan.warnings) console.log(`  ! ${w}`);
  }

  if (result.dryRun) {
    console.log('\nGenerated Temp Manifest:');
    console.log(JSON.stringify(plan.manifest, null, 2));
    console.log('\nPlanned Commands:');
    console.log(`  Trainer: ${formatCmd(plan.commands.trainer)}`);
    console.log(`  Packer:  ${formatCmd(plan.commands.packer)}  (invoked automatically by trainer)`);
    console.log(`\nTarget Output: ${plan.outputFile} (cap <= ${plan.effectiveCapKb} KiB)`);
  } else {
    console.log(`\nOutput .s6k: ${result.outputFile}`);
    console.log(`File Size:   ${formatBytes(result.outputBytes)} (cap <= ${plan.effectiveCapKb} KiB)`);
    if (result.timings) {
      const t = result.timings;
      console.log(`Timings:     preprocess=${t.preprocessSec.toFixed(3)}s, train=${t.trainSec.toFixed(3)}s, stage=${t.stageSec.toFixed(3)}s, total=${t.totalSec.toFixed(3)}s`);
    }
  }

  console.log('\nWebGPU Usage Snippet:');
  console.log(plan.usageSnippet);
}

function main() {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    if (opts.help) {
      printHelp();
      process.exit(0);
    }
    const result = runImport(opts);
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      printHumanResult(result);
    }
  } catch (err) {
    const wantsJson = process.argv.includes('--json');
    if (wantsJson) {
      console.log(JSON.stringify({
        ok: false,
        error: err.message,
        errorType: err.name || 'Error',
        ...(err.details ? { details: err.details } : null),
      }, null, 2));
    } else {
      console.error(`[s6k-import] Error: ${err.message}`);
    }
    process.exit(1);
  }
}

const isDirectRun = process.argv[1]
  && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  main();
}
