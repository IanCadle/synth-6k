// Pure-CPU Cross-Browser & Mobile WGSL Portability Test Suite (Synth-6K v7.1.4)
// Validates all 21 Slang-compiled WGSL compute modules + extracted micro-detail WGSL library
// against strict WebGPU Core 1.0, Firefox Naga, Safari/iOS WebKit Metal, and Android Adreno/Mali rules.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { S6K_WGSL } from '../src/compiled-wgsl.js';
import { S6K_MICRO_DETAIL_WGSL } from '../src/s6k-micro-detail-wgsl.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WGSL_DIR = path.join(ROOT, 'build', 'shaders', 'wgsl');

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
}

/**
 * Scan WGSL source for cross-browser portability violations:
 *  - Runtime-indexed `const` arrays (rejected by strict WGSL 1.0 / Naga / WebKit)
 *  - Runtime-indexed by-value `fn` array parameters (rejected or stack-copied by Naga / WebKit / mobile GPUs)
 *  - Sub-object pointer arguments `&(s.field)` or non-atomic `&(arr[i])` (illegal in baseline WGSL 1.0 without unrestricted_pointer_parameters)
 *  - `switch` statements missing a `default` clause
 *  - Optional extensions/directives (`enable`, `requires`, `diagnostic`), `var<workgroup>`, or barriers
 *  - Zero-base `pow(max(..., 0.0f), ...)` calls
 */
function auditWgslPortability(label, rawSrc) {
  const src = stripComments(rawSrc);
  const violations = [];

  // 1. Forbidden extensions / directives / workgroup SRAM / barriers
  for (const [tag, rx] of [
    ['extension/directive', /^\s*(?:enable|requires|diagnostic)\b/m],
    ['workgroup-var', /\bvar\s*<\s*workgroup\s*>/],
    ['barrier', /\b(?:workgroupBarrier|storageBarrier|textureBarrier)\s*\(/],
  ]) {
    const m = rx.exec(src);
    if (m) violations.push(`${label}: forbidden ${tag} (${m[0].trim()})`);
  }

  // 2. Runtime-indexed module/local `const` arrays
  const constArrRe = /\bconst\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*array\s*</g;
  let cm;
  while ((cm = constArrRe.exec(src)) !== null) {
    const name = cm[1];
    const idxRe = new RegExp(`\\b${name}\\s*\\[([^\\]]+)\\]`, 'g');
    let im;
    while ((im = idxRe.exec(src)) !== null) {
      const idx = im[1].trim();
      if (!/^(?:(?:i32|u32)\(\d+\)|\d+[iu]?)$/.test(idx)) {
        violations.push(`${label}: runtime-indexed const array ${name}[${idx}]`);
      }
    }
  }

  // 3. Runtime-indexed by-value `fn` array parameters (non-pointer `param : array<...>`)
  const fnRe = /\bfn\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/g;
  let fm;
  while ((fm = fnRe.exec(src)) !== null) {
    const fnName = fm[1];
    const params = fm[2];
    const bodyOpen = src.indexOf('{', fm.index + fm[0].length);
    if (bodyOpen < 0) continue;
    // Match balanced braces for this function body
    let depth = 0;
    let bodyEnd = bodyOpen;
    for (let i = bodyOpen; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') {
        depth--;
        if (depth === 0) {
          bodyEnd = i;
          break;
        }
      }
    }
    const body = src.slice(bodyOpen + 1, bodyEnd);

    // Split top-level parameter list by comma outside `<...>`
    const paramParts = [];
    let angle = 0;
    let start = 0;
    for (let i = 0; i <= params.length; i++) {
      const ch = params[i];
      if (ch === '<') angle++;
      else if (ch === '>') angle--;
      else if ((ch === ',' && angle === 0) || i === params.length) {
        const part = params.slice(start, i).trim();
        if (part) paramParts.push(part);
        start = i + 1;
      }
    }
    for (const part of paramParts) {
      const pm = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*array\s*</.exec(part);
      if (!pm) continue;
      const pName = pm[1];
      const idxRe = new RegExp(`\\b${pName}\\s*\\[([^\\]]+)\\]`, 'g');
      let im;
      while ((im = idxRe.exec(body)) !== null) {
        const idx = im[1].trim();
        if (!/^(?:(?:i32|u32)\(\d+\)|\d+[iu]?)$/.test(idx)) {
          violations.push(`${label}: runtime-indexed by-value fn array param ${fnName}(${pName}[${idx}])`);
        }
      }
    }
  }

  // 4. Sub-object pointer arguments (Trap S-1): forbid `&(struct.field)` and non-atomic `&(arr[i])`
  // Only allow `&ident`, `&(ident)`, `&((*ident))`, or atomic built-in `&((buf[idx]))` / `&(buf[idx])`.
  const addrRe = /([A-Za-z0-9_]*)\s*\(\s*&\s*(\([^;)]+\)|[A-Za-z_][A-Za-z0-9_.\[\]]*)/g;
  let am;
  while ((am = addrRe.exec(src)) !== null) {
    const callee = am[1];
    const arg = am[2].trim();
    const isAtomic = /^atomic(?:Load|Store|Add|Sub|Max|Min|And|Or|Xor|Exchange|CompareExchangeWeak)$/.test(callee);
    if (isAtomic) continue;
    if (arg.includes('.') || arg.includes('[')) {
      violations.push(`${label}: sub-object pointer argument &${arg} in call ${callee || '<expr>'}`);
    }
  }
  // Also catch any `&(foo.bar)` or `&(foo[i])` appearing as a non-first argument `, &(foo.bar)`
  const addrAnyRe = /(?:[,(]\s*)&(\s*\([^;)]*\)|\s*[A-Za-z_][A-Za-z0-9_.\[\]]*)/g;
  let am2;
  while ((am2 = addrAnyRe.exec(src)) !== null) {
    const prefix = src.slice(Math.max(0, am2.index - 28), am2.index);
    if (/atomic(?:Load|Store|Add|Sub|Max|Min|And|Or|Xor|Exchange|CompareExchangeWeak)\s*$/.test(prefix)) continue;
    const arg = am2[1].trim();
    if (arg.includes('.') || arg.includes('[')) {
      violations.push(`${label}: sub-object pointer argument &${arg}`);
    }
  }

  // 5. Every `switch` statement must contain a `default` clause
  const swRe = /\bswitch\s*\([^)]*\)\s*\{/g;
  let sm;
  while ((sm = swRe.exec(src)) !== null) {
    const open = sm.index + sm[0].length - 1;
    let depth = 0;
    let close = open;
    for (let i = open; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') {
        depth--;
        if (depth === 0) {
          close = i;
          break;
        }
      }
    }
    const swBody = src.slice(open + 1, close);
    if (!/\bdefault\b/.test(swBody)) {
      violations.push(`${label}: switch statement missing default clause`);
    }
  }

  // 6. Zero-base `pow(max(..., 0.0f), ...)` guard
  if (/\bpow\s*\(\s*max\s*\([^,]+,\s*0\.0f?\s*\)/.test(src)) {
    violations.push(`${label}: zero-base pow(max(..., 0.0f), ...) detected`);
  }

  return [...new Set(violations)];
}

