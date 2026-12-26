// Grows the ground pictures from numbers at start. A surface is a few hundred bent ellipses (atoms) and one small rule that invents
// the grain between them. A second rule, common to all surfaces, adds one octave at a time. Colour is kept as Y, Co, Cg on the way.
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i)), two = (x) => 2 ** x;

// Reads whole numbers from a file of the adaptive binary coder. k names the table of the questions; the chance of each answer is learnt per question.
const coder = (d) => {
  let lo = 0, hi = 2 ** 32 - 1, at = 4, x = (d[0] << 24 | d[1] << 16 | d[2] << 8 | d[3]) >>> 0;
  const tables = {}, table = (k) => tables[k] ??= [];
  const bit = (t, i) => { // no table: an even coin
    const c = t ? t[i] ??= [32768, 0] : [32768, 0], r = hi - lo, mid = lo + (r >>> 16) * c[0] + ((r & 65535) * c[0] >>> 16), b = +(x <= mid);
    if (b) hi = mid; else lo = mid + 1;
    for (; !((lo ^ hi) >>> 24); hi = (hi << 8 | 255) >>> 0) { x = (x << 8 | d[at++]) >>> 0; lo = lo << 8 >>> 0; }
    c[0] = Math.min(65000, Math.max(536, c[0] + Math.floor((65535 * b - c[0]) * 2 / (2 * c[1] + 3))));
    c[1] = Math.min(c[1] + 1, 40);
    return b;
  };
  const num = (k) => {
    const t = table(k);
    if (bit(t, 0)) return 0;
    const s = bit(t, 1);
    let n = 0, r = 1;
    while (bit(t, 2 + n)) n++;
    for (let j = n; j--;) r = r * 2 + bit(j > n - 3 && t, 40 + 4 * n + r);
    return s ? -r : r;
  };
  // A table whose numbers all have one step.
  const plain = (name, n) => { const s = two(num(name + 'step') / 2048); return range(n, (i) => num(name + (name == 'A' ? i % 4 : 0)) * s); };
  return [num, plain, bit, table];
};

/** The rule that adds an octave: ch channels, h hidden values. */
export function readCommon(d) {
  const [num, plain] = coder(d), ch = num('head'), h = num('head');
  return { ch, h, m: 0, A: plain('A', h * 4 * ch), t: plain('t', h), C: plain('C', ch * h), n: plain('n', ch - 3) };
}

/** One surface: 16 numbers per atom, the tables of its own rule, and what it adds to the common rule. */
export function readSurface(d) {
  const [num, plain, bit, learnt] = coder(d), [ch, h, m, levels] = range(4, () => num('head')), mean = range(3 + m, (i) => num('head') / (i < 3 ? 4096 : 1024)), fine = num('head'), atoms = [];
  for (let g = 0; g < 6; g++) for (let i = num('count'), z = 0; i--;) {
    const L = 13 - 2 * g, high = num('place' + g);
    let lo = 0, x = 0, y = 0, v = 0;
    for (let j = L; j--;) lo = lo * 2 + bit(j > L - 3 && learnt('lo' + g), j);
    z += high * two(L) + lo;
    for (let j = 0; j < 12; j++) { x |= (z >> 2 * j & 1) << j; y |= (z >> 2 * j + 1 & 1) << j; }
    // How finely each number is stored follows from the width, length, sharpness and strength of the atom.
    const w = (num('width' + g) - [40, 48, 52, 56, 60, 64][g]) / 8, r = num('ratio') / 4 + 1.5, k = num('sharp') / 2 + 2, W = two(w), l = W * two(r);
    const c = ['Y', 'Co', 'Cg', 'step'].map((n, j) => num(n + (g >> 1)) * two(-.55 * w - .4 * r) * two([-6.25, -7.08, -7.67, -5.83][j])), a = Math.log2(c.reduce((s, x) => s + Math.abs(x), .001));
    const b = Math.min(9, Math.max(2, Math.ceil(6.98 + .7 * w + 1.5 * r + .8 * a + .3 * k)));
    for (let j = 0; j < b; j++) v = v * 2 + bit(j < 3 && learnt('angle'), 8 * j + v);
    v *= Math.PI / two(b);
    const bend = num('bend') * two(-5 - .45 * w - 1.1 * r - .55 * a);
    atoms.push((x + .5) * two(g - 12), (y + .5) * two(g - 12), Math.cos(v), Math.sin(v), 1 / W, 1 / l, bend * l, two(k), ...c,
      ...range(3, (j) => j < m ? num('codes' + j) * two(-5.88 - .9 * w - .45 * r) : 0), Math.min(two(k), 2 + 80 / 1024 / W));
  }
  // Every column of a table has a step of its own, in half octaves.
  const table = (name, rows, cols) => {
    let e = 0;
    const s = range(cols, (j) => two((e += num('scale' + !!j)) / 2));
    return range(rows * cols, (i) => num(name + (name == 'A' ? i % 4 : name == 'C' ? +(i % cols < 3) : 0)) * s[i % cols]);
  };
  const R = { ch, h, m, levels, mean, atoms, A: table('A', h, 4 * ch), Z: table('Z', h, m), E: table('E', h, levels), t: table('t', h, 1) }, C = table('C', h, ch);
  R.C = range(ch * h, (i) => C[i % h * ch + (i / h | 0)]);
  R.n = table('n', levels, ch - 3);
  R.fine = plain('E', 2 * fine);
  return R;
}

