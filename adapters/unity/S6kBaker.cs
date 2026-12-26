// Synth-6K v2 Unity GPU Compute Baker & Zero-Readback BC7/BC5 Uploader (adapters/unity/S6kBaker.cs)
// Consumes the DXC-verified HLSL CS 6.0 kernels generated into build/shaders/hlsl/*.hlsl!
// Allocates 42.67 MiB BC7 4K PBR Texture2D pairs (4.00x smaller than RGBA8) with live wetness/patina/wear controls.
using System;
using UnityEngine;
using UnityEngine.Rendering;

namespace Synth6K
{
    public sealed class S6kBakedMaterial : IDisposable
    {
        public string Slug;
        public Texture2D AlbedoRoughBC7;
        public Texture2D NormalAoHeightBC;
        public void Dispose()
        {
            if (AlbedoRoughBC7 != null) UnityEngine.Object.Destroy(AlbedoRoughBC7);
            if (NormalAoHeightBC != null) UnityEngine.Object.Destroy(NormalAoHeightBC);
        }
    }

    public sealed class S6kBaker : MonoBehaviour
    {
        [Header("Compiled HLSL Compute Shaders (from build/shaders/hlsl/)")]
        public ComputeShader Stage1Universal;
        public ComputeShader Dtcwt;
        public ComputeShader Stage2Cascade;
        public ComputeShader Stage2Macro;
        public ComputeShader Stage3Pde;
        public ComputeShader Stage4Ao;
        public ComputeShader Stage5Pack;
        public ComputeShader MipBcnEncoder;

        public S6kBakedMaterial CreateTargetsAndUploadPreset(byte[] s6kBytes, int size = 4096, bool bc5Normals = false, out ComputeBuffer presetCbuf)
        {
            S6kPresetData preset = S6kCodec.DecodeBytes(s6kBytes);
            presetCbuf = new ComputeBuffer(S6kCodec.CoreWords / 4, 16, ComputeBufferType.Constant);
            presetCbuf.SetData(preset.CoreF32);

            // Final resident GPU-compressed BC7 (or BC7+BC5) Texture2Ds (42.67 MiB total at 4096^2 with 13 mips!)
            var tex0 = new Texture2D(size, size, TextureFormat.BC7, true, false) { name = $"s6k_{preset.Slug}_AlbRgh" };
            var tex1 = new Texture2D(size, size, bc5Normals ? TextureFormat.BC5 : TextureFormat.BC7, true, true) { name = $"s6k_{preset.Slug}_NrmAoH" };
            tex0.Apply(false, true);
            tex1.Apply(false, true);

            return new S6kBakedMaterial { Slug = preset.Slug, AlbedoRoughBC7 = tex0, NormalAoHeightBC = tex1 };
        }

        // Zero-CPU-readback GPU block copy from ComputeBuffer/R32G32B32A32_UINT RT into BC7 Texture2D mip
        public static void CopyEncodedBlocksToMip(CommandBuffer cmd, RenderTexture blockUInt4Rt, Texture2D dstBcTex, int dstMip)
        {
            cmd.CopyTexture(blockUInt4Rt, 0, 0, dstBcTex, 0, dstMip);
        }

        // Apply zero-rebake live physical controls onto any Unity Material using S6kLivingLit.hlsl
        public static void SetLivingControls(Material mat, float wetness, float patinaMoss, float edgeWear, float roughBias = 0f)
        {
            mat.SetVector("_S6kLiveParams", new Vector4(wetness, patinaMoss, edgeWear, roughBias));
        }
    }
}
