# Synth-6K v2 Universal Binary Container (.s6k) Decoder for Godot 4 (GDScript)
# Bit-exact implementation of S6K2 header, CRC32C, ABAC32 adaptive range coder,
# and IEEE-754 f16 delta+byte-plane transpose -> PackedFloat32Array(2176) + Ultra sections.
class_name S6kCodec
extends RefCounted

const S6K_MAGIC := 0x324B3653 # "S6K2" little-endian
const CORE_WORDS := 2176
const OT_KNOTS1_WORD := 1456
const OT_KNOTS2_WORD := 1792

const CODEC_RAW_F32 := 0
const CODEC_F16_DELTA_TRANSPOSE := 1
const CODEC_ABAC32_F16 := 2

const FOURCC_CORE := 0x45524F43
const FOURCC_HARM := 0x4D524148
const FOURCC_ATOM := 0x4D4F5441
const FOURCC_MPDE := 0x4544504D
const FOURCC_OT3P := 0x5033544F

static var _crc_table: PackedInt64Array = PackedInt64Array()

static func _ensure_crc_table() -> void:
	if _crc_table.size() == 256:
		return
	_crc_table.resize(256)
	for i in range(256):
		var c: int = i
		for _k in range(8):
			if (c & 1) != 0:
				c = 0x82F63B78 ^ (c >> 1)
			else:
				c = c >> 1
		_crc_table[i] = c & 0xFFFFFFFF

static func crc32c(bytes: PackedByteArray, start: int = 0, end: int = -1) -> int:
	_ensure_crc_table()
	if end < 0:
		end = bytes.size()
	var c: int = 0xFFFFFFFF
	for i in range(start, end):
		c = _crc_table[(c ^ bytes[i]) & 0xFF] ^ (c >> 8)
	return (c ^ 0xFFFFFFFF) & 0xFFFFFFFF

static func _u16_le(b: PackedByteArray, off: int) -> int:
	return b[off] | (b[off + 1] << 8)

static func _u32_le(b: PackedByteArray, off: int) -> int:
	return b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)

static func _f32_le(b: PackedByteArray, off: int) -> float:
	var spb := StreamPeerBuffer.new()
	spb.data_array = b.slice(off, off + 4)
	return spb.get_float()

static func f16_to_f32(h: int) -> float:
	var sign_bit: int = (h & 0x8000) >> 15
	var exp_bits: int = (h >> 10) & 0x1F
	var mant: int = h & 0x03FF
	var s: float = -1.0 if sign_bit != 0 else 1.0
	if exp_bits == 0:
		if mant == 0:
			return 0.0
		return s * ldexp(float(mant), -24)
	if exp_bits == 31:
		return INF * s if mant == 0 else NAN
	return s * ldexp(float(mant + 1024), exp_bits - 25)

static func abac32_decode(packed: PackedByteArray, raw_len: int) -> PackedByteArray:
	var lo: int = 0
	var hi: int = 0xFFFFFFFF
	var at: int = 4
	var x: int = 0
	for k in range(4):
		x = ((x << 8) | (packed[k] if k < packed.size() else 0)) & 0xFFFFFFFF

	var p_zero_p := PackedInt32Array(); p_zero_p.resize(16); p_zero_p.fill(32768)
	var p_zero_n := PackedInt32Array(); p_zero_n.resize(16); p_zero_n.fill(0)
	var p_hi_p := PackedInt32Array(); p_hi_p.resize(256); p_hi_p.fill(32768)
	var p_hi_n := PackedInt32Array(); p_hi_n.resize(256); p_hi_n.fill(0)
	var p_lo_p := PackedInt32Array(); p_lo_p.resize(256); p_lo_p.fill(32768)
	var p_lo_n := PackedInt32Array(); p_lo_n.resize(256); p_lo_n.fill(0)

	var out := PackedByteArray()
	out.resize(raw_len)
	var half: int = raw_len >> 1
	var z_run: int = 0

	for i in range(raw_len):
		var plane: int = 0 if i < half else 1
		var z_idx: int = (plane << 3) | mini(z_run, 7)

		# Decode isZero bit
		var r: int = hi - lo
		var p: int = p_zero_p[z_idx]
		var mid: int = (lo + ((r >> 16) * p) + (((r & 0xFFFF) * p) >> 16)) & 0xFFFFFFFF
		var is_zero: int = 1 if x <= mid else 0
		if is_zero == 1:
			hi = mid
		else:
			lo = (mid + 1) & 0xFFFFFFFF
		while ((lo ^ hi) >> 24) == 0:
			var nb: int = packed[at] if at < packed.size() else 0
			if at < packed.size():
				at += 1
			x = ((x << 8) | nb) & 0xFFFFFFFF
			lo = (lo << 8) & 0xFFFFFFFF
			hi = ((hi << 8) | 0xFF) & 0xFFFFFFFF
		var cnt: int = p_zero_n[z_idx]
		var delta: int = int(floor(float((65535 * is_zero - p) * 2) / float(2 * cnt + 3)))
		p_zero_p[z_idx] = clampi(p + delta, 536, 65000)
		p_zero_n[z_idx] = mini(cnt + 1, 48)

		if is_zero == 1:
			out[i] = 0
			z_run += 1
			continue

		z_run = 0
		var tp := p_hi_p if plane == 0 else p_lo_p
		var tn := p_hi_n if plane == 0 else p_lo_n
		var node: int = 1
		for _bit in range(8):
			r = hi - lo
			p = tp[node]
			mid = (lo + ((r >> 16) * p) + (((r & 0xFFFF) * p) >> 16)) & 0xFFFFFFFF
			var b: int = 1 if x <= mid else 0
			if b == 1:
				hi = mid
			else:
				lo = (mid + 1) & 0xFFFFFFFF
			while ((lo ^ hi) >> 24) == 0:
				var nb2: int = packed[at] if at < packed.size() else 0
				if at < packed.size():
					at += 1
				x = ((x << 8) | nb2) & 0xFFFFFFFF
				lo = (lo << 8) & 0xFFFFFFFF
				hi = ((hi << 8) | 0xFF) & 0xFFFFFFFF
			cnt = tn[node]
			delta = int(floor(float((65535 * b - p) * 2) / float(2 * cnt + 3)))
			tp[node] = clampi(p + delta, 536, 65000)
			tn[node] = mini(cnt + 1, 48)
			node = (node << 1) | b
		out[i] = node & 0xFF
	return out

