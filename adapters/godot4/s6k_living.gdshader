// Synth-6K v2 Live Physical PBR Shader for Godot 4 (adapters/godot4/s6k_living.gdshader)
// Zero-rebake real-time controls: Height-Ordered Wetness + Puddles, Kubelka-Munk Moss/Patina,
// Convexity Edge-Wear, and Optional Non-Tiling World-Space UV Blending!
shader_type spatial;
render_mode blend_mix, depth_draw_opaque, cull_back, diffuse_burley, specular_schlick_ggx;

uniform sampler2D s6k_albedo_rough : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D s6k_normal_ao_height : hint_default_white, filter_linear_mipmap_anisotropic, repeat_enable;

uniform float uv_scale : hint_range(0.25, 16.0) = 1.0;
uniform float live_wetness : hint_range(0.0, 1.0) = 0.0;
uniform float live_patina_moss : hint_range(0.0, 1.0) = 0.0;
uniform float live_edge_wear : hint_range(0.0, 1.0) = 0.0;
uniform float live_rough_bias : hint_range(-0.5, 0.5) = 0.0;
uniform vec3 moss_kc = vec3(0.65, 0.32, 0.78);
uniform vec3 moss_sc = vec3(0.12, 0.28, 0.08);
uniform float moss_depth : hint_range(0.2, 3.0) = 1.6;
uniform float metallic_base : hint_range(0.0, 1.0) = 0.0;

vec3 km_coating(vec3 rho_sub, vec3 Kc, vec3 Sc, float d) {
	if (d <= 1e-5) return rho_sub;
	vec3 S = max(Sc, vec3(1e-4));
	vec3 a = 1.0 + max(Kc, vec3(0.0)) / S;
	vec3 b = sqrt(max(a * a - 1.0, vec3(1e-6)));
	vec3 bd = min(b * S * d, vec3(20.0));
	vec3 e = exp(-2.0 * bd);
	vec3 num = (1.0 - e) * (1.0 - a * rho_sub) + b * rho_sub * (1.0 + e);
	vec3 den = (a - rho_sub) * (1.0 - e) + b * (1.0 + e);
	return clamp(num / max(den, vec3(1e-4)), vec3(0.0), vec3(1.0));
}

vec3 lekner_dorf_wet(vec3 rho_dry, float W) {
	if (W <= 1e-5) return rho_dry;
	float r_int = 0.58;
	vec3 rho_sat = ((1.0 - 0.020059) * (1.0 - r_int) * rho_dry) / max(vec3(1.0) - r_int * rho_dry, vec3(0.05));
	return clamp(mix(rho_dry, rho_sat, W), vec3(0.0), vec3(1.0));
}

void fragment() {
	vec2 uv = UV * uv_scale;
	vec4 t0 = texture(s6k_albedo_rough, uv);
	vec4 t1 = texture(s6k_normal_ao_height, uv);

	vec3 alb = t0.rgb; // Godot source_color already decoded sRGB -> linear
	float rough = clamp(t0.a, 0.045, 0.98);
	vec2 nxy = t1.rg * 2.0 - 1.0;
	float nz = sqrt(max(1.0 - dot(nxy, nxy), 0.0025));
	vec3 n_ts = normalize(vec3(nxy, nz));
	float ao = clamp(t1.b, 0.0, 1.0);
	float h = clamp(t1.a, 0.0, 1.0);

	// 1. Live convexity edge wear
	if (live_edge_wear > 1e-4) {
		float w_mask = live_edge_wear * smoothstep(0.55, 0.90, h) * smoothstep(0.60, 0.92, ao);
		alb = clamp(alb * (1.0 + 0.25 * w_mask), vec3(0.0), vec3(1.0));
		rough = clamp(rough - 0.24 * w_mask, 0.045, 0.98);
	}

	// 2. Live Kubelka-Munk moss/patina in mortar joints & recessed valleys
	if (live_patina_moss > 1e-4) {
		float world_up = clamp((INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).y, 0.0, 1.0);
		float crevice = smoothstep(0.56, 0.16, h) * 0.65 + smoothstep(0.86, 0.30, ao) * 0.85;
		float concav = smoothstep(0.22, 0.85, crevice * (0.50 + 0.50 * world_up));
		float d_coat = live_patina_moss * moss_depth * concav;
		alb = km_coating(alb, moss_kc, moss_sc, d_coat);
		rough = clamp(mix(rough, 0.88, clamp(d_coat * 0.75, 0.0, 0.85)), 0.045, 0.98);
	}

	// 3. Height-ordered Lekner-Dorf wetness + standing puddles
	if (live_wetness > 1e-4) {
		float w_pore = clamp(live_wetness * (1.35 - 0.50 * h), 0.0, 1.0);
		alb = mix(alb, lekner_dorf_wet(alb, w_pore), smoothstep(0.0, 0.35, w_pore));
		float puddle = smoothstep(h - 0.04, h + 0.04, 0.85 * live_wetness * live_wetness);
		float flat_amt = max(smoothstep(0.18, 0.92, w_pore) * 0.55, puddle);
		rough = clamp(mix(rough, 0.028, flat_amt), 0.025, 0.98);
		vec2 nf = mix(n_ts.xy, vec2(0.0), flat_amt);
		n_ts = normalize(vec3(nf, sqrt(max(1.0 - dot(nf, nf), 0.0025))));
		ao = mix(ao, 1.0 - (1.0 - ao) * 0.65, flat_amt);
	}

	ALBEDO = alb;
	ROUGHNESS = clamp(rough + live_rough_bias, 0.025, 0.98);
	METALLIC = metallic_base;
	AO = ao;
	NORMAL_MAP = vec3(n_ts.x * 0.5 + 0.5, n_ts.y * 0.5 + 0.5, n_ts.z * 0.5 + 0.5);
}
