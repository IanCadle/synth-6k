// Synth-6K v2 Module D: Stage 3 Global 1024^2 Max-Height Pyramid & 512^2 Weathering PDE
// Simulates moisture retention, directional runoff advection, chemical patina/solubility,
// biological moss/lichen growth, and concavity talus accumulation.
// 4 storage buffers/stage, 0 B workgroup SRAM.

#include "s6k_common.slang"

struct PyrCfg {
    uint4 dims; // (srcW, dstW, srcOff, dstOff)
};

[[vk::binding(0, 0)]] ConstantBuffer<PresetCore> u_preset;
[[vk::binding(1, 0)]] ConstantBuffer<PyrCfg> u_pyr;
[[vk::binding(2, 0)]] StructuredBuffer<float> bufIn;
[[vk::binding(3, 0)]] RWStructuredBuffer<float> bufOut;
[[vk::binding(4, 0)]] StructuredBuffer<uint2> weathIn;
[[vk::binding(5, 0)]] RWStructuredBuffer<uint2> weathOut;

float p_f32(uint idx) {
    return u_preset.data[idx >> 2u][idx & 3u];
}

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_max_mip_down(uint3 gid : SV_DispatchThreadID) {
    uint dstW = u_pyr.dims.y;
    if (gid.x >= dstW || gid.y >= dstW) return;
    uint srcW = u_pyr.dims.x;
    uint sx = gid.x << 1u;
    uint sy = gid.y << 1u;
    uint sOff = u_pyr.dims.z;
    float h00 = bufOut[sOff + sy * srcW + sx];
    float h10 = bufOut[sOff + sy * srcW + min(sx + 1u, srcW - 1u)];
    float h01 = bufOut[sOff + min(sy + 1u, srcW - 1u) * srcW + sx];
    float h11 = bufOut[sOff + min(sy + 1u, srcW - 1u) * srcW + min(sx + 1u, srcW - 1u)];
    bufOut[u_pyr.dims.w + gid.y * dstW + gid.x] = max(max(h00, h10), max(h01, h11));
}

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_pde_init(uint3 gid : SV_DispatchThreadID) {
    uint N = u_pyr.dims.x;
    if (gid.x >= N || gid.y >= N) return;
    uint idx = gid.y * N + gid.x;
    uint hOff = u_pyr.dims.z;
    uint m = N - 1u;
    float hc = bufIn[hOff + idx];
    float hl = bufIn[hOff + gid.y * N + ((gid.x + m) & m)];
    float hr = bufIn[hOff + gid.y * N + ((gid.x + 1u) & m)];
    float hu = bufIn[hOff + ((gid.y + m) & m) * N + gid.x];
    float hd = bufIn[hOff + ((gid.y + 1u) & m) * N + gid.x];
    float lap = 0.25 * (hl + hr + hu + hd) - hc;
    float curv = clamp(lap * max(p_f32(1206u), 1.0), -1.0, 1.0);
    float W0 = clamp(p_f32(8u) + max(curv, 0.0) * 0.45, 0.0, 1.0);
    float C0 = clamp(max(-curv, 0.0) * 0.25, 0.0, 1.0);
    float B0 = clamp(max(curv, 0.0) * p_f32(1205u) * 0.40, 0.0, 1.0);
    float T0 = clamp(max(curv, 0.0) * 0.35, 0.0, 1.0);
    weathOut[idx] = uint2(pack2f16(float2(W0, C0)), pack2f16(float2(B0, T0)));
}

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_pde_step(uint3 gid : SV_DispatchThreadID) {
    uint N = u_pyr.dims.x;
    if (gid.x >= N || gid.y >= N) return;
    uint m = N - 1u;
    uint x = gid.x;
    uint y = gid.y;
    uint idx = y * N + x;
    uint hOff = u_pyr.dims.z;

    uint2 stC = weathIn[idx];
    float2 wcC = unpack2f16(stC.x);
    float2 btC = unpack2f16(stC.y);

    uint2 stL = weathIn[y * N + ((x + m) & m)];
    uint2 stR = weathIn[y * N + ((x + 1u) & m)];
    uint2 stU = weathIn[((y + m) & m) * N + x];
    uint2 stD = weathIn[((y + 1u) & m) * N + x];

    float2 wcAvg = 0.25 * (unpack2f16(stL.x) + unpack2f16(stR.x) + unpack2f16(stU.x) + unpack2f16(stD.x));
    float2 btAvg = 0.25 * (unpack2f16(stL.y) + unpack2f16(stR.y) + unpack2f16(stU.y) + unpack2f16(stD.y));

    float hc = bufIn[hOff + idx];
    float hl = bufIn[hOff + y * N + ((x + m) & m)];
    float hr = bufIn[hOff + y * N + ((x + 1u) & m)];
    float hu = bufIn[hOff + ((y + m) & m) * N + x];
    float hd = bufIn[hOff + ((y + 1u) & m) * N + x];
    float concavity = clamp((0.25 * (hl + hr + hu + hd) - hc) * max(p_f32(1206u), 1.0), -1.0, 1.0);

    float diff_w   = clamp(p_f32(1207u), 0.05, 0.24);
    float retain   = clamp(p_f32(1203u), 0.0, 1.0);
    float sol_rate = clamp(p_f32(1204u), 0.0, 1.0);
    float bio_rate = clamp(p_f32(1205u), 0.0, 1.0);
    float tal_rate = clamp(p_f32(1200u), 0.0, 1.0);

    float rgx = p_f32(1201u);
    float rgy = p_f32(1202u);
    uint sx_up = uint((int(x) - int(round(sign(rgx))) + int(N)) & int(m));
    uint sy_up = uint((int(y) - int(round(sign(rgy))) + int(N)) & int(m));
    float w_up = unpack2f16(weathIn[sy_up * N + sx_up].x).x;
    float adv = clamp(length(float2(rgx, rgy)) * 0.22, 0.0, 0.25);

    float W_next = clamp(lerp(wcC.x, wcAvg.x, diff_w) + adv * (w_up - wcC.x) + 0.12 * retain * max(concavity, 0.0) - 0.04 * max(-concavity, 0.0), 0.0, 1.0);
    float C_next = clamp(lerp(wcC.y, wcAvg.y, 0.10) + 0.15 * sol_rate * W_next * clamp(0.5 - concavity, 0.0, 1.0), 0.0, 1.0);
    float B_grow = bio_rate * W_next * (1.0 - btC.x) * clamp(0.35 + concavity, 0.0, 1.0);
    float B_next = clamp(lerp(btC.x, btAvg.x, 0.12) + 0.14 * B_grow, 0.0, 1.0);
    float T_next = clamp(lerp(btC.y, btAvg.y, 0.18) + 0.18 * tal_rate * max(concavity, 0.0), 0.0, 1.0);

    weathOut[idx] = uint2(pack2f16(float2(W_next, C_next)), pack2f16(float2(B_next, T_next)));
}