describe('Cross-Browser & Mobile WGSL Portability Audit (v7.1.4)', () => {
  const wgslFiles = readdirSync(WGSL_DIR)
    .filter((f) => f.endsWith('.wgsl'))
    .sort((a, b) => a.localeCompare(b));

  it('finds all 21 compiled WGSL modules', () => {
    assert.equal(wgslFiles.length, 21, `Expected 21 WGSL files, found ${wgslFiles.length}`);
  });

  it('all 21 compiled WGSL modules pass strict Naga/WebKit/Metal/Adreno portability rules', () => {
    const allViolations = [];
    for (const file of wgslFiles) {
      const code = readFileSync(path.join(WGSL_DIR, file), 'utf8');
      allViolations.push(...auditWgslPortability(file, code));
    }
    assert.deepEqual(allViolations, [], `WGSL portability violations:\n${allViolations.join('\n')}`);
  });

  it('extracted S6K_MICRO_DETAIL_WGSL library passes strict WGSL portability rules', () => {
    const violations = auditWgslPortability('S6K_MICRO_DETAIL_WGSL', S6K_MICRO_DETAIL_WGSL);
    assert.deepEqual(violations, [], `Micro-detail WGSL violations:\n${violations.join('\n')}`);
  });

  it('all S6K_WGSL runtime entries in src/compiled-wgsl.js pass strict WGSL portability rules', () => {
    const allViolations = [];
    for (const [key, code] of Object.entries(S6K_WGSL)) {
      allViolations.push(...auditWgslPortability(`S6K_WGSL.${key}`, code));
    }
    assert.deepEqual(allViolations, [], `compiled-wgsl.js violations:\n${allViolations.join('\n')}`);
  });

  it('all 21 WGSL modules respect WebGPU Core 1.0 limits (workgroups <= 256, storage tex <= 4, storage buf <= 8, Core formats only)', () => {
    for (const file of wgslFiles) {
      const src = stripComments(readFileSync(path.join(WGSL_DIR, file), 'utf8'));

      // Workgroup sizes <= 256 invocations (Core 1.0 minimum)
      const wgRe = /@workgroup_size\(\s*(\d+)(?:\s*,\s*(\d+))?(?:\s*,\s*(\d+))?\s*\)/g;
      let wm;
      while ((wm = wgRe.exec(src)) !== null) {
        const x = Number(wm[1]);
        const y = wm[2] ? Number(wm[2]) : 1;
        const z = wm[3] ? Number(wm[3]) : 1;
        assert.ok(x <= 256 && y <= 256 && z <= 64, `${file}: workgroup_size(${x},${y},${z}) exceeds Core 1.0 per-axis limits`);
        assert.ok(x * y * z <= 256, `${file}: workgroup_size(${x},${y},${z}) = ${x * y * z} > 256 Core 1.0 minimum`);
      }

      // Binding counts & Core 1.0 storage texture formats
      const bindRe = /@(?:group|binding)\(\d+\)\s*@(?:group|binding)\(\d+\)\s*var(?:<([^>]+)>)?\s+[A-Za-z0-9_]+\s*:\s*([^;]+);/gs;
      let uCount = 0;
      let sBufCount = 0;
      let sTexCount = 0;
      let texCount = 0;
      let bm;
      while ((bm = bindRe.exec(src)) !== null) {
        const addr = (bm[1] || '').trim();
        const typ = bm[2].replace(/\s+/g, ' ').trim();
        if (addr === 'uniform') uCount++;
        else if (addr.startsWith('storage')) sBufCount++;
        else if (typ.startsWith('texture_storage_')) {
          sTexCount++;
          assert.ok(
            /^texture_storage_2d(?:_array)?<(rgba8unorm|rgba16float),\s*write>$/.test(typ),
            `${file}: non-core or non-write-only storage texture type "${typ}"`,
          );
        } else if (typ.startsWith('texture_')) {
          texCount++;
        }
      }
      assert.ok(uCount <= 12, `${file}: uniform buffers ${uCount} > 12`);
      assert.ok(sBufCount <= 8, `${file}: storage buffers ${sBufCount} > 8 Core 1.0 minimum`);
      assert.ok(sTexCount <= 4, `${file}: storage textures ${sTexCount} > 4 Core 1.0 minimum`);
      assert.ok(texCount <= 16, `${file}: sampled textures ${texCount} > 16 Core 1.0 minimum`);
    }
  });

  it('s6k_astc.wgsl keeps single reused 256 B px[16] block buffer (mobile stack regression guard)', () => {
    const src = readFileSync(path.join(WGSL_DIR, 's6k_astc.wgsl'), 'utf8');
    const localBlockArrays = [...src.matchAll(/\bvar\s+\w+\s*:\s*array<vec4<f32>,\s*i32\(16\)>/g)];
    assert.equal(
      localBlockArrays.length,
      1,
      `Expected exactly 1 local 256 B px[16] array in s6k_astc.wgsl, found ${localBlockArrays.length}`,
    );
  });

  it('detector catches synthetic Naga/WebKit/baseline-WGSL violations (no vacuous passes)', () => {
    const badConst = auditWgslPortability('bad-const', 'const T : array<f32, 4> = array<f32, 4>(0.0,1.0,2.0,3.0); fn f(i: u32) -> f32 { return T[i]; }');
    assert.ok(badConst.some((v) => v.includes('runtime-indexed const array')), 'must flag runtime-indexed const array');

    const badParam = auditWgslPortability('bad-param', 'fn f(px : array<vec4<f32>, i32(16)>, i : u32) -> vec4<f32> { return px[i]; }');
    assert.ok(badParam.some((v) => v.includes('by-value fn array param')), 'must flag runtime-indexed by-value array param');

    const badSubPtr = auditWgslPortability('bad-subptr', 'fn g(a: ptr<function, array<vec4<f32>, 16>>) {} fn f() { var s: S; g(&(s.px)); }');
    assert.ok(badSubPtr.some((v) => v.includes('sub-object pointer argument')), 'must flag struct-member sub-object pointer argument');

    const badElemPtr = auditWgslPortability('bad-elemptr', 'fn g(a: ptr<function, f32>) {} fn f(i: u32) { var arr: array<f32, 4>; g(&(arr[i])); }');
    assert.ok(badElemPtr.some((v) => v.includes('sub-object pointer argument')), 'must flag non-atomic element pointer argument');

    const badSwitch = auditWgslPortability('bad-switch', 'fn f(x: u32) -> f32 { switch(x) { case 0u: { return 1.0; } } return 0.0; }');
    assert.ok(badSwitch.some((v) => v.includes('missing default')), 'must flag switch without default');

    const badPow = auditWgslPortability('bad-pow', 'fn f(x: f32) -> f32 { return pow(max(x, 0.0f), 0.333f); }');
    assert.ok(badPow.some((v) => v.includes('zero-base pow')), 'must flag zero-base pow');
  });
});
