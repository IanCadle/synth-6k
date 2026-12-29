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


def unfilter_png_scanline_stdlib(ft: int, row_bytes: bytes, prev_bytes: bytes, bpp: int) -> bytearray:
    """Pure-stdlib (zero-NumPy) PNG scanline unfilter for filters 0..4."""
    stride = len(row_bytes)
    if ft == 0:
        return bytearray(row_bytes)
    if ft == 2:
        return bytearray((row_bytes[x] + prev_bytes[x]) & 0xFF for x in range(stride))
    cur = bytearray(row_bytes)
    if ft == 1:
        for x in range(bpp, stride):
            cur[x] = (cur[x] + cur[x - bpp]) & 0xFF
        return cur
    if ft == 3:
        for x in range(min(bpp, stride)):
            cur[x] = (cur[x] + (prev_bytes[x] >> 1)) & 0xFF
        for x in range(bpp, stride):
            cur[x] = (cur[x] + ((cur[x - bpp] + prev_bytes[x]) >> 1)) & 0xFF
        return cur
    if ft == 4:
        for x in range(min(bpp, stride)):
            cur[x] = (cur[x] + prev_bytes[x]) & 0xFF
        for x in range(bpp, stride):
            a = cur[x - bpp]
            b = prev_bytes[x]
            c = prev_bytes[x - bpp]
            p = a + b - c
            pa = abs(p - a)
            pb = abs(p - b)
            pc = abs(p - c)
            pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
            cur[x] = (cur[x] + pr) & 0xFF
        return cur
    raise ValueError(f"Unsupported PNG filter type {ft}")


def read_png16_stdlib(path: str):
    """Pure-stdlib lossless 16-bit PNG decoder (color types 0=Gray, 2=RGB, 4=GA, 6=RGBA; filters 0..4).
    Fast 33-byte signature + IHDR peek avoids reading non-16-bit files.
    Uses vectorized NumPy Filter-1 (Sub) np.cumsum when NumPy is installed, and an exact pure-stdlib
    bytearray fallback returning nested [y][x][c] uint16 ints when NumPy is unavailable (CI).
    """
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

    if np is None:
        prev = bytes(stride)
        rows_u16 = []
        row_fmt = f">{width * nch}H"
        for y in range(height):
            off = y * (stride + 1)
            ft = raw[off]
            if ft > 4:
                return None
            cur = unfilter_png_scanline_stdlib(ft, raw[off + 1:off + 1 + stride], prev, bpp)
            vals = struct.unpack(row_fmt, cur)
            rows_u16.append([list(vals[x * nch:(x + 1) * nch]) for x in range(width)])
            prev = cur
        return rows_u16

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
            # Vectorized horizontal Sub unfilter (exact modulo-256 prefix sum per channel byte lane)
            cur = (np.cumsum(row.reshape(-1, bpp), axis=0) & 0xFF).reshape(-1)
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


