#!/usr/bin/env node
// Synth-6K v6.7 Grazing-Light Micro-Relief Visual Comparison Renderer (tools/render-pilot-comparison.mjs)
// 100% project-agnostic offline micro-shading renderer producing crisp side-by-side PNG comparisons under
// moving grazing directional light (15 deg elevation x 4 azimuths 0/90/180/270 deg) with OpenGL TBN + GGX specular,
// Fitzpatrick-III neutral base tint, full-panel macro view + 4x zoom inset, and crisp built-in bitmap labels.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createDawnDevice } from '../src/dawn-device.js';
import { createGelatinSynth6k } from '../src/gelatin-synth6k.js';
import {
  createTexReadbackHelper,
  encodePngRgba8,
  loadSourceDir,
} from './verify-micro-presets.mjs';

// =============================================================================
// 1. Minimal Built-in 5x7 Pixel Font (Zero External Dependencies)
// =============================================================================
const FONT_5X7 = {
  ' ': [0, 0, 0, 0, 0, 0, 0],
  '0': [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
  '3': [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  'A': [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  'B': [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  'C': [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  'D': [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  'E': [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  'F': [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  'G': [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  'H': [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  'I': [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  'J': [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c],
  'K': [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  'L': [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  'M': [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  'N': [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  'O': [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  'P': [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  'Q': [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  'R': [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  'S': [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  'T': [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  'U': [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  'V': [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  'W': [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  'X': [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  'Y': [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  'Z': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  '-': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  '+': [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x0c, 0x0c],
  ':': [0x00, 0x0c, 0x0c, 0x00, 0x0c, 0x0c, 0x00],
  '/': [0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10],
  '(': [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
  ')': [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
  '|': [0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  '_': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1f],
  '=': [0x00, 0x00, 0x1f, 0x00, 0x1f, 0x00, 0x00],
  ',': [0x00, 0x00, 0x00, 0x00, 0x04, 0x04, 0x08],
  '%': [0x19, 0x19, 0x02, 0x04, 0x08, 0x13, 0x13],
};

function drawText(rgba, imgW, imgH, text, x0, y0, scale = 2, color = [242, 246, 255]) {
  const s = text.toUpperCase();
  let cx = x0;
  for (let i = 0; i < s.length; i++) {
    const glyph = FONT_5X7[s[i]] || FONT_5X7[' '];
    for (let gy = 0; gy < 7; gy++) {
      const rowBits = glyph[gy];
      for (let gx = 0; gx < 5; gx++) {
        if ((rowBits & (1 << (4 - gx))) === 0) continue;
        for (let sy = 0; sy < scale; sy++) {
          const py = y0 + gy * scale + sy;
          if (py < 0 || py >= imgH) continue;
          for (let sx = 0; sx < scale; sx++) {
            const px = cx + gx * scale + sx;
            if (px < 0 || px >= imgW) continue;
            const o = (py * imgW + px) * 4;
            rgba[o] = color[0];
            rgba[o + 1] = color[1];
            rgba[o + 2] = color[2];
            rgba[o + 3] = 255;
          }
        }
      }
    }
    cx += 6 * scale;
  }
}

function fillRect(rgba, imgW, imgH, x0, y0, rw, rh, color) {
  const xEnd = Math.min(imgW, x0 + rw);
  const yEnd = Math.min(imgH, y0 + rh);
  for (let y = Math.max(0, y0); y < yEnd; y++) {
    for (let x = Math.max(0, x0); x < xEnd; x++) {
      const o = (y * imgW + x) * 4;
      rgba[o] = color[0];
      rgba[o + 1] = color[1];
      rgba[o + 2] = color[2];
      rgba[o + 3] = 255;
    }
  }
}

// =============================================================================
// 2. OpenGL TBN + GGX Micro-Shading Renderer (Grazing 15 deg Elevation)
// =============================================================================
const clamp01 = (v) => (v < 0 ? 0 : (v > 1 ? 1 : v));
const srgbToLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const linToSrgb = (c) => {
  const x = clamp01(c);
  return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1.0 / 2.4) - 0.055;
};

// Neutral swatch tints for skin & dyed textile micro-shading (`--tint`)
export const TINT_PRESETS = Object.freeze({
  skin:     Object.freeze({ srgb: [0.831, 0.647, 0.522], f0: 0.028, label: 'SKIN' }),
  navy:     Object.freeze({ srgb: [0.118, 0.176, 0.314], f0: 0.040, label: 'NAVY' }),
  crimson:  Object.freeze({ srgb: [0.569, 0.145, 0.176], f0: 0.040, label: 'CRIMSON' }),
  olive:    Object.freeze({ srgb: [0.294, 0.349, 0.220], f0: 0.040, label: 'OLIVE' }),
  oatmeal:  Object.freeze({ srgb: [0.788, 0.745, 0.667], f0: 0.040, label: 'OATMEAL' }),
  charcoal: Object.freeze({ srgb: [0.204, 0.216, 0.235], f0: 0.040, label: 'CHARCOAL' }),
});

/**
 * Shade a micro-detail surface under a grazing OpenGL directional light (`elevationDeg = 15`, `azimuthDeg`).
 * OpenGL tangent space: +X = +u right, +Y = -v UP, +Z = outward.
 */
export function shadeMicroPanel({
  width,
  height,
  normalXY,
  normalRange = 1.0,
  roughness,
  ao,
  microLuma,
  tint = 'skin',
  elevationDeg = 15.0,
  azimuthDeg = 0.0,
  lumaStrength = 1.0,
  exposure = 1.45,
}) {
  const swatch = typeof tint === 'string'
    ? (TINT_PRESETS[tint.toLowerCase()] ?? TINT_PRESETS.skin)
    : (tint && Array.isArray(tint.srgb) ? tint : TINT_PRESETS.skin);
  const baseSrgb = swatch.srgb;
  const baseF0 = swatch.f0 ?? 0.028;

  const el = (elevationDeg * Math.PI) / 180.0;
  const az = (azimuthDeg * Math.PI) / 180.0;
  const lx = Math.cos(el) * Math.cos(az);
  const ly = Math.cos(el) * Math.sin(az);
  const lz = Math.sin(el);

  // View vector V = (0, 0, 1) (macro top-down orthographic camera)
  const hx0 = lx;
  const hy0 = ly;
  const hz0 = lz + 1.0;
  const hLen = Math.hypot(hx0, hy0, hz0) || 1.0;
  const hx = hx0 / hLen;
  const hy = hy0 / hLen;
  const hz = hz0 / hLen;
  const vDotH = Math.max(0.0, hz); // V = (0, 0, 1) -> dot(V, H) = H.z
  const fresnel = baseF0 + (1.0 - baseF0) * Math.pow(1.0 - vDotH, 5);

  const out = new Uint8Array(width * height * 4);
  const invPi = 1.0 / Math.PI;

  for (let i = 0; i < width * height; i++) {
    const nxRaw = (normalXY[i * 2] * 2.0 - 1.0) * normalRange;
    const nyRaw = (normalXY[i * 2 + 1] * 2.0 - 1.0) * normalRange;
    const r2 = nxRaw * nxRaw + nyRaw * nyRaw;
    const invN = r2 > 1.0 ? 1.0 / Math.sqrt(r2) : 1.0;
    const nx = nxRaw * invN;
    const ny = nyRaw * invN;
    const nz = Math.sqrt(Math.max(0.0, 1.0 - Math.min(1.0, r2)));

    const rgh = Math.max(0.06, Math.min(0.98, roughness[i]));
    const occ = clamp01(ao[i]);
    const dl = (microLuma[i] - 0.5) * lumaStrength;

    const albR = srgbToLin(clamp01(baseSrgb[0] + dl));
    const albG = srgbToLin(clamp01(baseSrgb[1] + dl));
    const albB = srgbToLin(clamp01(baseSrgb[2] + dl));

    const nDotL = Math.max(0.0, nx * lx + ny * ly + nz * lz);
    const nDotV = Math.max(1e-4, nz);
    const nDotH = Math.max(0.0, nx * hx + ny * hy + nz * hz);

    // GGX microfacet specular (Isotropic Trowbridge-Reitz)
    const a = rgh * rgh;
    const a2 = a * a;
    const dDen = nDotH * nDotH * (a2 - 1.0) + 1.0;
    const D = a2 / (Math.PI * Math.max(dDen * dDen, 1e-8));
    const k = ((rgh + 1.0) * (rgh + 1.0)) * 0.125;
    const gV = nDotV / (nDotV * (1.0 - k) + k);
    const gL = nDotL / (nDotL * (1.0 - k) + k);
    const spec = (D * gV * gL * fresnel) / Math.max(4.0 * nDotV * nDotL, 1e-4);

    // Direct grazing key light + gentle hemisphere ambient fill
    const keyIntensity = 2.6;
    const ambIntensity = 0.24 * (0.35 + 0.65 * occ);
    const diffScale = keyIntensity * nDotL * (1.0 - fresnel) * invPi * (0.45 + 0.55 * occ);
    const specScale = keyIntensity * nDotL * spec * (0.35 + 0.65 * occ);

    const linR = (albR * (diffScale + ambIntensity) + specScale) * exposure;
    const linG = (albG * (diffScale + ambIntensity) + specScale) * exposure;
    const linB = (albB * (diffScale + ambIntensity) + specScale) * exposure;

    // Gentle filmic shoulder (Reinhard-extended) to keep grazing specular highlights crisp
    const tone = (c) => c / (1.0 + c * 0.35);
    const o = i * 4;
    out[o] = Math.round(linToSrgb(tone(linR)) * 255);
    out[o + 1] = Math.round(linToSrgb(tone(linG)) * 255);
    out[o + 2] = Math.round(linToSrgb(tone(linB)) * 255);
    out[o + 3] = 255;
  }
  return out;
}

function downsampleRgba8Box(src, srcW, srcH, dstW, dstH) {
  if (srcW === dstW && srcH === dstH) return src;
  const out = new Uint8Array(dstW * dstH * 4);
  const sx = srcW / dstW;
  const sy = srcH / dstH;
  for (let y = 0; y < dstH; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < dstW; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let r = 0; let g = 0; let b = 0; let cnt = 0;
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const o = (py * srcW + px) * 4;
          r += src[o]; g += src[o + 1]; b += src[o + 2]; cnt++;
        }
      }
      const d = (y * dstW + x) * 4;
      out[d] = Math.round(r / cnt);
      out[d + 1] = Math.round(g / cnt);
      out[d + 2] = Math.round(b / cnt);
      out[d + 3] = 255;
    }
  }
  return out;
}

function cropZoomNearestRgba8(src, srcW, srcH, cropX, cropY, cropSize, dstSize) {
  const out = new Uint8Array(dstSize * dstSize * 4);
  for (let y = 0; y < dstSize; y++) {
    const sy = Math.min(srcH - 1, cropY + Math.floor((y * cropSize) / dstSize));
    for (let x = 0; x < dstSize; x++) {
      const sx = Math.min(srcW - 1, cropX + Math.floor((x * cropSize) / dstSize));
      const so = (sy * srcW + sx) * 4;
      const doff = (y * dstSize + x) * 4;
      out[doff] = src[so];
      out[doff + 1] = src[so + 1];
      out[doff + 2] = src[so + 2];
      out[doff + 3] = 255;
    }
  }
  return out;
}

function blitRgba8(dst, dstW, dstH, src, srcW, srcH, ox, oy) {
  for (let y = 0; y < srcH; y++) {
    const dy = oy + y;
    if (dy < 0 || dy >= dstH) continue;
    const srcRow = y * srcW * 4;
    const dstRow = (dy * dstW + ox) * 4;
    dst.set(src.subarray(srcRow, srcRow + srcW * 4), dstRow);
  }
}

function drawCropBox(rgba, imgW, imgH, x0, y0, boxW, boxH, color = [56, 217, 169]) {
  for (let x = x0; x < x0 + boxW; x++) {
    for (const y of [y0, y0 + 1, y0 + boxH - 2, y0 + boxH - 1]) {
      if (x >= 0 && x < imgW && y >= 0 && y < imgH) {
        const o = (y * imgW + x) * 4;
        rgba[o] = color[0]; rgba[o + 1] = color[1]; rgba[o + 2] = color[2]; rgba[o + 3] = 255;
      }
    }
  }
  for (let y = y0; y < y0 + boxH; y++) {
    for (const x of [x0, x0 + 1, x0 + boxW - 2, x0 + boxW - 1]) {
      if (x >= 0 && x < imgW && y >= 0 && y < imgH) {
        const o = (y * imgW + x) * 4;
        rgba[o] = color[0]; rgba[o + 1] = color[1]; rgba[o + 2] = color[2]; rgba[o + 3] = 255;
      }
    }
  }
}

function composeSideBySideSheet(panels, { panelSize = 512, headerH = 36, subHeaderH = 26, gap = 8, title = '' }) {
  const n = panels.length;
  const totalW = n * panelSize + (n + 1) * gap;
  const totalH = headerH + subHeaderH + panelSize + gap + subHeaderH + panelSize + gap;
  const canvas = new Uint8Array(totalW * totalH * 4);
  fillRect(canvas, totalW, totalH, 0, 0, totalW, totalH, [12, 16, 24]);

  if (title) {
    drawText(canvas, totalW, totalH, title, gap + 4, 10, 2, [56, 217, 169]);
  }

  for (let i = 0; i < n; i++) {
    const p = panels[i];
    const x = gap + i * (panelSize + gap);
    const yTop = headerH;
    fillRect(canvas, totalW, totalH, x, yTop, panelSize, subHeaderH, [20, 27, 40]);
    drawText(canvas, totalW, totalH, p.label, x + 8, yTop + 6, 2, [232, 238, 250]);

    const macroImg = downsampleRgba8Box(p.shaded, p.width, p.height, panelSize, panelSize);
    const cropSrcSize = Math.max(64, Math.floor(p.width / 4)); // 4x macro zoom!
    const cropX = Math.floor((p.width - cropSrcSize) * 0.5);
    const cropY = Math.floor((p.height - cropSrcSize) * 0.5);
    const zoomImg = cropZoomNearestRgba8(p.shaded, p.width, p.height, cropX, cropY, cropSrcSize, panelSize);

    blitRgba8(canvas, totalW, totalH, macroImg, panelSize, panelSize, x, yTop + subHeaderH);
    const boxScale = panelSize / p.width;
    drawCropBox(
      canvas, totalW, totalH,
      x + Math.round(cropX * boxScale),
      yTop + subHeaderH + Math.round(cropY * boxScale),
      Math.round(cropSrcSize * boxScale),
      Math.round(cropSrcSize * boxScale),
    );

    const yBot = yTop + subHeaderH + panelSize + gap;
    fillRect(canvas, totalW, totalH, x, yBot, panelSize, subHeaderH, [20, 27, 40]);
    drawText(canvas, totalW, totalH, `${p.subLabel || '4X MACRO ZOOM'}`, x + 8, yBot + 6, 2, [148, 178, 214]);
    blitRgba8(canvas, totalW, totalH, zoomImg, panelSize, panelSize, x, yBot + subHeaderH);
  }
  return { rgba: canvas, width: totalW, height: totalH };
}

// =============================================================================
// 3. CLI & Dawn Baking Pipeline
// =============================================================================
function parseArgs(argv) {
  const opts = {
    sourceDir: null,
    preset: null,
    controlDir: null,
    normalRange: null,
    tint: 'skin',
    size: 1024,
    panelSize: 512,
    elevationDeg: 15.0,
    azimuths: [0, 90, 180, 270],
    outDir: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--source-dir' && argv[i + 1]) opts.sourceDir = path.resolve(argv[++i]);
    else if (a === '--preset' && argv[i + 1]) opts.preset = path.resolve(argv[++i]);
    else if (a === '--control-dir' && argv[i + 1]) opts.controlDir = path.resolve(argv[++i]);
    else if (a === '--normal-range' && argv[i + 1]) opts.normalRange = Number(argv[++i]);
    else if (a === '--tint' && argv[i + 1]) opts.tint = String(argv[++i]).trim().toLowerCase();
    else if (a === '--size' && argv[i + 1]) opts.size = Number(argv[++i]);
    else if (a === '--panel-size' && argv[i + 1]) opts.panelSize = Number(argv[++i]);
    else if (a === '--elevation' && argv[i + 1]) opts.elevationDeg = Number(argv[++i]);
    else if (a === '--out-dir' && argv[i + 1]) opts.outDir = path.resolve(argv[++i]);
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown CLI option: ${a}`);
  }
  if (!TINT_PRESETS[opts.tint]) {
    throw new Error(`Invalid --tint "${opts.tint}". Expected one of: ${Object.keys(TINT_PRESETS).join(', ')}`);
  }
  return opts;
}

function printHelp() {
  console.log(`Usage: node tools/render-pilot-comparison.mjs [options]

Options:
  --source-dir <dir>     16-bit ground-truth source directory
  --preset <path.s6k>    Encoded Synth-6K .s6k preset (optional; if omitted renders source / control only)
  --control-dir <dir>    Optional control source directory (e.g. 50 mm aliased control)
  --normal-range <f>     Normal XY scaling range (defaults to meta.json recommendedNormalRange or 0.25)
  --tint <swatch>        Base swatch tint: skin | navy | crimson | olive | oatmeal | charcoal (default: skin)
  --size <px>            Bake/shading resolution (default: 1024)
  --panel-size <px>      Per-column display size in output PNG (default: 512)
  --elevation <deg>      Grazing light elevation angle in degrees (default: 15)
  --out-dir <dir>        Output directory for grazing azimuth PNGs & contact sheet (required)
  -h, --help             Show this help
`);
}

async function bakeDetailChannels(device, presetBytes, { size, compression, normalRange, readTextureMipF32 }) {
  const s6k = createGelatinSynth6k(device, { trackVram: true, label: `render-${compression}` });
  let mat = null;
  try {
    mat = await s6k.bakeMaterial(presetBytes, {
      size,
      outputProfile: 'detail-hybrid',
      compression,
      normalRange,
      linearAlbedoMips: true,
      generateMips: true,
    });
    const nrm = await readTextureMipF32(mat.normalTex ?? mat.tex0, 0, 0);
    const scl = await readTextureMipF32(mat.scalarTex ?? mat.tex1, 0, 0);
    const count = size * size;
    const normalXY = new Float32Array(count * 2);
    const roughness = new Float32Array(count);
    const ao = new Float32Array(count);
    const microLuma = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      normalXY[i * 2] = nrm.rgbaF32[i * 4];
      normalXY[i * 2 + 1] = nrm.rgbaF32[i * 4 + 1];
      roughness[i] = scl.rgbaF32[i * 4];
      ao[i] = scl.rgbaF32[i * 4 + 1];
      microLuma[i] = scl.rgbaF32[i * 4 + 3];
    }
    const fmtN = mat.formatNormal ?? mat.format0 ?? '';
    const fmtS = mat.formatScalar ?? mat.format1 ?? '';
    mat.destroy(); mat = null;
    s6k.dispose();
    const snap = s6k.vramSnapshot();
    if (snap.liveBytes !== 0) {
      throw new Error(`GPU VRAM leak during render bake (${compression}): ${snap.liveBytes} B`);
    }
    return {
      width: size,
      height: size,
      normalXY,
      normalRange: mat?.normalRange ?? normalRange,
      roughness,
      ao,
      microLuma,
      formatLabel: `${fmtN}+${fmtS}`,
    };
  } finally {
    mat?.destroy();
    s6k.dispose();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.outDir || (!opts.sourceDir && !opts.preset)) {
    printHelp();
    process.exit(opts.help ? 0 : 1);
  }
  mkdirSync(opts.outDir, { recursive: true });

  const surfaces = [];
  let defaultNormalRange = 0.25;
  let tileMm = 20.0;

  if (opts.sourceDir) {
    const src = loadSourceDir(opts.sourceDir, opts.size);
    defaultNormalRange = src.meta?.recommendedNormalRange ?? defaultNormalRange;
    tileMm = src.meta?.physicalTileMm ?? tileMm;
    surfaces.push({
      label: `GROUND TRUTH (16-BIT ${Math.round(tileMm)}MM)`,
      subLabel: `4X ZOOM (${(tileMm / opts.size * 1000).toFixed(1)} UM/PX)`,
      width: src.width,
      height: src.height,
      normalXY: src.normalXY,
      normalRange: 1.0,
      roughness: src.roughness,
      ao: src.ao,
      microLuma: src.microLuma,
    });
  }

  const normalRange = opts.normalRange ?? defaultNormalRange;

  if (opts.preset) {
    const presetBytes = new Uint8Array(readFileSync(opts.preset));
    const { device, supportsBC, supportsASTC } = await createDawnDevice();
    try {
      const readTextureMipF32 = await createTexReadbackHelper(device);
      const uncomp = await bakeDetailChannels(device, presetBytes, {
        size: opts.size,
        compression: 'uncompressed',
        normalRange,
        readTextureMipF32,
      });
      surfaces.push({
        label: 'SYNTH-6K UNCOMPRESSED (RG8+RGBA8)',
        subLabel: `4X ZOOM (NR=${normalRange})`,
        ...uncomp,
      });

      if (supportsBC || supportsASTC) {
        const comp = await bakeDetailChannels(device, presetBytes, {
          size: opts.size,
          compression: supportsBC ? 'bc' : 'astc',
          normalRange,
          readTextureMipF32,
        });
        surfaces.push({
          label: supportsBC ? 'SYNTH-6K COMPRESSED (BC5+BC7 M5)' : 'SYNTH-6K COMPRESSED (ASTC 4X4)',
          subLabel: `4X ZOOM (NR=${normalRange})`,
          ...comp,
        });
      }
    } finally {
      device.destroy();
    }
  }

  if (opts.controlDir) {
    const ctrl = loadSourceDir(opts.controlDir, opts.size);
    const ctrlMm = ctrl.meta?.physicalTileMm ?? 50.0;
    surfaces.push({
      label: `${Math.round(ctrlMm)}MM CONTROL (ALIASED)`,
      subLabel: `4X ZOOM (${(ctrlMm / opts.size * 1000).toFixed(1)} UM/PX)`,
      width: ctrl.width,
      height: ctrl.height,
      normalXY: ctrl.normalXY,
      normalRange: 1.0,
      roughness: ctrl.roughness,
      ao: ctrl.ao,
      microLuma: ctrl.microLuma,
    });
  }

  const written = [];
  const azThumbs = [];

  const tintLabel = TINT_PRESETS[opts.tint].label;
  for (const az of opts.azimuths) {
    const shadedPanels = surfaces.map((s) => ({
      ...s,
      shaded: shadeMicroPanel({
        width: s.width,
        height: s.height,
        normalXY: s.normalXY,
        normalRange: s.normalRange,
        roughness: s.roughness,
        ao: s.ao,
        microLuma: s.microLuma,
        tint: opts.tint,
        elevationDeg: opts.elevationDeg,
        azimuthDeg: az,
      }),
    }));
    const sheet = composeSideBySideSheet(shadedPanels, {
      panelSize: opts.panelSize,
      title: `GRAZING EL=${opts.elevationDeg} AZ=${String(az).padStart(3, '0')} TINT=${tintLabel} (${opts.size}X${opts.size} GGX)`,
    });
    const outPath = path.join(opts.outDir, `grazing_az${String(az).padStart(3, '0')}.png`);
    writeFileSync(outPath, encodePngRgba8(sheet.rgba, sheet.width, sheet.height));
    written.push(outPath);
    azThumbs.push({ az, panels: shadedPanels });
  }

  // Also emit a compact 4-azimuth x N-surface contact sheet (4x macro zoom per azimuth)
  const cell = Math.min(320, opts.panelSize);
  const gap = 6;
  const hdr = 30;
  const subH = 22;
  const cols = surfaces.length;
  const rows = azThumbs.length;
  const cw = cols * cell + (cols + 1) * gap;
  const ch = hdr + subH + rows * (cell + gap) + gap;
  const contact = new Uint8Array(cw * ch * 4);
  fillRect(contact, cw, ch, 0, 0, cw, ch, [12, 16, 24]);
  drawText(contact, cw, ch, `4-AZIMUTH GRAZING 4X MACRO CONTACT SHEET (EL=${opts.elevationDeg} DEG)`, gap + 4, 8, 2, [56, 217, 169]);

  for (let c = 0; c < cols; c++) {
    const x = gap + c * (cell + gap);
    fillRect(contact, cw, ch, x, hdr, cell, subH, [20, 27, 40]);
    drawText(contact, cw, ch, surfaces[c].label.slice(0, 25), x + 4, hdr + 7, 1, [232, 238, 250]);
  }
  for (let r = 0; r < rows; r++) {
    const y = hdr + subH + gap + r * (cell + gap);
    for (let c = 0; c < cols; c++) {
      const p = azThumbs[r].panels[c];
      const cropSz = Math.max(64, Math.floor(p.width / 4));
      const cx = Math.floor((p.width - cropSz) * 0.5);
      const cy = Math.floor((p.height - cropSz) * 0.5);
      const zoom = cropZoomNearestRgba8(p.shaded, p.width, p.height, cx, cy, cropSz, cell);
      const x = gap + c * (cell + gap);
      blitRgba8(contact, cw, ch, zoom, cell, cell, x, y);
      fillRect(contact, cw, ch, x + 4, y + 4, 72, 16, [12, 16, 24]);
      drawText(contact, cw, ch, `AZ ${String(azThumbs[r].az).padStart(3, '0')}`, x + 8, y + 8, 1, [56, 217, 169]);
    }
  }
  const contactPath = path.join(opts.outDir, 'pilot_grazing_4az.png');
  writeFileSync(contactPath, encodePngRgba8(contact, cw, ch));
  written.push(contactPath);

  console.log(JSON.stringify({ ok: true, count: written.length, files: written }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`[render-pilot-comparison] ERROR: ${err?.stack || err}`);
    process.exit(1);
  });
}
