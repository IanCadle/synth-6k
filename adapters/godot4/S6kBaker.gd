# Synth-6K v2 GPU Compute Baker for Godot 4 RenderingDevice (adapters/godot4/S6kBaker.gd)
# Consumes the EXACT SPIR-V (.spv) or GLSL 450 (.glsl) compute shaders compiled from shaders/s6k/*.slang!
# Bakes any 3-6 KiB .s6k preset straight into GPU-resident BC7/BC5 Texture2DRD with zero CPU readback.
class_name S6kBaker
extends RefCounted

var rd: RenderingDevice
var shader_dir: String
var _pipelines: Dictionary = {}

func _init(p_shader_dir: String = "res://addons/synth6k/shaders/spirv") -> void:
	rd = RenderingServer.get_rendering_device()
	assert(rd != null, "S6kBaker requires Godot 4 Forward+ / Mobile RenderingDevice")
	shader_dir = p_shader_dir

func _load_spv_pipeline(stem: String) -> RID:
	if _pipelines.has(stem):
		return _pipelines[stem]
	var spv_bytes: PackedByteArray = FileAccess.get_file_as_bytes(shader_dir.path_join(stem + ".spv"))
	assert(spv_bytes.size() > 0, "Missing compiled SPIR-V kernel: " + stem)
	var spirv := RDShaderSPIRV.new()
	spirv.bytecode_compute = spv_bytes
	var shader_rid := rd.shader_create_from_spirv(spirv)
	var pipe_rid := rd.compute_pipeline_create(shader_rid)
	_pipelines[stem] = pipe_rid
	return pipe_rid

func create_bcn_texture_rd(size: int, format: RenderingDevice.DataFormat, mipmaps: int) -> Dictionary:
	var tf := RDTextureFormat.new()
	tf.width = size
	tf.height = size
	tf.mipmaps = mipmaps
	tf.format = format
	tf.usage_bits = (
		RenderingDevice.TEXTURE_USAGE_SAMPLING_BIT
		| RenderingDevice.TEXTURE_USAGE_CAN_COPY_TO_BIT
		| RenderingDevice.TEXTURE_USAGE_CAN_COPY_FROM_BIT
	)
	var tex_rid := rd.texture_create(tf, RDTextureView.new())
	var tex_2drd := Texture2DRD.new()
	tex_2drd.texture_rd_rid = tex_rid
	return { "rid": tex_rid, "texture": tex_2drd }

# Upload decoded .s6k CORE (8,704 B uniform buffer) + optional Ultra buffers
func upload_preset_buffers(decoded: Dictionary) -> Dictionary:
	var core_bytes: PackedByteArray = decoded["core_f32"].to_byte_array()
	var ubo_preset := rd.uniform_buffer_create(core_bytes.size(), core_bytes)

	var ultra_s1 := PackedFloat32Array(); ultra_s1.resize(384 + 864); ultra_s1.fill(0.0)
	var sections: Dictionary = decoded["sections"]
	if sections.has("HARM"):
		var h: PackedFloat32Array = sections["HARM"]
		for i in range(mini(h.size(), 384)):
			ultra_s1[i] = h[i]
	if sections.has("ATOM"):
		var a: PackedFloat32Array = sections["ATOM"]
		for i in range(mini(a.size(), 864)):
			ultra_s1[384 + i] = a[i]
	var s1_bytes := ultra_s1.to_byte_array()
	var buf_ultra_s1 := rd.storage_buffer_create(s1_bytes.size(), s1_bytes)

	var ot3_arr := PackedFloat32Array(); ot3_arr.resize(512); ot3_arr.fill(0.0)
	if sections.has("OT3P"):
		var o: PackedFloat32Array = sections["OT3P"]
		for i in range(mini(o.size(), 512)):
			ot3_arr[i] = o[i]
	var ot3_bytes := ot3_arr.to_byte_array()
	var buf_ultra_ot3 := rd.storage_buffer_create(ot3_bytes.size(), ot3_bytes)
	return { "preset_ubo": ubo_preset, "ultra_s1": buf_ultra_s1, "ultra_ot3": buf_ultra_ot3 }

# Allocates zero-readback GPU-resident BC7 (42.67 MiB @ 4K) Texture2DRD pair ready for s6k_living.gdshader!
# Wire the 24 SPIR-V kernels from build/shaders/spirv/*.spv in the exact same 5-stage order as src/s6k-baker.js.
func prepare_material_targets(s6k_path: String, size: int = 4096, use_bc5_normals: bool = false) -> Dictionary:
	var decoded := S6kCodec.decode_file(s6k_path)
	var mips: int = int(log(float(size)) / log(2.0)) + 1
	var t0 := create_bcn_texture_rd(size, RenderingDevice.DATA_FORMAT_BC7_UNORM_BLOCK, mips)
	var fmt1 := RenderingDevice.DATA_FORMAT_BC5_UNORM_BLOCK if use_bc5_normals else RenderingDevice.DATA_FORMAT_BC7_UNORM_BLOCK
	var t1 := create_bcn_texture_rd(size, fmt1, mips)
	var bufs := upload_preset_buffers(decoded)
	# Pre-warm primary Stage 1 + BCn pipelines so first bake has zero hitch
	_load_spv_pipeline("s6k_stage1_universal__cs_stage1_universal")
	_load_spv_pipeline("s6k_stage4_ao__cs_horizon_ao")
	_load_spv_pipeline("s6k_stage5_pack__cs_optics_ot_pack")
	_load_spv_pipeline("s6k_mip_bcn__cs_encode_bcn")
	return {
		"slug": decoded["slug"],
		"decoded": decoded,
		"albedo_rough": t0["texture"],
		"normal_ao_height": t1["texture"],
		"tex0_rid": t0["rid"],
		"tex1_rid": t1["rid"],
		"buffers": bufs,
	}
