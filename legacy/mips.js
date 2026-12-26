// Box-filtered mips for square power-of-two texture arrays, four levels per dispatch.
const halve = (format) => /* wgsl */`
@group(0) @binding(0) var src: texture_2d_array<f32>;
@group(0) @binding(1) var out1: texture_storage_2d_array<${format}, write>;
@group(0) @binding(2) var out2: texture_storage_2d_array<${format}, write>;
@group(0) @binding(3) var out3: texture_storage_2d_array<${format}, write>;
@group(0) @binding(4) var out4: texture_storage_2d_array<${format}, write>;
var<workgroup> tile: array<vec4f, 256>;
@compute @workgroup_size(16, 16) fn cs_mip_pow2(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) i: u32) {
  let p = id.xy * 2u;
  var v = .25 * (textureLoad(src, p, id.z, 0) + textureLoad(src, p + vec2u(1u, 0u), id.z, 0) + textureLoad(src, p + vec2u(0u, 1u), id.z, 0) + textureLoad(src, p + 1u, id.z, 0));
  textureStore(out1, id.xy, id.z, v);
  tile[i] = v;
  for (var s = 1u; s < 8u; s *= 2u) {
    workgroupBarrier();
    // Each surviving lane owns one 2 x 2 block, so no two lanes share a cell.
    let q = id.xy / (2u * s);
    if (all(q * 2u * s == id.xy)) {
      v = .25 * (tile[i] + tile[i + s] + tile[i + 16u * s] + tile[i + 17u * s]);
      tile[i] = v;
      if (s == 1u) { textureStore(out2, q, id.z, v); }
      else if (s == 2u) { textureStore(out3, q, id.z, v); }
      else { textureStore(out4, q, id.z, v); }
    }
  }
}
`;

export class MipGenerator {
  constructor(device, ledger) {
    Object.assign(this, { device, ledger, spares: [] });
  }

  /** Bind groups for every level of a square power-of-two texture, reusable each frame. */
  preparePow2(texture, width, height, mipLevelCount, layers = 1, format = 'rgba16float') {
    const { device } = this, dimension = '2d-array', plan = [];
    // Kept on the device: every generator shares one pipeline for each format.
    const pipeline = (device.mips ??= {})[format] ??= device.createComputePipeline({
      layout: 'auto', compute: { module: device.createShaderModule({ code: halve(format) }), entryPoint: 'cs_mip_pow2' },
    });
    // Levels past the last one write into a spare texel.
    const spare = this.ledger.createTexture({ size: [1, 1, 4 * layers], format, usage: GPUTextureUsage.STORAGE_BINDING });
    this.spares.push(spare);
    for (let base = 0; base < mipLevelCount - 1; base += 4) {
      plan.push({
        pipeline,
        group: device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [0, 1, 2, 3, 4].map((binding) => ({
            binding,
            resource: base + binding < mipLevelCount
              ? texture.createView({ dimension, baseMipLevel: base + binding, mipLevelCount: 1 })
              : spare.createView({ dimension, baseArrayLayer: (binding - 1) * layers, arrayLayerCount: layers }),
          })),
        }),
        size: [Math.ceil(width / (32 << base)), Math.ceil(height / (32 << base)), layers],
      });
    }
    return plan;
  }

  encode(pass, plan) {
    for (const { pipeline, group, size } of plan) {
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(...size);
    }
  }

  dispose() {
    for (const t of this.spares) t.destroy();
  }
}
