/*
 * Synth-6K v7.0 Native SDK — Procedural Micro-Detail CPU Helpers
 * (native/src/core/s6k_micro_detail.c)
 *
 * Bit-exact parity with src/s6k-micro-detail.js (`inferMicroDetailParams`,
 * `packMicroDetailUniform`):
 *   - AUTO policy: outMean[3] < 0.25 -> GLAZE (3), else GRANULAR (1)
 *   - albedo_scale always locked to 0.0f
 *   - aniso_ratio snapped to {1, 2, 4, 8}; aniso_angle_rad snapped to {0, pi/2}
 *   - fade_start_mag >= 4.0f; strength clamped [0.0f, 2.0f]
 */

#include "synth6k/synth6k.h"

#include <math.h>
#include <string.h>

#define S6K_MD_PI      3.14159265358979323846
#define S6K_MD_HALF_PI (S6K_MD_PI * 0.5)
#define S6K_CORE_MEAN_RGH_IDX 2143u

static double s6k_clamp_d(double v, double lo, double hi) {
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

static double s6k_snap_aniso_ratio(double r) {
    if (!isfinite(r) || r < 1.5) return 1.0;
    if (r < 3.0) return 2.0;
    if (r < 6.0) return 4.0;
    return 8.0;
}

static double s6k_snap_aniso_angle_rad(double rad) {
    if (!isfinite(rad)) return 0.0;
    double a = fmod(rad, S6K_MD_PI);
    if (a < 0.0) a += S6K_MD_PI;
    if (a >= S6K_MD_PI * 0.25 && a < S6K_MD_PI * 0.75) {
        return S6K_MD_HALF_PI;
    }
    return 0.0;
}

static void s6k_md_defaults_for_mode(uint32_t mode, s6k_micro_detail_params* out) {
    memset(out, 0, sizeof(*out));
    out->struct_size = (uint32_t)sizeof(*out);
    out->mode = mode;
    out->albedo_scale = 0.0f;
    out->aniso_ratio = 1.0f;
    out->aniso_angle_rad = 0.0f;
    out->fade_start_mag = 4.0f;

    switch (mode) {
        case S6K_MICRO_DETAIL_GRANULAR:
            out->strength = 1.0f;
            out->normal_scale = 0.35f;
            out->rough_scale = 0.05f;
            break;
        case S6K_MICRO_DETAIL_FIBROUS:
            out->strength = 1.0f;
            out->normal_scale = 0.30f;
            out->rough_scale = 0.04f;
            out->aniso_ratio = 4.0f;
            break;
        case S6K_MICRO_DETAIL_GLAZE:
            out->strength = 1.0f;
            out->normal_scale = 0.05f;
            out->rough_scale = 0.01f;
            break;
        case S6K_MICRO_DETAIL_OFF:
        default:
            out->mode = S6K_MICRO_DETAIL_OFF;
            out->strength = 0.0f;
            out->normal_scale = 0.0f;
            out->rough_scale = 0.0f;
            break;
    }
}

static int s6k_extract_mean_roughness(const s6k_preset* preset, double* out_mean_rgh) {
    if (!preset) {
        return 0;
    }
    if (preset->has_ntcb && isfinite(preset->ntcb.out_mean[3])) {
        *out_mean_rgh = (double)preset->ntcb.out_mean[3];
        return 1;
    }
    if (preset->has_ncap && isfinite(preset->ncap.out_mean[3])) {
        *out_mean_rgh = (double)preset->ncap.out_mean[3];
        return 1;
    }
    if (isfinite(preset->core_f32[S6K_CORE_MEAN_RGH_IDX])) {
        *out_mean_rgh = (double)preset->core_f32[S6K_CORE_MEAN_RGH_IDX];
        return 1;
    }
    return 0;
}

s6k_status s6k_infer_micro_detail_params(
    const s6k_preset*               preset,
    const s6k_micro_detail_options* opts,
    s6k_micro_detail_params*        out_params
) {
    if (!out_params) {
        return S6K_ERR_INVALID_ARG;
    }
    if (opts && opts->struct_size != sizeof(s6k_micro_detail_options)) {
        return S6K_ERR_INVALID_ARG;
    }

    uint32_t mode = S6K_MICRO_DETAIL_GRANULAR;
    if (opts && opts->mode != S6K_MICRO_DETAIL_AUTO) {
        if (opts->mode < 0 || opts->mode > 3) {
            return S6K_ERR_INVALID_ARG;
        }
        mode = (uint32_t)opts->mode;
    } else {
        double mean_rgh = 0.0;
        if (s6k_extract_mean_roughness(preset, &mean_rgh) && mean_rgh < 0.25) {
            mode = S6K_MICRO_DETAIL_GLAZE;
        } else {
            mode = S6K_MICRO_DETAIL_GRANULAR;
        }
    }

    s6k_micro_detail_params def;
    s6k_md_defaults_for_mode(mode, &def);
    *out_params = def;

    if (opts) {
        if ((opts->override_mask & S6K_MD_OVR_STRENGTH) != 0u) {
            double v = (double)opts->strength;
            out_params->strength = isfinite(v) ? (float)s6k_clamp_d(v, 0.0, 2.0) : def.strength;
        }
        if ((opts->override_mask & S6K_MD_OVR_NORMAL_SCALE) != 0u) {
            double v = (double)opts->normal_scale;
            out_params->normal_scale = isfinite(v) ? (float)(v < 0.0 ? 0.0 : v) : def.normal_scale;
        }
        if ((opts->override_mask & S6K_MD_OVR_ROUGH_SCALE) != 0u) {
            double v = (double)opts->rough_scale;
            out_params->rough_scale = isfinite(v) ? (float)(v < 0.0 ? 0.0 : v) : def.rough_scale;
        }
        if ((opts->override_mask & S6K_MD_OVR_ANISO_RATIO) != 0u) {
            out_params->aniso_ratio = (float)s6k_snap_aniso_ratio((double)opts->aniso_ratio);
        }
        if ((opts->override_mask & S6K_MD_OVR_ANISO_ANGLE) != 0u) {
            out_params->aniso_angle_rad = (float)s6k_snap_aniso_angle_rad((double)opts->aniso_angle_rad);
        }
        if ((opts->override_mask & S6K_MD_OVR_FADE_START_MAG) != 0u) {
            double v = (double)opts->fade_start_mag;
            double f = isfinite(v) ? v : (double)def.fade_start_mag;
            out_params->fade_start_mag = (float)(f < 4.0 ? 4.0 : f);
        }
    }
    out_params->albedo_scale = 0.0f;
    return S6K_OK;
}

s6k_status s6k_pack_micro_detail_uniform(
    const s6k_micro_detail_params* params,
    float                          out_f32[8]
) {
    if (!out_f32) {
        return S6K_ERR_INVALID_ARG;
    }

    s6k_micro_detail_params resolved;
    if (!params) {
        s6k_md_defaults_for_mode(S6K_MICRO_DETAIL_OFF, &resolved);
    } else {
        if (params->struct_size != sizeof(s6k_micro_detail_params)) {
            return S6K_ERR_INVALID_ARG;
        }
        if (params->mode > 3u) {
            return S6K_ERR_INVALID_ARG;
        }
        s6k_micro_detail_params def;
        s6k_md_defaults_for_mode(params->mode, &def);
        resolved = def;

        double s_val = (double)params->strength;
        double n_val = (double)params->normal_scale;
        double r_val = (double)params->rough_scale;
        double f_val = (double)params->fade_start_mag;

        resolved.strength = isfinite(s_val) ? (float)s6k_clamp_d(s_val, 0.0, 2.0) : def.strength;
        resolved.normal_scale = isfinite(n_val) ? (float)(n_val < 0.0 ? 0.0 : n_val) : def.normal_scale;
        resolved.rough_scale = isfinite(r_val) ? (float)(r_val < 0.0 ? 0.0 : r_val) : def.rough_scale;
        resolved.albedo_scale = 0.0f;
        resolved.aniso_ratio = (float)s6k_snap_aniso_ratio((double)params->aniso_ratio);
        resolved.aniso_angle_rad = (float)s6k_snap_aniso_angle_rad((double)params->aniso_angle_rad);
        resolved.fade_start_mag = (float)((isfinite(f_val) ? f_val : (double)def.fade_start_mag) < 4.0
            ? 4.0
            : (isfinite(f_val) ? f_val : (double)def.fade_start_mag));
    }

    out_f32[0] = (float)resolved.mode;
    out_f32[1] = resolved.strength;
    out_f32[2] = resolved.normal_scale;
    out_f32[3] = resolved.rough_scale;
    out_f32[4] = 0.0f; /* albedoScale strictly locked to 0.0 */
    out_f32[5] = resolved.aniso_ratio;
    out_f32[6] = resolved.aniso_angle_rad;
    out_f32[7] = resolved.fade_start_mag;
    return S6K_OK;
}
