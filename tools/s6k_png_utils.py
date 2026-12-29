#!/usr/bin/env python3
"""
Shared pure-stdlib + NumPy 16-bit PNG & tall-scan overlap helpers (tools/s6k_png_utils.py).
Used by tools/verify-s6k-worker.py and tools/s6k-train-ntc.py with zero PyTorch/OpenCV dependency.
"""
import struct
import zlib

try:
    import numpy as np
except ImportError:
    np = None


def compute_tall_rect_overlap(h: int, w: int, max_overlap: int = 384) -> int:
    """Return bounded cosine-crossfade overlap rows for tall rectangular scans (h > w):
    0 when not tall (h <= sq) or degenerate, else min(max_overlap, sq, h - sq) so
    0 < eff_overlap <= sq and sq + eff_overlap <= h always hold.
    """
    hi = int(h)
    wi = int(w)
    sq = min(hi, wi)
    if sq <= 0 or hi <= sq or int(max_overlap) <= 0:
        return 0
    return min(int(max_overlap), sq, hi - sq)


def read_png16_stdlib(path: str):
    """Pure-stdlib lossless 16-bit PNG decoder (color types 0=Gray, 2=RGB, 4=GA, 6=RGBA; filters 0..4).
    Fast 33-byte signature + IHDR peek avoids reading non-16-bit files. Returns uint16 HxWxC or None.
    """
    if np is None:
        raise RuntimeError("numpy is required for read_png16_stdlib")
    with open(path, "rb") as f:
        head = f.read(33)
        if len(head) < 33 or head[:8] != b"\x89PNG\r\n\x1a\n":
            return None
        ihdr_len, ihdr_type = struct.unpack(">I4s", head[8:16])
        if ihdr_len != 13 or ihdr_type != b"IHDR":
            return None
        width, height, bit_depth, color_type, _comp, _filt, interlace = struct.unpack(">IIBBBBB", head[16:29])
        if bit_depth != 16 or interlace != 0 or color_type not in (0, 2, 4, 6) or width <= 0 or height <= 0:
            return None
        data = head + f.read()

    pos = 33
    idat_parts = []
    while pos + 8 <= len(data):
        length, ctype = struct.unpack(">I4s", data[pos:pos + 8])
        if pos + 12 + length > len(data):
            return None
        chunk = data[pos + 8:pos + 8 + length]
        pos += 12 + length
        if ctype == b"IDAT":
            idat_parts.append(chunk)
        elif ctype == b"IEND":
            break

    ch_map = {0: 1, 2: 3, 4: 2, 6: 4}
    nch = ch_map[color_type]
    bpp = nch * 2
    stride = width * bpp
    raw = zlib.decompress(b"".join(idat_parts))
    if len(raw) < height * (stride + 1):
        return None
    buf = np.frombuffer(raw[:height * (stride + 1)], dtype=np.uint8).reshape(height, stride + 1)
    ftypes = buf[:, 0]
    rows = buf[:, 1:].astype(np.int32)
    out = np.zeros((height, stride), dtype=np.int32)
    for y in range(height):
        ft = int(ftypes[y])
        row = rows[y]
        prev = out[y - 1] if y > 0 else np.zeros(stride, dtype=np.int32)
        if ft == 0:
            cur = row
        elif ft == 2:
            cur = (row + prev) & 0xFF
        elif ft == 1:
            cur = row.copy()
            for x in range(bpp, stride):
                cur[x] = (cur[x] + cur[x - bpp]) & 0xFF
        elif ft == 3:
            cur = row.copy()
            cur[:bpp] = (cur[:bpp] + (prev[:bpp] >> 1)) & 0xFF
            for x in range(bpp, stride):
                cur[x] = (cur[x] + ((cur[x - bpp] + prev[x]) >> 1)) & 0xFF
        elif ft == 4:
            cur = row.copy()
            cur[:bpp] = (cur[:bpp] + prev[:bpp]) & 0xFF
            for x in range(bpp, stride):
                a = cur[x - bpp]
                b = prev[x]
                c = prev[x - bpp]
                p = a + b - c
                pa = abs(p - a)
                pb = abs(p - b)
                pc = abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                cur[x] = (cur[x] + pr) & 0xFF
        else:
            return None
        out[y] = cur
    out_u8 = np.ascontiguousarray(out.astype(np.uint8))
    arr_u16 = np.frombuffer(out_u8.tobytes(), dtype=">u2").astype(np.uint16).reshape(height, width, nch)
    return arr_u16
