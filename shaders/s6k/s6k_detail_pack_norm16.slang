// Synth-6K v7.0 Single-Layout Direct 16-Bit Normal-From-State Packer (shaders/s6k/s6k_detail_pack_norm16.slang)
// Compiles cleanly to WGSL, SPIR-V 1.5 (Vulkan 1.2+, 0 Float16/Int16 caps!), GLSL 450, and HLSL SM 6.0 (DX12).
// Single-layout bindings: b0 (u_dp), t0 (dpWeights), t1 (dpState), u0 (dpOutStateBuf).

#include "s6k_common.slang"

struct DetailPackCfg {
    uint4 dims;    // (srcW, srcH, strideU32, mode)
    float4 params; // (normalRange, srcOffX, srcOffY, 0)
};

[[vk::binding(0, 0)]] ConstantBuffer<DetailPackCfg> u_dp;
[[vk::binding(1, 0)]] StructuredBuffer<float4> dpWeights;
[[vk::binding(2, 0)]] Texture2DArray<float4> dpState;
[[vk::binding(3, 0)]] RWStructuredBuffer<uint> dpOutStateBuf;

// Pure 32-bit IEEE-754 binary32 -> binary16 round-to-nearest-even (0 Float16/Int16 SPIR-V capabilities!)
uint dp16_f32_to_f16(float v) {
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

uint dp16_pack2f16(float2 v) {
    return dp16_f32_to_f16(v.x) | (dp16_f32_to_f16(v.y) << 16u);
}

[shader("compute")]
[numthreads(8, 8, 1)]
void cs_detail_pack_normal16_state(uint3 gid : SV_DispatchThreadID) {
    uint srcW = u_dp.dims.x;
    uint srcH = u_dp.dims.y;
    uint strideU32 = u_dp.dims.z;
    uint mode = u_dp.dims.w; // 1=rg16unorm, 2=rgba16float
    if (gid.x >= srcW || gid.y >= srcH) return;

    int sx = int(gid.x) + int(round(u_dp.params.y));
    int sy = int(gid.y) + int(round(u_dp.params.z));
    float4 g1 = dpState.Load(int4(sx, sy, 1, 0));
    float4 p1 = dpWeights[1u] + dpWeights[3u] * g1;
    float2 nxy = clamp_normal_disk(p1.xy, 0.96);
    float nr = u_dp.params.x > 0.0 ? clamp(u_dp.params.x, 0.05, 1.0) : 1.0;
    float2 nEnc = (nr < 0.9999) ? clamp(nxy / nr, float2(-1.0, -1.0), float2(1.0, 1.0)) : nxy;
    float2 n01 = clamp(float2(0.5, 0.5) + 0.5 * nEnc, float2(0.0, 0.0), float2(1.0, 1.0));

    if (mode == 1u) {
        uint r16 = uint(clamp(round(n01.x * 65535.0), 0.0, 65535.0));
        uint g16 = uint(clamp(round(n01.y * 65535.0), 0.0, 65535.0));
        dpOutStateBuf[gid.y * strideU32 + gid.x] = r16 | (g16 << 16u);
    } else {
        uint base = gid.y * strideU32 + gid.x * 2u;
        dpOutStateBuf[base] = dp16_pack2f16(n01);
        dpOutStateBuf[base + 1u] = dp16_pack2f16(float2(0.0, 1.0));
    }
}
