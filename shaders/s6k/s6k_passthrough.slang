// Synth-6K v7.0 Single-Layout Passthrough Resample & Mip Compute Kernels (shaders/s6k/s6k_passthrough.slang)
// Compiles cleanly to WGSL, SPIR-V 1.5 (Vulkan 1.2+), GLSL 450, and HLSL SM 6.0 (DX12).
// Single-layout bindings: b0 (u_pt), t0 (ptSrc), u0 (ptDst).

#include "s6k_common.slang"

struct PtCfg {
    uint4 dims;  // (dstW, dstH, srcW, srcH)
    uint4 flags; // (dstSrgb, wrap, srcDecSrgb, 0)
};

[[vk::binding(0, 0)]] ConstantBuffer<PtCfg> u_pt;
[[vk::binding(1, 0)]] Texture2D<float4> ptSrc;
[[vk::binding(2, 0)]] [[vk::image_format("rgba8")]] WTexture2D<float4> ptDst;

float4 pt_load(int2 p, int2 srcDim, bool wrap, bool decSrgb) {
    int2 c;
    if (wrap) {
        c = int2(pmod_i32(p.x, srcDim.x), pmod_i32(p.y, srcDim.y));
    } else {
        c = clamp(p, int2(0, 0), srcDim - int2(1, 1));
    }
    float4 v = ptSrc.Load(int3(c, 0));
    if (decSrgb) {
        return float4(srgb_to_linear(v.rgb), v.a);
    }
    return v;
}

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_pt_resample(uint3 gid : SV_DispatchThreadID) {
    uint dstW = u_pt.dims.x;
    uint dstH = u_pt.dims.y;
    if (gid.x >= dstW || gid.y >= dstH) return;

    uint srcW = u_pt.dims.z;
    uint srcH = u_pt.dims.w;
    bool dstSrgb = u_pt.flags.x != 0u;
    bool wrap = u_pt.flags.y != 0u;
    bool srcDec = u_pt.flags.z != 0u;

    if (dstW == srcW && dstH == srcH && srcDec == dstSrgb) {
        float4 v = ptSrc.Load(int3(int2(gid.xy), 0));
        ptDst.Store(gid.xy, clamp(v, float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0)));
        return;
    }

    int2 srcDim = int2(int(srcW), int(srcH));
    float2 uv = (float2(gid.xy) + 0.5) / float2(float(dstW), float(dstH));
    float2 sp = uv * float2(float(srcW), float(srcH)) - 0.5;
    int2 p0 = int2(floor(sp));
    float2 f = sp - floor(sp);

    float4 c00 = pt_load(p0 + int2(0, 0), srcDim, wrap, srcDec);
    float4 c10 = pt_load(p0 + int2(1, 0), srcDim, wrap, srcDec);
    float4 c01 = pt_load(p0 + int2(0, 1), srcDim, wrap, srcDec);
    float4 c11 = pt_load(p0 + int2(1, 1), srcDim, wrap, srcDec);
    float4 blended = lerp(lerp(c00, c10, f.x), lerp(c01, c11, f.x), f.y);
    float3 rgbOut = dstSrgb ? linear_to_srgb(blended.rgb) : blended.rgb;
    ptDst.Store(gid.xy, clamp(float4(rgbOut, blended.a), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0)));
}

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_pt_mip(uint3 gid : SV_DispatchThreadID) {
    uint dstW = u_pt.dims.x;
    uint dstH = u_pt.dims.y;
    if (gid.x >= dstW || gid.y >= dstH) return;

    uint srcW = u_pt.dims.z;
    uint srcH = u_pt.dims.w;
    int2 srcDim = int2(int(srcW), int(srcH));
    bool srgb = u_pt.flags.x != 0u;
    float4 avg;
    if (srcW == dstW * 2u && srcH == dstH * 2u) {
        int2 b = int2(gid.xy * 2u);
        float4 c00 = pt_load(b + int2(0, 0), srcDim, false, srgb);
        float4 c10 = pt_load(b + int2(1, 0), srcDim, false, srgb);
        float4 c01 = pt_load(b + int2(0, 1), srcDim, false, srgb);
        float4 c11 = pt_load(b + int2(1, 1), srcDim, false, srgb);
        avg = 0.25 * (c00 + c10 + c01 + c11);
    } else {
        // Exact 1D separable box-filter coverage weights for odd/non-POT extents!
        float aX = float(gid.x) * float(srcW) / float(dstW);
        float bX = float(gid.x + 1u) * float(srcW) / float(dstW);
        float aY = float(gid.y) * float(srcH) / float(dstH);
        float bY = float(gid.y + 1u) * float(srcH) / float(dstH);
        int x0 = int(floor(aX));
        int x1 = min(min(int(ceil(bX)) - 1, int(srcW) - 1), x0 + 3);
        int y0 = int(floor(aY));
        int y1 = min(min(int(ceil(bY)) - 1, int(srcH) - 1), y0 + 3);
        float4 acc = float4(0.0, 0.0, 0.0, 0.0);
        float wSum = 0.0;
        for (int iy = y0; iy <= y1; iy++) {
            float wy = max(min(float(iy + 1), bY) - max(float(iy), aY), 0.0);
            if (wy <= 1e-6) continue;
            for (int ix = x0; ix <= x1; ix++) {
                float wx = max(min(float(ix + 1), bX) - max(float(ix), aX), 0.0);
                if (wx <= 1e-6) continue;
                float w = wx * wy;
                acc += w * pt_load(int2(ix, iy), srcDim, false, srgb);
                wSum += w;
            }
        }
        avg = acc / max(wSum, 1e-6);
    }
    float3 rgbOut = srgb ? linear_to_srgb(avg.rgb) : avg.rgb;
    ptDst.Store(gid.xy, clamp(float4(rgbOut, avg.a), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0)));
}
