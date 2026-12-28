# CC0-1.0 Native-4K Reference Crops (`test/fixtures/cc0-crops/`)

Compact lossless `64×64` 1:1 native-`4096²` ground-truth crops used by `test/visual-regression-4k.test.mjs` to guard against 4K close-up blur, normal/roughness regressions, and Mode-Q tiling seams in CI (zero external datasets required).

## License & Provenance
All source PBR scans are dedicated to the public domain under **CC0-1.0 (Creative Commons Zero 1.0 Universal)**:

| Material | Role | Source Asset | License | Crop Locations (4096² px) |
|---|---|---|---|---|
| `red_brick` | Rough masonry & mortar grit | [Poly Haven `castle_brick_02_red`](https://polyhaven.com/a/castle_brick_02_red) | CC0-1.0 | `(2016, 2016)`, `(3008, 1024)` |
| `ornate_mosaic` | Smooth glazed ceramic & grout | [ambientCG `Tiles103`](https://ambientcg.com/view?id=Tiles103) | CC0-1.0 | `(2016, 2016)`, `(1024, 1024)` |
| `danger_sign` | Fine 4K lettering & clamped border | [ambientCG `PaintedMetal017`](https://ambientcg.com/view?id=PaintedMetal017) | CC0-1.0 | `(2016, 2016)`, `(3008, 2016)` |

Exact upstream file URLs and SHA-256 checksums are recorded in [manifest.json](./manifest.json).

## Binary Format (`*.bin.gz`)
Each `<id>_<loc>.bin.gz` file is a gzip-compressed lossless raw buffer of exactly `28,672` bytes (`64 × 64 × 7` uint8):
1. Bytes `0..12287`: `albedoRGB` (`64×64×3` sRGB uint8)
2. Bytes `12288..24575`: `normalRGB` (`64×64×3` OpenGL tangent-space normal uint8)
3. Bytes `24576..28671`: `roughnessL` (`64×64×1` linear roughness uint8, from source ARM green channel)
