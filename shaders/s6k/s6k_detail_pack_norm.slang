// Synth-6K v7.0 Single-Layout Uncompressed Detail Normal Staging Packer (shaders/s6k/s6k_detail_pack_norm.slang)
// Compiles cleanly to WGSL, SPIR-V 1.5 (Vulkan 1.2+, 0 Float16/Int16 caps!), GLSL 450, and HLSL SM 6.0 (DX12).
// Single-layout bindings: b0 (u_dp), t0 (dpSrc1), u0 (dpOutBuf).
// Packs RG8 (2 px/u32), RG16 (1 px/u32), or RGBA16F (1 px/2 u32) into a 256B-aligned staging buffer.

struct DetailPackCfg {
    uint4 dims;    // (srcW, srcH, strideU32, mode)
    float4 params; // (normalRange, srcOffX, srcOffY, 0)
};

[[vk::binding(0, 0)]] ConstantBuffer<DetailPackCfg> u_dp;
[[vk::binding(1, 0)]] Texture2D<float4> dpSrc1;
[[vk::binding(2, 0)]] RWStructuredBuffer<uint> dpOutBuf;

// Pure 32-bit IEEE-754 binary32 -> binary16 round-to-nearest-even (0 Float16/Int16 SPIR-V capabilities!)
uint dp_f32_to_f16(float v) {
    uint bits = asuint(v);
    uint sign = (bits >> 16u) & 0x8000u;
    uint exp  = (bits >> 23u) & 0xFFu;
    uint mant = bits & 0x007FFFFFu;
    if (exp == 0xFFu) {
        return sign | 0x7C00u | (mant != 0u ? 0x0200u : 0u);
    }
    int e = int(exp) - 112;
    if (e >= 31) return sign | 0x7C00u;
    if (e <= 0) {
        if (e < -10) return sign;
        uint m = (mant | 0x00800000u) >> uint(1 - e);
        uint rounded = m + 0x00000FFFu + ((m >> 13u) & 1u);
        return sign | (rounded >> 13u);
    }
    uint rounded = mant + 0x00000FFFu + ((mant >> 13u) & 1u);
    if ((rounded & 0x00800000u) != 0u) {
        rounded = 0u;
        e += 1;
        if (e >= 31) return sign | 0x7C00u;
    }
    return sign | (uint(e) << 10u) | (rounded >> 13u);
}

uint dp_pack2f16(float2 v) {
    return dp_f32_to_f16(v.x) | (dp_f32_to_f16(v.y) << 16u);
}

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_detail_pack_normal_buf(uint3 gid : SV_DispatchThreadID) {
    uint srcW = u_dp.dims.x;
    uint srcH = u_dp.dims.y;
    uint strideU32 = u_dp.dims.z;
    uint mode = u_dp.dims.w; // 0=rg8unorm (2 px/u32), 1=rg16unorm (1 px/u32), 2=rgba16float (1 px/2 u32)
    if (gid.y >= srcH) return;

    if (mode == 0u) {
        uint pairsX = (srcW + 1u) >> 1u;
        if (gid.x >= pairsX) return;
        uint x0 = gid.x * 2u;
        uint x1 = min(x0 + 1u, srcW - 1u);
        float4 n0 = clamp(dpSrc1.Load(int3(int(x0), int(gid.y), 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0));
        float4 n1 = clamp(dpSrc1.Load(int3(int(x1), int(gid.y), 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0));
        uint r0 = uint(clamp(round(n0.x * 255.0), 0.0, 255.0));
        uint g0 = uint(clamp(round(n0.y * 255.0), 0.0, 255.0));
        uint r1 = uint(clamp(round(n1.x * 255.0), 0.0, 255.0));
        uint g1 = uint(clamp(round(n1.y * 255.0), 0.0, 255.0));
        dpOutBuf[gid.y * strideU32 + gid.x] = r0 | (g0 << 8u) | (r1 << 16u) | (g1 << 24u);
        return;
    }

    if (gid.x >= srcW) return;
    float4 n = clamp(dpSrc1.Load(int3(int(gid.x), int(gid.y), 0)), float4(0.0, 0.0, 0.0, 0.0), float4(1.0, 1.0, 1.0, 1.0));
    if (mode == 1u) {
        uint r16 = uint(clamp(round(n.x * 65535.0), 0.0, 65535.0));
        uint g16 = uint(clamp(round(n.y * 65535.0), 0.0, 65535.0));
        dpOutBuf[gid.y * strideU32 + gid.x] = r16 | (g16 << 16u);
    } else {
        uint base = gid.y * strideU32 + gid.x * 2u;
        dpOutBuf[base] = dp_pack2f16(n.xy);
        dpOutBuf[base + 1u] = dp_pack2f16(float2(0.0, 1.0));
    }
}