const head = /* wgsl */`
@group(0) @binding(0) var<uniform> knob: array<vec4f, 5>;
@group(0) @binding(1) var now: texture_2d_array<f32>;
@group(0) @binding(2) var next: texture_storage_2d_array<rgba16float, write>;
@group(0) @binding(3) var wrap: sampler;
@group(0) @binding(4) var plan: texture_2d_array<f32>;
@group(0) @binding(5) var before: texture_2d_array<f32>;
// To the nearest 16-bit float: some cards cut the rest off, and the colour sinks a little at every step.
fn near(v: vec4f) -> vec4f { return bitcast<vec4f>((bitcast<vec4u>(v) + 4096u) & vec4u(0xffffe000u)); }
`;
const code = /* wgsl */`
@group(0) @binding(6) var<storage> atoms: array<mat4x4f>;
@group(0) @binding(7) var done: texture_storage_2d_array<rgba8unorm, write>;
fn at(p: vec3u) -> vec2f { return (vec2f(p.xy) + .5) / vec2f(textureDimensions(next)); }
// All atoms, at every pixel. An atom is a bent ellipse: colour inside, and a step across its axis.
@compute @workgroup_size(8, 8) fn cs_atoms(@builtin(global_invocation_id) p: vec3u) {
  var o = knob[0];
  var k = knob[1];
  for (var i = 0u; i < arrayLength(&atoms); i++) {
    let a = atoms[i];
    var d = at(p) - a[0].xy;
    d -= round(d);
    let v = (a[0].z * d.y - a[0].w * d.x) * a[1].y;
    let u = (a[0].z * d.x + a[0].w * d.y - a[1].z * min(v * v, 4.)) * a[1].x;
    let r = u * u + v * v;
    let e = a[3].w * (r - 1.);
    if (r > 4. && e > 14.) { continue; }
    let m = 1. / (1. + exp(min(e, 60.)));
    let f = max(0., 1. - r / 4.);
    o += vec4f(m * a[2].xyz, 0.) + vec4f(a[2].w * tanh(min(a[1].w * abs(u), 20.)) * sign(u) * f * f * f * f, 0., 0., 0.);
    k += m * vec4f(a[3].xyz, 0.);
  }
  textureStore(next, p.xy, 0, near(o));
  textureStore(next, p.xy, 1, near(k));
}
@compute @workgroup_size(8, 8) fn cs_half(@builtin(global_invocation_id) p: vec3u) {
  for (var g = 0; g < 2; g++) { textureStore(next, p.xy, g, near(textureSampleLevel(now, wrap, at(p), g, 0.))); }
}
fn noise(p: vec2u, c: u32) -> f32 {
  var h = p.x * 0x9E3779B1u + p.y * 0x85EBCA77u + (c + textureDimensions(next).x) * 0xC2B2AE3Du;
  h = (h ^ (h >> 15u)) * 0x2C1B3C6Du;
  h = (h ^ (h >> 12u)) * 0x297A2D39u;
  h ^= h >> 15u;
  return f32(h & 65535u) / 32767.5 - 1.;
}
fn noises(p: vec2u, g: u32) -> vec4f { return knob[1 + g] * vec4f(noise(p, g * 4u), noise(p, g * 4u + 1u), noise(p, g * 4u + 2u), noise(p, g * 4u + 3u)); }
// A new level: the state of the level before enlarged, plus what the atoms gain on this grid, plus noise. knob[0].x: 0 on the first level.
@compute @workgroup_size(8, 8) fn cs_start(@builtin(global_invocation_id) p: vec3u) {
  for (var g = 0u; g < 4u; g++) {
    var x = textureSampleLevel(now, wrap, at(p), g, 0.) * knob[0].x + noises(p.xy, g);
    if (g < 1u) { x += vec4f(textureLoad(plan, p.xy, 0, 0).rgb - textureSampleLevel(before, wrap, at(p), 0, 0.).rgb * knob[0].x, 0.); }
    textureStore(next, p.xy, g, near(x));
  }
}
// The common rule starts from the picture enlarged, with noise in the other channels. At the end the average over every 2 x 2 cells is set back to the picture before.
@compute @workgroup_size(8, 8) fn cs_wide(@builtin(global_invocation_id) p: vec3u) {
  for (var g = 0u; g < 3u; g++) { textureStore(next, p.xy, g, near(textureSampleLevel(now, wrap, at(p), 0, 0.) * f32(g < 1u) + noises(p.xy, g))); }
}
@compute @workgroup_size(8, 8) fn cs_keep(@builtin(global_invocation_id) p: vec3u) {
  textureStore(next, p.xy, 0, near(vec4f(textureLoad(now, p.xy, 0, 0).rgb + textureLoad(before, p.xy / 2, 0, 0).rgb - textureSampleLevel(now, wrap, (vec2f(p.xy / 2) * 2. + 1.) / vec2f(textureDimensions(now)), 0, 0.).rgb, 0.)));
}
// The picture less the one before it, and its square in the second layer. Halved down to one cell, they give the mean and the spread.
@compute @workgroup_size(8, 8) fn cs_square(@builtin(global_invocation_id) p: vec3u) {
  let y = textureLoad(now, p.xy, 0, 0) - textureSampleLevel(before, wrap, at(p), 0, 0.);
  textureStore(next, p.xy, 0, y);
  textureStore(next, p.xy, 1, y * y);
}
// Gives it the mean knob[0] and the spread knob[1].
@compute @workgroup_size(8, 8) fn cs_even(@builtin(global_invocation_id) p: vec3u) {
  let mu = textureLoad(plan, vec2u(), 0, 0);
  textureStore(next, p.xy, 0, near((textureLoad(now, p.xy, 0, 0) - mu) * knob[1] / sqrt(textureLoad(plan, vec2u(), 1, 0) - mu * mu + 1e-9) + knob[0]));
}
fn rgb(c: vec4f) -> vec3f { let b = c.x - (c.y + c.z) * .5; return vec3f(b + c.y, c.x + c.z * .5, b); }
// Colour, and the grain at the native 4K pitch in alpha: the inner half of the finer piece. Its tiles are shifted, so that no lattice shows.
@compute @workgroup_size(8, 8) fn cs_show(@builtin(global_invocation_id) p: vec3u) {
  textureStore(done, p.xy, 0, vec4f(rgb(textureLoad(now, p.xy, 0, 0)), textureLoad(before, 128u + ((p.xy + vec2u(79u, 101u) * (p.yx >> vec2u(8u))) & vec2u(255u)), 0, 0).x));
}
// The two cloths are one flat colour, knob[0]: Y, Co, Cg, 1 for knitted. What one sees of them is the grain in alpha.
@compute @workgroup_size(8, 8) fn cs_cloth(@builtin(global_invocation_id) p: vec3u) {
  let c = knob[0];
  let x = f32(p.x);
  let y = f32(p.y);
  let T = 6.2831853 / 1024.;
  let m = sin(T * (23. * x + 31. * y) + 2. * sin(T * (13. * y - 7. * x))) * sin(T * (29. * x - 19. * y) + 2. * sin(T * (11. * x + 17. * y)));
  // 96 waves with random directions near the measured ones: leather for the trim, loose fibre for the jersey.
  var s = 0.;
  for (var i = 1.; i < 97.; i += 1.) {
    let h = fract(i * vec3f(.7549, .5698, .618 * i));
    let g = sqrt(-2. * log(h.x + 1e-4)) * vec2f(cos(6.2831853 * h.y), sin(6.2831853 * h.y));
    var f = vec2f(60., 170.) * g;
    if (c.w < 1.) { f.x = 165. + 62. * g.x; f.y = 92. * g.y - .27 * f.x; }
    s += .1443 * sin(T * dot(round(f), vec2f(x, y)) + 6.2831853 * h.z);
  }
  // Rows of slanted loops, 95 a tile, each with a thin line below. The rows wander a little.
  let v = y + 1.2 * sin(T * (4. * x + y)) + .5 * sin(T * (13. * x - 6. * y) + 2.);
  let u = x + 1.5 * sin(T * (3. * y + 2. * x)) + .8 * sin(T * (11. * y - 5. * x) + 1.) + .45 * sin(T * (47. * y + 9. * x));
  let a = T * (86. * v + 176. * u);
  let b = T * 95. * v;
  let k = 5.6 * cos(a) + 1.9 * cos(b) + 4.2 * cos(a - b + 1.7) + 3.2 * cos(a + b - 1.56) + 2.4 * cos(2. * b - 1.59) + 1.4 * cos(3. * b) + .7 * cos(a - 2. * b - .4) + .5 * cos(a + 2. * b - 3.);
  textureStore(done, p.xy, 0, vec4f(rgb(c), .502 + select(18.2 * s * (.85 + .6 * m), 3.25 * (k * (1. + .3 * m) + 1.8 * s), c.w > 0.) / 255.));
}`;
// One step: x += C max(0, A [x, slope across, slope down, curvature] + Z codes + E + t time), G groups of four channels.
// Four samples between the texels carry the slopes and the curvature.
const grow = (G) => /* wgsl */`
const G = ${G}u;
struct Part { a: array<mat4x4f, 4u * G>, c: array<mat4x4f, G>, z: mat4x4f, t: vec4f }
@group(0) @binding(6) var<uniform> rule: array<Part, 32>;
@compute @workgroup_size(8, 8) fn cs_grow(@builtin(global_invocation_id) p: vec3u) {
  let e = 1. / vec2f(textureDimensions(now));
  let u = vec2f(p.xy) * e;
  let v = u + e;
  let k = vec4f(textureLoad(plan, p.xy, 1, 0).rgb, 1.);
  var x: array<vec4f, 4u * G>;
  var o: array<vec4f, G>;
  for (var g = 0u; g < G; g++) {
    let w = textureLoad(now, p.xy, g, 0);
    let a = textureSampleLevel(now, wrap, u, g, 0.);
    let b = textureSampleLevel(now, wrap, vec2f(v.x, u.y), g, 0.);
    let c = textureSampleLevel(now, wrap, vec2f(u.x, v.y), g, 0.);
    let d = textureSampleLevel(now, wrap, v, g, 0.);
    o[g] = w;
    x[4u * g] = w;
    x[4u * g + 1u] = (b + d - a - c) * .5;
    x[4u * g + 2u] = (c + d - a - b) * .5;
    x[4u * g + 3u] = (a + b + c + d) * .5 - 2. * w;
  }
  for (var n = 0u; n < u32(knob[0].y); n++) {
    var h = rule[n].z * k + rule[n].t * knob[0].x;
    for (var i = 0u; i < 4u * G; i++) { h += rule[n].a[i] * x[i]; }
    h = max(h, vec4f());
    for (var g = 0u; g < G; g++) { o[g] += rule[n].c[g] * h; }
  }
  for (var g = 0u; g < G; g++) { textureStore(next, p.xy, g, near(o[g])); }
}`;

