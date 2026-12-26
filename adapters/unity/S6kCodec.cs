// Synth-6K v2 Universal Binary Container (.s6k) Decoder for Unity / .NET (C#)
// Zero dependencies — bit-exact S6K2 header, CRC32C, ABAC32 adaptive range coder,
// and IEEE-754 f16 delta+byte-plane transpose -> float[2176] + Ultra sections.
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace Synth6K
{
    public sealed class S6kPresetData
    {
        public string Slug;
        public ushort Profile;
        public ushort Flags;
        public uint Seed;
        public float PhysSizeM;
        public float HeightScaleM;
        public float[] CoreF32;
        public Dictionary<string, float[]> Sections = new Dictionary<string, float[]>();
    }

    public static class S6kCodec
    {
        public const uint Magic = 0x324B3653u; // "S6K2"
        public const int CoreWords = 2176;
        private const int OtKnots1Word = 1456;
        private const int OtKnots2Word = 1792;

        private const ushort CodecRawF32 = 0;
        private const ushort CodecF16DeltaTranspose = 1;
        private const ushort CodecAbac32F16 = 2;

        private static readonly uint[] CrcTable = BuildCrcTable();

        private static uint[] BuildCrcTable()
        {
            var t = new uint[256];
            for (uint i = 0; i < 256; i++)
            {
                uint c = i;
                for (int k = 0; k < 8; k++) c = (c & 1u) != 0 ? (0x82F63B78u ^ (c >> 1)) : (c >> 1);
                t[i] = c;
            }
            return t;
        }

        public static uint Crc32C(byte[] bytes, int start, int end)
        {
            uint c = 0xFFFFFFFFu;
            for (int i = start; i < end; i++) c = CrcTable[(c ^ bytes[i]) & 0xFF] ^ (c >> 8);
            return c ^ 0xFFFFFFFFu;
        }

        public static float F16ToF32(ushort h)
        {
            uint s = (uint)(h & 0x8000) << 16;
            uint e = (uint)((h >> 10) & 0x1F);
            uint m = (uint)(h & 0x03FF);
            uint bits;
            if (e == 0)
            {
                if (m == 0) bits = s;
                else
                {
                    int ee = -14;
                    while ((m & 0x0400) == 0) { m <<= 1; ee--; }
                    bits = s | (uint)((ee + 127) << 23) | ((m & 0x03FFu) << 13);
                }
            }
            else if (e == 31) bits = s | 0x7F800000u | (m << 13);
            else bits = s | ((e + 112u) << 23) | (m << 13);
            return BitConverter.ToSingle(BitConverter.GetBytes(bits), 0);
        }

        public static byte[] Abac32Decode(byte[] packed, int offset, int length, int rawLen)
        {
            uint lo = 0u, hi = 0xFFFFFFFFu;
            int at = 4;
            uint x = ((uint)(length > 0 ? packed[offset] : 0) << 24)
                   | ((uint)(length > 1 ? packed[offset + 1] : 0) << 16)
                   | ((uint)(length > 2 ? packed[offset + 2] : 0) << 8)
                   | (uint)(length > 3 ? packed[offset + 3] : 0);

            int[] pZeroP = new int[16], pZeroN = new int[16];
            int[] pHiP = new int[256], pHiN = new int[256];
            int[] pLoP = new int[256], pLoN = new int[256];
            for (int i = 0; i < 16; i++) pZeroP[i] = 32768;
            for (int i = 0; i < 256; i++) { pHiP[i] = 32768; pLoP[i] = 32768; }

            int DecBit(int[] probs, int[] counts, int idx)
            {
                uint r = hi - lo;
                uint p = (uint)probs[idx];
                uint mid = lo + (r >> 16) * p + (((r & 0xFFFFu) * p) >> 16);
                int b = x <= mid ? 1 : 0;
                if (b == 1) hi = mid;
                else lo = mid + 1u;
                while (((lo ^ hi) >> 24) == 0u)
                {
                    byte nb = at < length ? packed[offset + at++] : (byte)0;
                    x = (x << 8) | nb;
                    lo <<= 8;
                    hi = (hi << 8) | 0xFFu;
                }
                int num = (65535 * b - probs[idx]) * 2;
                int den = 2 * counts[idx] + 3;
                int delta = num >= 0 ? (num / den) : -((-num + den - 1) / den); // exact Math.floor
                probs[idx] = Math.Min(65000, Math.Max(536, probs[idx] + delta));
                counts[idx] = Math.Min(counts[idx] + 1, 48);
                return b;
            }

            var output = new byte[rawLen];
            int half = rawLen >> 1;
            int zRun = 0;
            for (int i = 0; i < rawLen; i++)
            {
                int plane = i < half ? 0 : 1;
                if (DecBit(pZeroP, pZeroN, (plane << 3) | Math.Min(zRun, 7)) == 1)
                {
                    output[i] = 0;
                    zRun++;
                    continue;
                }
                zRun = 0;
                int[] tp = plane == 0 ? pHiP : pLoP;
                int[] tn = plane == 0 ? pHiN : pLoN;
                int node = 1;
                for (int bit = 7; bit >= 0; bit--)
                {
                    node = (node << 1) | DecBit(tp, tn, node);
                }
                output[i] = (byte)(node & 0xFF);
            }
            return output;
        }

        private static float[] DecodeF16Plane(byte[] plane, int words, bool isCore)
        {
            var u16 = new ushort[words];
            for (int i = 0; i < words; i++) u16[i] = (ushort)((plane[i] << 8) | plane[words + i]);
            if (isCore && words >= OtKnots2Word + 336)
            {
                for (int t = 0; t < 14; t++)
                {
                    int b = OtKnots1Word + t * 48;
                    for (int k = 1; k < 48; k++) u16[b + k] = (ushort)(u16[b + k] + u16[b + k - 1]);
                }
            }
            var f32 = new float[words];
            for (int i = 0; i < words; i++) f32[i] = F16ToF32(u16[i]);
            if (isCore && words == CoreWords && Math.Abs(f32[0] - 6002f) <= 16f) f32[0] = 6002f;
            return f32;
        }

        public static S6kPresetData DecodeFile(string path) => DecodeBytes(File.ReadAllBytes(path));

        public static S6kPresetData DecodeBytes(byte[] u8)
        {
            if (u8 == null || u8.Length < 64) throw new InvalidDataException("Invalid .s6k: smaller than 64 B");
            if (BitConverter.ToUInt32(u8, 0x00) != Magic) throw new InvalidDataException("Invalid .s6k magic");
            int totalBytes = (int)BitConverter.ToUInt32(u8, 0x0C);
            if (totalBytes != u8.Length) throw new InvalidDataException(".s6k size mismatch");
            uint expectedCrc = BitConverter.ToUInt32(u8, 0x10);
            uint actualCrc = Crc32C(u8, 0x14, totalBytes);
            if (expectedCrc != actualCrc) throw new InvalidDataException(".s6k CRC32C mismatch");

            int nul = Array.IndexOf(u8, (byte)0, 0x28, 24);
            int slugLen = nul >= 0 ? (nul - 0x28) : 24;
            var res = new S6kPresetData
            {
                Profile = BitConverter.ToUInt16(u8, 0x08),
                Flags = BitConverter.ToUInt16(u8, 0x0A),
                Seed = BitConverter.ToUInt32(u8, 0x14),
                PhysSizeM = BitConverter.ToSingle(u8, 0x20),
                HeightScaleM = BitConverter.ToSingle(u8, 0x24),
                Slug = Encoding.UTF8.GetString(u8, 0x28, slugLen),
            };

            ushort secCount = BitConverter.ToUInt16(u8, 0x1C);
            for (int i = 0; i < secCount; i++)
            {
                int dir = 64 + i * 16;
                string name = Encoding.ASCII.GetString(u8, dir, 4);
                ushort codec = BitConverter.ToUInt16(u8, dir + 4);
                int words = BitConverter.ToUInt16(u8, dir + 6);
                int off = (int)BitConverter.ToUInt32(u8, dir + 8);
                int len = (int)BitConverter.ToUInt32(u8, dir + 12);
                bool isCore = name == "CORE";

                float[] f32;
                if (codec == CodecAbac32F16)
                {
                    f32 = DecodeF16Plane(Abac32Decode(u8, off, len, words * 2), words, isCore);
                }
                else if (codec == CodecF16DeltaTranspose)
                {
                    var slice = new byte[len];
                    Buffer.BlockCopy(u8, off, slice, 0, len);
                    f32 = DecodeF16Plane(slice, words, isCore);
                }
                else
                {
                    f32 = new float[words];
                    Buffer.BlockCopy(u8, off, f32, 0, words * 4);
                }
                if (isCore) res.CoreF32 = f32;
                else res.Sections[name] = f32;
            }
            return res;
        }
    }
}