def compare_stage1_vs_fine_checkpoints(
    m_base: dict,
    m_fine: dict,
    mode: str = "balanced",
    psnr_drop_tol_db: float = 0.5,
    normal_rise_tol_deg: float = 0.25,
) -> dict:
    """Compare Stage-1 Base NTC vs Stage-2 Fine-NCA 4K checkpoints on both fine contrast and pointwise error.
    Pure-Python (zero PyTorch/NumPy dependency):
      - mode == 'balanced': report both checkpoints, keep Stage-2 Fine-NCA (existing default behavior)
      - mode == 'sharp':    report both checkpoints, always keep Stage-2 Fine-NCA
      - mode == 'fidelity': fall back to Stage-1 Base if Fine-NCA regresses 4K albedo PSNR > psnr_drop_tol_db
                            OR mean 4K normal angular error > normal_rise_tol_deg.
    """
    if mode not in ("balanced", "fidelity", "sharp"):
        raise ValueError(f"Unsupported fidelity mode {mode!r}; expected 'balanced', 'fidelity', or 'sharp'")
    if not isinstance(m_base, dict) or not isinstance(m_fine, dict):
        raise ValueError("Both m_base and m_fine 4K audit dicts are required")

    base_psnr = float(m_base["rgba8AlbedoPsnr4kDb"])
    fine_psnr = float(m_fine["rgba8AlbedoPsnr4kDb"])
    base_nrm = float(m_base["normalAng4kDeg"])
    fine_nrm = float(m_fine["normalAng4kDeg"])
    base_rgh = float(m_base["roughnessMae4k"])
    fine_rgh = float(m_fine["roughnessMae4k"])
    base_fc = float(m_base["fineContrastRatio4k"])
    fine_fc = float(m_fine["fineContrastRatio4k"])

    delta_psnr = round(fine_psnr - base_psnr, 2)
    delta_nrm = round(fine_nrm - base_nrm, 2)
    delta_rgh = round(fine_rgh - base_rgh, 4)
    delta_fc = round(fine_fc - base_fc, 3)

    psnr_regressed = (base_psnr - fine_psnr) > float(psnr_drop_tol_db)
    normal_regressed = (fine_nrm - base_nrm) > float(normal_rise_tol_deg)

    if mode == "fidelity" and (psnr_regressed or normal_regressed):
        selected = "stage1-base"
        reasons = []
        if psnr_regressed:
            reasons.append(f"psnr4k {delta_psnr:+.2f} dB < -{float(psnr_drop_tol_db):.2f} dB")
        if normal_regressed:
            reasons.append(f"normalAng4k {delta_nrm:+.2f} deg > +{float(normal_rise_tol_deg):.2f} deg")
        reason = "fidelity fallback to stage1-base (" + ", ".join(reasons) + ")"
    else:
        selected = "stage2-fine"
        reason = (
            f"kept stage2-fine under mode={mode} "
            f"(psnr4k {delta_psnr:+.2f} dB, normalAng4k {delta_nrm:+.2f} deg, fineContrast {base_fc:.3f}->{fine_fc:.3f})"
        )

    return {
        "mode": mode,
        "selectedCheckpoint": selected,
        "stage1AlbedoPsnr4kDb": round(base_psnr, 2),
        "fineAlbedoPsnr4kDb": round(fine_psnr, 2),
        "deltaPsnr4kDb": delta_psnr,
        "stage1NormalAng4kDeg": round(base_nrm, 2),
        "fineNormalAng4kDeg": round(fine_nrm, 2),
        "deltaNormalAng4kDeg": delta_nrm,
        "stage1RoughnessMae4k": round(base_rgh, 4),
        "fineRoughnessMae4k": round(fine_rgh, 4),
        "deltaRoughnessMae4k": delta_rgh,
        "fineContrastStage1": round(base_fc, 3),
        "fineContrastFine": round(fine_fc, 3),
        "deltaFineContrastRatio4k": delta_fc,
        "psnrRegressed": bool(psnr_regressed),
        "normalRegressed": bool(normal_regressed),
        "reason": reason,
    }


def compute_exclusive_phase_timings(
    t0: float,
    t_prep_end: float,
    t_train_end: float,
    t_pack_end: float,
    t_audit_end: float = None,
    extra_audit_sec: float = 0.0,
) -> dict:
    """Compute strictly exclusive per-phase durations plus end-to-end totalSec.
    When pre-pack checkpoint audit runs inside training (e.g. --fidelity fidelity), pass its
    duration via extra_audit_sec so trainSec excludes audit time and auditSec captures all audits.
    """
    end_t = float(t_pack_end if t_audit_end is None else t_audit_end)
    prep_raw = max(0.0, float(t_prep_end) - float(t0))
    extra_aud = max(0.0, float(extra_audit_sec))
    train_raw = max(0.0, (float(t_train_end) - float(t_prep_end)) - extra_aud)
    pack_raw = max(0.0, float(t_pack_end) - float(t_train_end))
    post_audit_raw = max(0.0, end_t - float(t_pack_end))
    audit_raw = post_audit_raw + extra_aud
    total_raw = max(0.0, end_t - float(t0))
    return {
        "prepSec": round(prep_raw, 3),
        "trainSec": round(train_raw, 3),
        "encodeSec": round(pack_raw, 3),
        "auditSec": round(audit_raw, 3),
        "totalSec": round(total_raw, 3),
    }