/**
 * Fills layers of the photo array. common and files are the packed bytes, files[i] is empty where layer i keeps its photo. Layers 10 and 11 are cloth and need no file.
 * looks[i]: the spread of the fine grain of layer i, then the mean and the spread of its Y, Co, Cg.
 */
export async function growSurfaces(device, target, common, files, looks) {
  const { queue } = device, made = [], wrap = device.createSampler({ addressModeU: 'repeat', addressModeV: 'repeat', magFilter: 'linear', minFilter: 'linear' });
  const pipe = async (name, text = code, layout) => ({ name, pipe: await device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code: head + text }), entryPoint: name } }) });
  const [atoms, halve, start, wide, keep, square, even, show, cloth, grow4, grow3] = await Promise.all([...['cs_atoms', 'cs_half', 'cs_start', 'cs_wide', 'cs_keep', 'cs_square', 'cs_even', 'cs_show', 'cs_cloth'].map((e) => pipe(e)), pipe('cs_grow', grow(4)), pipe('cs_grow', grow(3))]);
  const keepUntilDone = (x) => (made.push(x), x);
  const texture = (n, layers) => keepUntilDone(device.createTexture({ size: [n, n, layers], format: 'rgba16float', usage: 15 })); // copy, bind and store
  const bytes = (a, usage) => { const b = keepUntilDone(device.createBuffer({ size: a.length * 4, usage: usage | 8 })); queue.writeBuffer(b, 0, new Float32Array(a)); return b; };
  const view = (t) => t && t.createView({ dimension: '2d-array' });
  let encoder;
  const run = (p, n, knob, now, next, plan, before, extra, done) => {
    const uses = { cs_atoms: [0, 2, 6], cs_half: [1, 2, 3], cs_start: [0, 1, 2, 3, 4, 5], cs_wide: [0, 1, 2, 3], cs_keep: [1, 2, 3, 5], cs_square: [1, 2, 3, 5], cs_even: [0, 1, 2, 4], cs_show: [1, 5, 7], cs_cloth: [0, 7], cs_grow: [0, 1, 2, 3, 4, 6] }[p.name];
    const all = [knob && { buffer: bytes(range(20, (i) => knob[i] || 0), 64) }, view(now), view(next), wrap, view(plan), view(before), extra && { buffer: extra }, done], pass = encoder.beginComputePass();
    pass.setPipeline(p.pipe);
    pass.setBindGroup(0, device.createBindGroup({ layout: p.pipe.getBindGroupLayout(0), entries: uses.map((binding) => ({ binding, resource: all[binding] })) }));
    pass.dispatchWorkgroups(Math.ceil(n / 8), Math.ceil(n / 8));
    pass.end();
  };
  // The numbers of a rule as the card wants them, per four hidden values: A 16 x 4G, C 4 x 4G, Z and E 16, t 4.
  const pack = ({ ch, h, m, A, C, Z, t }, E, G) => {
    const S = 80 * G + 20, W = new Float32Array(S * 32);
    for (let i = 0; i < h; i++) {
      const o = S * (i >> 2), r = i & 3;
      for (let j = 0; j < 4 * ch; j++) W[o + (j >> 4) * 64 + (j & 3) * 16 + (j >> 2 & 3) * 4 + r] = A[i * 4 * ch + j];
      for (let j = 0; j < ch; j++) W[o + 64 * G + (j >> 2) * 16 + r * 4 + (j & 3)] = C[j * h + i];
      for (let j = 0; j < 4; j++) W[o + 80 * G + j * 4 + r] = j < 3 ? j < m ? Z[i * m + j] : 0 : E(i);
      W[o + 80 * G + 16 + r] = t[i];
    }
    return bytes(W, 64);
  };
  // All surfaces use the same working textures: the atoms at each size, two states to step between, and the pictures of the common rule.
  const D = readCommon(common), sizes = [64, 128, 256, 512], plans = sizes.map((n) => texture(n, 2)), states = sizes.map((n) => [texture(n, 4), texture(n, 4)]);
  const wider = {}, none = texture(1, 4), cut = texture(128, 1), pairs = {}, small = range(10, (i) => texture(1 << i, 2));
  // One octave more by the common rule. late: 0 for 1024, 1 for the grids after it.
  const octave = (R, last, n, late) => {
    const [a, b, end] = wider[n] ??= [texture(n, 3), texture(n, 3), texture(n, 1)], rule = pack(D, (i) => R.fine[late * D.h + i], 3);
    run(wide, n, [0, 0, 0, 0, 0, 0, 0, ...D.n], last, a);
    for (let i = 0; i < 6; i++) run(grow3, n, [i / 6, D.h / 4], i & 1 ? b : a, i & 1 ? a : b, none, 0, rule);
    run(keep, n, 0, a, end, 0, last);
    return end;
  };
  const evened = (last, n, mean, spread, before) => {
    const [a, b] = pairs[n] ??= [texture(n, 2), texture(n, 1)];
    run(square, n, 0, last, a, 0, before);
    for (let i = Math.log2(n); i--;) run(halve, 1 << i, 0, 2 << i < n ? small[i + 1] : a, small[i]);
    run(even, n, [...mean, 0, ...spread], a, b, small[0]);
    return b;
  };
  const grown = (R, look, onto) => {
    const f = R.ch - 3;
    run(atoms, 512, [R.mean[0], R.mean[1], R.mean[2], 0, ...R.mean.slice(3)], 0, plans[3], 0, 0, bytes(R.atoms, 128));
    for (let l = 3; l--;) run(halve, sizes[l], 0, plans[l + 1], plans[l]);
    let last = none;
    sizes.forEach((n, l) => {
      const [a, b] = states[l], e = Math.min(l, R.levels - 1), rule = pack(R, (i) => R.E[i * R.levels + e], 4), steps = l < 3 ? 8 : 6;
      run(start, n, [l && 1, 0, 0, 0, 0, 0, 0, ...R.n.slice(e * f, (e + 1) * f)], last, a, plans[l], plans[Math.max(0, l - 1)]);
      for (let i = 0; i < steps; i++) run(grow4, n, [i / steps, R.h / 4], i & 1 ? b : a, i & 1 ? a : b, plans[l], 0, rule);
      last = a;
    });
    last = evened(octave(R, last, 1024, 0), 1024, look.slice(1, 4), look.slice(4), none);
    // The fine grain: a piece of 128 cells, two octaves further.
    encoder.copyTextureToTexture({ texture: last, origin: [416, 432] }, { texture: cut }, [128, 128]);
    const grain = evened(octave(R, octave(R, cut, 256, 1), 512, 1), 512, [.502, 0, 0], [look[0], 0, 0], cut);
    run(show, 1024, 0, last, 0, 0, grain, 0, onto);
  };
  for (const [layer, file] of files.entries()) if (layer > 9 || file.length) {
    const look = looks[layer], onto = target.createView({ dimension: '2d-array', baseArrayLayer: layer, arrayLayerCount: 1, mipLevelCount: 1 });
    encoder = device.createCommandEncoder();
    if (layer > 9) run(cloth, 1024, [...look.slice(1, 4), layer - 10], 0, 0, 0, 0, 0, onto);
    else grown(readSurface(file), look, onto);
    queue.submit([encoder.finish()]);
  }
  for (const x of made) x.destroy();
}