static func _decode_f16_plane(plane: PackedByteArray, words: int, is_core: bool) -> PackedFloat32Array:
	var u16 := PackedInt32Array()
	u16.resize(words)
	for i in range(words):
		u16[i] = (plane[i] << 8) | plane[words + i]
	if is_core and words >= OT_KNOTS2_WORD + 336:
		for t in range(14):
			var base: int = OT_KNOTS1_WORD + t * 48
			for k in range(1, 48):
				u16[base + k] = (u16[base + k] + u16[base + k - 1]) & 0xFFFF
	var out := PackedFloat32Array()
	out.resize(words)
	for i in range(words):
		out[i] = f16_to_f32(u16[i])
	if is_core and words == CORE_WORDS and absf(out[0] - 6002.0) <= 16.0:
		out[0] = 6002.0
	return out

static func decode_file(path: String) -> Dictionary:
	return decode_bytes(FileAccess.get_file_as_bytes(path))

static func decode_bytes(u8: PackedByteArray) -> Dictionary:
	assert(u8.size() >= 64, "Invalid .s6k: smaller than 64-byte header")
	assert(_u32_le(u8, 0x00) == S6K_MAGIC, "Invalid .s6k magic (expected S6K2)")
	var total_bytes: int = _u32_le(u8, 0x0C)
	assert(total_bytes == u8.size(), ".s6k size mismatch")
	var expected_crc: int = _u32_le(u8, 0x10)
	var actual_crc: int = crc32c(u8, 0x14, total_bytes)
	assert(expected_crc == actual_crc, ".s6k CRC32C checksum mismatch")

	var profile: int = _u16_le(u8, 0x08)
	var flags: int = _u16_le(u8, 0x0A)
	var seed: int = _u32_le(u8, 0x14)
	var section_count: int = _u16_le(u8, 0x1C)
	var phys_size_m: float = _f32_le(u8, 0x20)
	var height_scale_m: float = _f32_le(u8, 0x24)
	var slug_bytes := u8.slice(0x28, 0x40)
	var nul_idx: int = slug_bytes.find(0)
	if nul_idx >= 0:
		slug_bytes = slug_bytes.slice(0, nul_idx)
	var slug: String = slug_bytes.get_string_from_utf8()

	var core := PackedFloat32Array()
	var sections := {}
	for i in range(section_count):
		var dir_off: int = 64 + i * 16
		var fourcc: int = _u32_le(u8, dir_off)
		var codec: int = _u16_le(u8, dir_off + 4)
		var words: int = _u16_le(u8, dir_off + 6)
		var offset: int = _u32_le(u8, dir_off + 8)
		var length: int = _u32_le(u8, dir_off + 12)
		var slice := u8.slice(offset, offset + length)
		var is_core: bool = (fourcc == FOURCC_CORE)
		var f32: PackedFloat32Array
		if codec == CODEC_ABAC32_F16:
			f32 = _decode_f16_plane(abac32_decode(slice, words * 2), words, is_core)
		elif codec == CODEC_F16_DELTA_TRANSPOSE:
			f32 = _decode_f16_plane(slice, words, is_core)
		else:
			f32 = slice.to_float32_array()

		if is_core:
			core = f32
		elif fourcc == FOURCC_HARM:
			sections["HARM"] = f32
		elif fourcc == FOURCC_ATOM:
			sections["ATOM"] = f32
		elif fourcc == FOURCC_OT3P:
			sections["OT3P"] = f32
		elif fourcc == FOURCC_MPDE:
			sections["MPDE"] = f32

	return {
		"slug": slug,
		"profile": profile,
		"flags": flags,
		"seed": seed,
		"phys_size_m": phys_size_m,
		"height_scale_m": height_scale_m,
		"core_f32": core,
		"sections": sections,
	}
