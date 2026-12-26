// Synth-6K v2 Module A: Centered 6-Tap Paraunitary Orthogonal Pollen DTCWT (offset = -2)
// 4 storage buffers, 0 B workgroup SRAM, bit-exact W*W = I (< 5e-8).

static const float INV_SQRT2 = 0.7071067811865475;

struct FilterBank {
    float4 taps[12]; // 48 f32s = 192 B
};

struct DwtCfg {
    uint4 dims;
    uint4 aux;
    float4 faux;
};

[[vk::binding(0, 0)]] ConstantBuffer<FilterBank> u_flt;
[[vk::binding(1, 0)]] ConstantBuffer<DwtCfg> u_dwt;
[[vk::binding(2, 0)]] StructuredBuffer<float> srcA;
[[vk::binding(3, 0)]] StructuredBuffer<float> srcB;
[[vk::binding(4, 0)]] RWStructuredBuffer<float> dstA;
[[vk::binding(5, 0)]] RWStructuredBuffer<float> dstB;

float flt_f32(uint idx) {
    return u_flt.taps[idx >> 2u][idx & 3u];
}

float tap_h0(uint level, uint tree, uint m) {
    uint bank = (level == 1u ? 0u : 4u) + (tree != 0u ? 2u : 0u);
    return flt_f32(bank * 6u + m);
}

float tap_h1(uint level, uint tree, uint m) {
    uint bank = (level == 1u ? 1u : 5u) + (tree != 0u ? 2u : 0u);
    return flt_f32(bank * 6u + m);
}

uint pmod_u32(int v, uint n) {
    int ni = int(n);
    int r = v % ni;
    return uint(r < 0 ? r + ni : r);
}

[shader("compute")]
[numthreads(16, 16, 1)]
void cs_dwt_row_ana(uint3 gid : SV_DispatchThreadID) {
    uint W = u_dwt.dims.x;
    uint H = u_dwt.dims.y;
    uint halfW = W >> 1u;
    if (gid.x >= halfW || gid.y >= H) return;
    uint level = u_dwt.dims.z;
    uint tree = u_dwt.dims.w;
    uint srcOff = u_dwt.aux.x + gid.y * W;
    float sc = u_dwt.faux.x;

    int baseX = int(gid.x << 1u) - 2;
    float s0 = 0.0;
    float s1 = 0.0;
    for (uint m = 0u; m < 6u; m++) {
        uint x = pmod_u32(baseX + int(m), W);
        float v = srcA[srcOff + x] * sc;
        s0 += tap_h0(level, tree, m) * v;
        s1 += tap_h1(level, tree, m) * v;
    }
    uint outIdx = gid.y * halfW + gid.x;
    dstA[outIdx] = s0;
    dstB[outIdx] = s1;
}

[shader("compute")]
[numthreads(16, 16, 1)]
void cs_dwt_col_ana(uint3 gid : SV_DispatchThreadID) {
    uint W = u_dwt.dims.x;
    uint H = u_dwt.dims.y;
    uint halfH = H >> 1u;
    if (gid.x >= W || gid.y >= halfH) return;
    uint level = u_dwt.dims.z;
    uint tree = u_dwt.dims.w;
    uint dst0Off = u_dwt.aux.y;
    uint dst1Off = u_dwt.aux.z;
    uint sameDst = u_dwt.aux.w;

    int baseY = int(gid.y << 1u) - 2;
    float s0 = 0.0;
    float s1 = 0.0;
    for (uint m = 0u; m < 6u; m++) {
        uint y = pmod_u32(baseY + int(m), H);
        float v = srcA[y * W + gid.x];
        s0 += tap_h0(level, tree, m) * v;
        s1 += tap_h1(level, tree, m) * v;
    }
    uint localIdx = gid.y * W + gid.x;
    if (sameDst != 0u) {
        dstA[dst0Off + localIdx] = s0;
        dstA[dst1Off + localIdx] = s1;
    } else {
        dstA[dst0Off + localIdx] = s0;
        dstB[dst1Off + localIdx] = s1;
    }
}

[shader("compute")]
[numthreads(256, 1, 1)]
void cs_dtcwt_bfly_fwd(uint3 gid : SV_DispatchThreadID) {
    uint n = u_dwt.dims.x;
    if (gid.x >= n) return;
    uint off = u_dwt.aux.x;
    uint i = gid.x;
    float a = dstA[off + 0u * n + i];
    float b = dstA[off + 1u * n + i];
    float c = dstA[off + 2u * n + i];
    float d = dstA[off + 3u * n + i];
    dstA[off + 0u * n + i] = (a - b) * INV_SQRT2;
    dstA[off + 1u * n + i] = (c + d) * INV_SQRT2;
    dstA[off + 2u * n + i] = (a + b) * INV_SQRT2;
    dstA[off + 3u * n + i] = (c - d) * INV_SQRT2;
}

[shader("compute")]
[numthreads(256, 1, 1)]
void cs_dtcwt_bfly_inv(uint3 gid : SV_DispatchThreadID) {
    uint n = u_dwt.dims.x;
    if (gid.x >= n) return;
    uint off = u_dwt.aux.x;
    uint i = gid.x;
    float r0 = dstA[off + 0u * n + i];
    float i0 = dstA[off + 1u * n + i];
    float r1 = dstA[off + 2u * n + i];
    float i1 = dstA[off + 3u * n + i];
    dstA[off + 0u * n + i] = (r0 + r1) * INV_SQRT2;
    dstA[off + 1u * n + i] = (r1 - r0) * INV_SQRT2;
    dstA[off + 2u * n + i] = (i0 + i1) * INV_SQRT2;
    dstA[off + 3u * n + i] = (i0 - i1) * INV_SQRT2;
}

[shader("compute")]
[numthreads(16, 16, 1)]
void cs_dwt_col_syn(uint3 gid : SV_DispatchThreadID) {
    uint W = u_dwt.dims.x;
    uint H = u_dwt.dims.y;
    if (gid.x >= W || gid.y >= H) return;
    uint halfH = H >> 1u;
    uint level = u_dwt.dims.z;
    uint tree = u_dwt.dims.w;
    uint off0 = u_dwt.aux.x;
    uint off1 = u_dwt.aux.y;

    int y = int(gid.y);
    uint par = uint(y & 1);
    float acc = 0.0;
    for (uint t = 0u; t < 3u; t++) {
        uint m = par + t * 2u;
        int gy = (y + 2 - int(m)) >> 1;
        uint gyW = pmod_u32(gy, halfH);
        uint idx = gyW * W + gid.x;
        acc += tap_h0(level, tree, m) * srcA[off0 + idx]
             + tap_h1(level, tree, m) * srcB[off1 + idx];
    }
    dstA[gid.y * W + gid.x] = acc;
}

[shader("compute")]
[numthreads(16, 16, 1)]
void cs_dwt_row_syn(uint3 gid : SV_DispatchThreadID) {
    uint W = u_dwt.dims.x;
    uint H = u_dwt.dims.y;
    if (gid.x >= W || gid.y >= H) return;
    uint halfW = W >> 1u;
    uint level = u_dwt.dims.z;
    uint tree = u_dwt.dims.w;
    uint dstOff = u_dwt.aux.z;
    uint accum = u_dwt.aux.w;
    float sc = u_dwt.faux.x;

    int x = int(gid.x);
    uint par = uint(x & 1);
    uint rowOff = gid.y * halfW;
    float acc = 0.0;
    for (uint t = 0u; t < 3u; t++) {
        uint m = par + t * 2u;
        int gx = (x + 2 - int(m)) >> 1;
        uint gxW = pmod_u32(gx, halfW);
        uint idx = rowOff + gxW;
        acc += tap_h0(level, tree, m) * srcA[idx]
             + tap_h1(level, tree, m) * srcB[idx];
    }
    uint outIdx = dstOff + gid.y * W + gid.x;
    float v = acc * sc;
    if (accum != 0u) dstA[outIdx] = dstA[outIdx] + v;
    else dstA[outIdx] = v;
}
