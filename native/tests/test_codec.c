/*
 * Synth-6K v7.1 Native SDK — C11 Core Codec Parity & Fuzz Test Suite
 * (native/tests/test_codec.c)
 *
 * Streams fixtures directly from FILE* (< 12 MiB peak RAM, ASan/UBSan friendly):
 *   1. Castagnoli CRC32C check vector ("123456789" == 0xE3069283)
 *   2. s6k_resolve_channel_slots() exhaustive check over all 0..255 masks
 *   3. API defensive checks (NULL/invalid args, bad allocator, OOM rollback, micro-detail overrides)
 *   4. 143 git-tracked .s6k presets + 8 synthetic optional-section fixtures
 *      (HARM, ATOM, MPDE, OT3P, NTCB RAW/LZ4, MESO RAW/LZ4):
 *      byte-for-byte memcmp == 0 against Version-2 canonical JS LE dumps,
 *      plus s6k_decode_parallel() bit-exact parity & leak-free custom allocator check!
 *   5. 4,031 compact v2 seeded fuzz & targeted DoS / RAW / LZ4 / MESO attack cases:
 *      - Exact accept/reject AND exact JS S6kFormatError.code parity
 *      - Custom allocator proof: 0 bytes leaked on EVERY case (including late rejects)
 *      - Preflight proof: 0 bytes allocated on forged 2048x2048 & 33280 DoS attacks!
 */

#include "synth6k/synth6k.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* =========================================================================
 * Tracked Custom Allocator (Zero-Leak, Preflight & OOM Injection)
 * ========================================================================= */
typedef struct test_alloc_stats {
    size_t   alloc_calls;
    size_t   free_calls;
    size_t   live_allocs;
    size_t   live_bytes;
    size_t   peak_bytes;
    size_t   fail_after_n; /* 0 = disabled, else fail on Nth allocation call (1-based) */
    uint32_t bad_free_count;
} test_alloc_stats;

static void* tracked_alloc(void* user, size_t size, size_t align) {
    (void)align;
    test_alloc_stats* st = (test_alloc_stats*)user;
    if (st->fail_after_n > 0 && st->alloc_calls + 1 == st->fail_after_n) {
        return NULL;
    }
    void* p = malloc(size);
    if (!p) return NULL;
    st->alloc_calls++;
    st->live_allocs++;
    st->live_bytes += size;
    if (st->live_bytes > st->peak_bytes) st->peak_bytes = st->live_bytes;
    return p;
}

static void tracked_free(void* user, void* ptr, size_t size) {
    test_alloc_stats* st = (test_alloc_stats*)user;
    if (!ptr) return;
    if (st->live_allocs == 0 || st->live_bytes < size) {
        st->bad_free_count++;
    } else {
        st->live_allocs--;
        st->live_bytes -= size;
    }
    st->free_calls++;
    free(ptr);
}

static void reset_alloc_stats(test_alloc_stats* st) {
    memset(st, 0, sizeof(*st));
}

/* =========================================================================
 * Streaming FILE* Little-Endian Readers (Zero Multi-Hundred-MB RAM Spikes)
 * ========================================================================= */
static int fr_exact(FILE* f, void* dst, size_t n) {
    return n == 0 || fread(dst, 1, n, f) == n;
}

static int fr_u8(FILE* f, uint8_t* out) {
    return fr_exact(f, out, 1);
}

static int fr_u16(FILE* f, uint16_t* out) {
    uint8_t b[2];
    if (!fr_exact(f, b, 2)) return 0;
    *out = (uint16_t)((uint16_t)b[0] | ((uint16_t)b[1] << 8));
    return 1;
}

static int fr_u32(FILE* f, uint32_t* out) {
    uint8_t b[4];
    if (!fr_exact(f, b, 4)) return 0;
    *out = ((uint32_t)b[0]) | ((uint32_t)b[1] << 8) | ((uint32_t)b[2] << 16) | ((uint32_t)b[3] << 24);
    return 1;
}

static int fr_str(FILE* f, char* dst, size_t cap) {
    uint32_t n = 0;
    if (!fr_u32(f, &n)) return 0;
    size_t keep = (n < cap - 1) ? (size_t)n : (cap - 1);
    if (!fr_exact(f, dst, keep)) return 0;
    dst[keep] = '\0';
    if ((size_t)n > keep) {
        if (fseek(f, (long)((size_t)n - keep), SEEK_CUR) != 0) return 0;
    }
    return 1;
}

static uint8_t* ensure_buf(uint8_t** ptr, size_t* cap, size_t need) {
    if (need == 0) return *ptr;
    if (need <= *cap) return *ptr;
    size_t ncap = (*cap > 0) ? *cap : 4096u;
    while (ncap < need) ncap *= 2u;
    uint8_t* nb = (uint8_t*)realloc(*ptr, ncap);
    if (!nb) return NULL;
    *ptr = nb;
    *cap = ncap;
    return nb;
}

static void wr_u32_le(uint8_t* p, uint32_t v) {
    p[0] = (uint8_t)(v & 0xFFu);
    p[1] = (uint8_t)((v >> 8) & 0xFFu);
    p[2] = (uint8_t)((v >> 16) & 0xFFu);
    p[3] = (uint8_t)((v >> 24) & 0xFFu);
}

/* =========================================================================
 * Canonical LE Dump Writer (Version 1)
 * ========================================================================= */
typedef struct bin_writer {
    uint8_t* data;
    size_t   len;
    size_t   cap;
} bin_writer;

static int bw_ensure(bin_writer* w, size_t extra) {
    if (w->len + extra <= w->cap) return 1;
    size_t ncap = w->cap ? w->cap : 16384u;
    while (ncap < w->len + extra) ncap *= 2u;
    uint8_t* nb = (uint8_t*)realloc(w->data, ncap);
    if (!nb) return 0;
    w->data = nb;
    w->cap = ncap;
    return 1;
}

static void bw_u8(bin_writer* w, uint8_t v) { if (bw_ensure(w, 1)) w->data[w->len++] = v; }
static void bw_i8(bin_writer* w, int8_t v)  { bw_u8(w, (uint8_t)v); }
static void bw_u16(bin_writer* w, uint16_t v) {
    if (!bw_ensure(w, 2)) return;
    w->data[w->len++] = (uint8_t)(v & 0xFFu);
    w->data[w->len++] = (uint8_t)((v >> 8) & 0xFFu);
}
static void bw_u32(bin_writer* w, uint32_t v) {
    if (!bw_ensure(w, 4)) return;
    wr_u32_le(w->data + w->len, v);
    w->len += 4;
}
static void bw_f32(bin_writer* w, float v) {
    uint32_t bits = 0;
    memcpy(&bits, &v, 4);
    bw_u32(w, bits);
}
static void bw_f64(bin_writer* w, double v) {
    uint64_t bits = 0;
    memcpy(&bits, &v, 8);
    bw_u32(w, (uint32_t)(bits & 0xFFFFFFFFu));
    bw_u32(w, (uint32_t)(bits >> 32));
}
static void bw_bytes(bin_writer* w, const uint8_t* p, size_t n) {
    if (!bw_ensure(w, n)) return;
    memcpy(w->data + w->len, p, n);
    w->len += n;
}
static void bw_f32_arr(bin_writer* w, const float* a, size_t n) {
    for (size_t i = 0; i < n; ++i) bw_f32(w, a[i]);
}
static void bw_slots(bin_writer* w, const s6k_channel_slots* s) {
    bw_u8(w, s->channel_mask);
    bw_u8(w, s->ext_count);
    bw_i8(w, s->metallic_slot);
    bw_i8(w, s->thickness_slot);
    bw_i8(w, s->opacity_slot);
    bw_i8(w, s->emissive_slot);
    bw_u8(w, s->emissive_mode);
    bw_i8(w, s->aniso_slot);
}

static void dump_preset_canonical_v2(const s6k_preset* p, bin_writer* w) {
    w->len = 0;
    bw_u32(w, 0x444B3653u); /* "S6KD" */
    bw_u32(w, 2u);

    bw_u32(w, p->magic);
    bw_u16(w, p->version_major);
    bw_u16(w, p->version_minor);
    bw_u16(w, p->profile);
    bw_u16(w, p->flags);
    bw_u32(w, p->total_bytes);
    bw_u32(w, p->crc32c);
    bw_u32(w, p->seed);
    bw_u16(w, p->native_res_log2);
    bw_u16(w, p->halo_px);
    bw_u16(w, p->core_words);
    bw_f32(w, p->phys_size_m);
    bw_f32(w, p->height_scale_m);
    bw_u8(w, p->slug_len);
    bw_bytes(w, (const uint8_t*)p->slug, p->slug_len);

    bw_f32_arr(w, p->core_f32, S6K_CORE_WORDS);

    bw_u8(w, p->has_ncap);
    if (p->has_ncap) {
        const s6k_ncap_section* n = &p->ncap;
        bw_u8(w, n->is_v5);
        bw_u16(w, n->hidden_h);
        bw_u8(w, n->num_levels);
        bw_u8(w, n->flags);
        bw_u8(w, n->weight_bits);
        bw_u8(w, n->channel_mask);
        bw_u8(w, n->aux_type);
        bw_slots(w, &n->slots);
        bw_f32(w, n->aux_mean);
        bw_f32(w, n->aux_std);
        bw_f32_arr(w, n->ext_mean, 4);
        bw_f32_arr(w, n->ext_std, 4);
        bw_bytes(w, n->level_steps, 8);
        for (uint32_t i = 0; i < 4u; ++i) bw_i8(w, n->phase_freq[i]);
        for (uint32_t i = 0; i < S6K_HARMONIC_MAX; ++i) {
            bw_i8(w, n->harmonics[i].kx);
            bw_i8(w, n->harmonics[i].ky);
            bw_u8(w, n->harmonics[i].amp_u8);
            bw_u8(w, n->harmonics[i].phi_u8);
            bw_f64(w, n->harmonics[i].amp);
            bw_f64(w, n->harmonics[i].phi);
        }
        bw_f32_arr(w, n->anchor_gain, 8);
        bw_f32_arr(w, n->out_mean, 8);
        bw_f32_arr(w, n->out_std, 8);
        bw_f32(w, n->alpha_cutoff);
        bw_f32(w, n->alpha_slope);
        bw_f32(w, n->alpha_coverage0);
        bw_f32(w, n->emissive_intensity);
        bw_f32_arr(w, n->emissive_ramp, 9);
        bw_u32(w, n->gpu_weights_count);
        bw_f32_arr(w, n->gpu_weights_f32, n->gpu_weights_count);
    }

    bw_u8(w, p->has_ntcb);
    if (p->has_ntcb) {
        const s6k_ntcb_section* t = &p->ntcb;
        bw_u8(w, t->version);
        bw_u8(w, t->flags);
        bw_u8(w, t->border_clamp);
        bw_u8(w, t->has_fine_nca);
        bw_u8(w, t->channel_mask);
        bw_u8(w, t->aux_type);
        bw_slots(w, &t->slots);
        bw_f32(w, t->aux_mean);
        bw_f32(w, t->aux_std);
        bw_u16(w, t->w0);
        bw_u16(w, t->h0);
        bw_u8(w, t->c0);
        bw_u8(w, t->bits0);
        bw_u16(w, t->w1);
        bw_u16(w, t->h1);
        bw_u8(w, t->c1);
        bw_u8(w, t->bits1);
        bw_u8(w, t->h_mlp);
        bw_u8(w, t->num_hidden);
        bw_f32(w, t->max_residual);
        bw_f32_arr(w, t->out_mean, 8);
        bw_f32_arr(w, t->out_std, 8);
        bw_f32_arr(w, t->ext_mean, 4);
        bw_f32_arr(w, t->ext_std, 4);
        bw_f32(w, t->alpha_cutoff);
        bw_f32(w, t->alpha_slope);
        bw_f32(w, t->alpha_coverage0);
        bw_f32(w, t->emissive_intensity);
        bw_f32_arr(w, t->emissive_ramp, 9);
        bw_f32_arr(w, t->g0_min, 16);
        bw_f32_arr(w, t->g0_scale, 16);
        bw_f32_arr(w, t->g1_min, 8);
        bw_f32_arr(w, t->g1_scale, 8);
        bw_u32(w, t->g0_rgba_bytes);
        bw_bytes(w, t->g0_rgba, t->g0_rgba_bytes);
        bw_u32(w, t->g1_rgba_bytes);
        bw_bytes(w, t->g1_rgba, t->g1_rgba_bytes);
        bw_u32(w, t->u_ntc_count);
        bw_f32_arr(w, t->u_ntc_f32, t->u_ntc_count);
        bw_u32(w, t->pbr_weights_count);
        bw_f32_arr(w, t->pbr_weights_f32, t->pbr_weights_count);
        bw_u32(w, t->mlp_encoded_bytes);
        bw_u32(w, t->g0_encoded_bytes);
        bw_u32(w, t->g1_encoded_bytes);
        bw_u32(w, t->total_encoded_bytes);
    }

    bw_u8(w, p->has_meso);
    if (p->has_meso) {
        const s6k_meso_section* m = &p->meso;
        bw_f32(w, m->meso_tile_mm);
        bw_f32(w, m->meso_normal_range);
        bw_u16(w, m->width);
        bw_u16(w, m->height);
        bw_u32(w, m->payload_codec);
        bw_u32(w, m->rgba_bytes);
        bw_bytes(w, m->rgba, m->rgba_bytes);
        bw_u32(w, m->encoded_bytes);
    }

    bw_u32(w, p->float_section_count);
    for (uint32_t i = 0; i < p->float_section_count; ++i) {
        const s6k_float_section* fs = &p->float_sections[i];
        bw_u32(w, fs->fourcc);
        bw_u16(w, fs->codec);
        bw_u16(w, fs->words);
        bw_u32(w, fs->encoded_bytes);
        bw_f32_arr(w, fs->data, fs->words);
    }

    s6k_micro_detail_params md;
    float md_uni[8] = { 0 };
    s6k_infer_micro_detail_params(p, NULL, &md);
    s6k_pack_micro_detail_uniform(&md, md_uni);
    bw_u32(w, md.mode);
    bw_f32_arr(w, md_uni, 8);
}

/* =========================================================================
 * Unit Tests
 * ========================================================================= */
static int test_crc32c_slots_and_api_guards(void) {
    const uint8_t check_vec[9] = { '1','2','3','4','5','6','7','8','9' };
    uint32_t c = s6k_crc32c(check_vec, 9);
    if (c != 0xE3069283u) {
        fprintf(stderr, "FAIL: s6k_crc32c('123456789') = 0x%08X != 0xE3069283\n", c);
        return 0;
    }

    /* Exhaustive channelMask validation over 0..255 */
    uint32_t valid_count = 0;
    for (uint32_t m = 0; m < 256u; ++m) {
        s6k_channel_slots slots;
        s6k_status st = s6k_resolve_channel_slots(m, &slots);
        int reserved = (m & ~0x3Fu) != 0u;
        int both_em = ((m & S6K_CHANNEL_EMISSIVE_RAMP) != 0u) && ((m & S6K_CHANNEL_EMISSIVE_RGB) != 0u);
        int ch_cnt = ((m & 1u) ? 1 : 0) + ((m & 2u) ? 1 : 0) + ((m & 4u) ? 1 : 0)
                   + ((m & 8u) ? 1 : 0) + ((m & 16u) ? 3 : 0) + ((m & 32u) ? 2 : 0);
        int expect_ok = !reserved && !both_em && ch_cnt <= 4;
        if (expect_ok) {
            if (st != S6K_OK || slots.ext_count != (uint8_t)ch_cnt) {
                fprintf(stderr, "FAIL: s6k_resolve_channel_slots(0x%02X) failed unexpectedly\n", m);
                return 0;
            }
            valid_count++;
        } else if (st != S6K_ERR_FORMAT_INVALID_CHANNEL_MASK) {
            fprintf(stderr, "FAIL: s6k_resolve_channel_slots(0x%02X) should reject, got %s\n", m, s6k_status_name(st));
            return 0;
        }
    }

    /* Defensive API guards */
    s6k_preset* p = (s6k_preset*)(uintptr_t)0x1;
    if (s6k_decode(NULL, 0, NULL, NULL) != S6K_ERR_INVALID_ARG) return 0;
    if (s6k_decode(NULL, 0, NULL, &p) != S6K_ERR_FORMAT_INVALID_INPUT || p != NULL) return 0;
    s6k_allocator bad_alloc = { 0, NULL, NULL, NULL };
    if (s6k_decode(check_vec, 9, &bad_alloc, &p) != S6K_ERR_INVALID_ARG || p != NULL) return 0;

    /* Micro-detail explicit overrides & snapping */
    s6k_micro_detail_options opts;
    memset(&opts, 0, sizeof(opts));
    opts.struct_size = (uint32_t)sizeof(opts);
    opts.mode = S6K_MICRO_DETAIL_FIBROUS;
    opts.override_mask = S6K_MD_OVR_STRENGTH | S6K_MD_OVR_ANISO_RATIO | S6K_MD_OVR_ANISO_ANGLE | S6K_MD_OVR_FADE_START_MAG;
    opts.strength = 5.0f;          /* clamps to 2.0 */
    opts.aniso_ratio = 7.2f;       /* snaps to 8.0 */
    opts.aniso_angle_rad = 1.4f;   /* snaps to pi/2 */
    opts.fade_start_mag = 1.0f;    /* clamps to 4.0 */
    s6k_micro_detail_params md;
    float uni[8];
    if (s6k_infer_micro_detail_params(NULL, &opts, &md) != S6K_OK) return 0;
    if (s6k_pack_micro_detail_uniform(&md, uni) != S6K_OK) return 0;
    if (uni[0] != 2.0f || uni[1] != 2.0f || uni[4] != 0.0f || uni[5] != 8.0f
     || fabsf(uni[6] - 1.57079637f) > 1e-5f || uni[7] != 4.0f) {
        fprintf(stderr, "FAIL: micro-detail override snapping mismatch\n");
        return 0;
    }

    printf("[PASS] CRC32C (0xE3069283), 256 channelMask (%u valid), API guards & micro-detail overrides\n", valid_count);
    return 1;
}

static int test_presets_corpus(const char* fixtures_dir) {
    char filepath[1024];
    snprintf(filepath, sizeof(filepath), "%s/presets_corpus.bin", fixtures_dir);
    FILE* f = fopen(filepath, "rb");
    if (!f) {
        fprintf(stderr, "FAIL: Could not open %s\n", filepath);
        return 0;
    }

    uint32_t magic = 0, ver = 0, count = 0;
    if (!fr_u32(f, &magic) || !fr_u32(f, &ver) || !fr_u32(f, &count)
     || magic != 0x50433653u || ver != 1u || count < 147u) {
        fprintf(stderr, "FAIL: Invalid presets_corpus.bin header (magic=0x%08X ver=%u count=%u)\n", magic, ver, count);
        fclose(f);
        return 0;
    }

    test_alloc_stats ast;
    s6k_allocator alloc = { (uint32_t)sizeof(s6k_allocator), tracked_alloc, tracked_free, &ast };
    bin_writer dump_w = { NULL, 0, 0 };
    uint8_t* raw_buf = NULL; size_t raw_cap = 0;
    uint8_t* exp_buf = NULL; size_t exp_cap = 0;

    uint32_t passed = 0, ntc_count = 0, ncap_count = 0, meso_count = 0, opt_sec_count = 0, par_checked = 0;
    int tested_oom = 0, tested_par_oom = 0, tested_meso_oom = 0;

    for (uint32_t i = 0; i < count; ++i) {
        char name[256];
        uint32_t raw_len = 0, exp_len = 0;
        if (!fr_str(f, name, sizeof(name))
         || !fr_u32(f, &raw_len) || !ensure_buf(&raw_buf, &raw_cap, raw_len) || !fr_exact(f, raw_buf, raw_len)
         || !fr_u32(f, &exp_len) || !ensure_buf(&exp_buf, &exp_cap, exp_len) || !fr_exact(f, exp_buf, exp_len)) {
            fprintf(stderr, "FAIL: Truncated presets_corpus.bin at entry %u\n", i);
            goto fail;
        }

        reset_alloc_stats(&ast);
        s6k_preset* preset = NULL;
        s6k_status st = s6k_decode(raw_buf, raw_len, &alloc, &preset);
        if (st != S6K_OK || !preset) {
            fprintf(stderr, "FAIL: [%s] s6k_decode returned %s (%s)\n", name, s6k_status_name(st), s6k_status_js_code(st));
            goto fail;
        }

        /* OOM injection test on first Blueprint (NTCB + NCAP) preset: fail each allocation step 1..N & assert 0 B leak */
        if (!tested_oom && preset->has_ntcb && preset->has_ncap) {
            size_t total_allocs = ast.alloc_calls;
            for (size_t fail_n = 1; fail_n <= total_allocs; ++fail_n) {
                test_alloc_stats oom_st;
                reset_alloc_stats(&oom_st);
                oom_st.fail_after_n = fail_n;
                s6k_allocator oom_alloc = { (uint32_t)sizeof(s6k_allocator), tracked_alloc, tracked_free, &oom_st };
                s6k_preset* oom_p = (s6k_preset*)(uintptr_t)0x1;
                s6k_status ost = s6k_decode(raw_buf, raw_len, &oom_alloc, &oom_p);
                if (ost != S6K_ERR_OUT_OF_HOST_MEMORY || oom_p != NULL
                 || oom_st.live_allocs != 0 || oom_st.live_bytes != 0 || oom_st.bad_free_count != 0) {
                    fprintf(stderr, "FAIL: OOM rollback failed at alloc #%zu on %s (st=%s live=%zu)\n",
                        fail_n, name, s6k_status_name(ost), oom_st.live_bytes);
                    s6k_preset_free(preset);
                    goto fail;
                }
            }
            tested_oom = 1;
        }
        if (!tested_par_oom && preset->has_ntcb && preset->has_ncap) {
            size_t total_allocs = ast.alloc_calls;
            for (size_t fail_n = 1; fail_n <= total_allocs; ++fail_n) {
                test_alloc_stats oom_st;
                reset_alloc_stats(&oom_st);
                oom_st.fail_after_n = fail_n;
                s6k_allocator oom_alloc = { (uint32_t)sizeof(s6k_allocator), tracked_alloc, tracked_free, &oom_st };
                s6k_preset* oom_p = (s6k_preset*)(uintptr_t)0x1;
                s6k_status ost = s6k_decode_parallel(raw_buf, raw_len, &oom_alloc, 4u, &oom_p);
                if (ost != S6K_ERR_OUT_OF_HOST_MEMORY || oom_p != NULL
                 || oom_st.live_allocs != 0 || oom_st.live_bytes != 0 || oom_st.bad_free_count != 0) {
                    fprintf(stderr, "FAIL: Parallel OOM rollback failed at alloc #%zu on %s (st=%s live=%zu)\n",
                        fail_n, name, s6k_status_name(ost), oom_st.live_bytes);
                    s6k_preset_free(preset);
                    goto fail;
                }
            }
            tested_par_oom = 1;
        }
        if (!tested_meso_oom && preset->has_meso) {
            size_t total_allocs = ast.alloc_calls;
            for (size_t fail_n = 1; fail_n <= total_allocs; ++fail_n) {
                test_alloc_stats oom_st;
                reset_alloc_stats(&oom_st);
                oom_st.fail_after_n = fail_n;
                s6k_allocator oom_alloc = { (uint32_t)sizeof(s6k_allocator), tracked_alloc, tracked_free, &oom_st };
                s6k_preset* oom_p = (s6k_preset*)(uintptr_t)0x1;
                s6k_status ost = s6k_decode(raw_buf, raw_len, &oom_alloc, &oom_p);
                if (ost != S6K_ERR_OUT_OF_HOST_MEMORY || oom_p != NULL
                 || oom_st.live_allocs != 0 || oom_st.live_bytes != 0 || oom_st.bad_free_count != 0) {
                    fprintf(stderr, "FAIL: MESO OOM rollback failed at alloc #%zu on %s (st=%s live=%zu)\n",
                        fail_n, name, s6k_status_name(ost), oom_st.live_bytes);
                    s6k_preset_free(preset);
                    goto fail;
                }
            }
            tested_meso_oom = 1;
        }

        if (preset->has_ntcb) ntc_count++;
        if (preset->has_ncap) ncap_count++;
        if (preset->has_meso) meso_count++;
        opt_sec_count += preset->float_section_count;

        dump_preset_canonical_v2(preset, &dump_w);
        if (dump_w.len != exp_len || memcmp(dump_w.data, exp_buf, exp_len) != 0) {
            size_t first_diff = 0;
            size_t min_len = (dump_w.len < exp_len) ? dump_w.len : exp_len;
            while (first_diff < min_len && dump_w.data[first_diff] == exp_buf[first_diff]) first_diff++;
            fprintf(stderr,
                "FAIL: [%s] canonical LE dump mismatch! len=%zu vs expected=%u, first_diff=%zu (got=0x%02X exp=0x%02X)\n",
                name, dump_w.len, exp_len, first_diff,
                first_diff < dump_w.len ? dump_w.data[first_diff] : 0u,
                first_diff < exp_len ? exp_buf[first_diff] : 0u);
            s6k_preset_free(preset);
            goto fail;
        }

        uint8_t is_ntcb = preset->has_ntcb;
        s6k_preset_free(preset);
        if (ast.live_allocs != 0 || ast.live_bytes != 0 || ast.bad_free_count != 0) {
            fprintf(stderr, "FAIL: [%s] memory leak: live_allocs=%zu live_bytes=%zu bad_free=%u\n",
                name, ast.live_allocs, ast.live_bytes, ast.bad_free_count);
            goto fail;
        }

        /* Verify s6k_decode_parallel() bit-exact parity & non-thread-safe allocator safety on EVERY NTCB preset */
        if (is_ntcb) {
            uint32_t thread_counts[3] = { 0u, 2u, 6u };
            uint32_t n_trials = (par_checked < 4u) ? 3u : 1u;
            for (uint32_t tc = 0u; tc < n_trials; ++tc) {
                test_alloc_stats past;
                reset_alloc_stats(&past);
                s6k_allocator palloc = { (uint32_t)sizeof(s6k_allocator), tracked_alloc, tracked_free, &past };
                s6k_preset* ppreset = NULL;
                s6k_status pst = s6k_decode_parallel(raw_buf, raw_len, &palloc, thread_counts[tc], &ppreset);
                if (pst != S6K_OK || !ppreset) {
                    fprintf(stderr, "FAIL: [%s] s6k_decode_parallel(threads=%u) returned %s\n",
                        name, thread_counts[tc], s6k_status_name(pst));
                    goto fail;
                }
                dump_preset_canonical_v2(ppreset, &dump_w);
                if (dump_w.len != exp_len || memcmp(dump_w.data, exp_buf, exp_len) != 0) {
                    fprintf(stderr, "FAIL: [%s] s6k_decode_parallel(threads=%u) canonical dump mismatch!\n",
                        name, thread_counts[tc]);
                    s6k_preset_free(ppreset);
                    goto fail;
                }
                s6k_preset_free(ppreset);
                if (past.live_allocs != 0 || past.live_bytes != 0 || past.bad_free_count != 0) {
                    fprintf(stderr, "FAIL: [%s] s6k_decode_parallel(threads=%u) memory leak: live=%zu bad_free=%u\n",
                        name, thread_counts[tc], past.live_bytes, past.bad_free_count);
                    goto fail;
                }
            }
            par_checked++;
        }
        passed++;
    }

    if (!tested_oom || !tested_par_oom || !tested_meso_oom || meso_count < 2u || par_checked < 2u) {
        fprintf(stderr, "FAIL: Missing coverage (oom=%d par_oom=%d meso_oom=%d meso=%u par=%u)\n",
            tested_oom, tested_par_oom, tested_meso_oom, meso_count, par_checked);
        goto fail;
    }

    free(raw_buf);
    free(exp_buf);
    free(dump_w.data);
    fclose(f);
    printf("[PASS] Presets + Synthetics Canonical LE Parity: %u/%u memcmp==0 (NTCB=%u [parallel=%u], NCAP=%u, MESO=%u, optional=%u, OOM rollback verified, 0 B leaked)\n",
        passed, count, ntc_count, par_checked, ncap_count, meso_count, opt_sec_count);
    return 1;

fail:
    free(raw_buf);
    free(exp_buf);
    free(dump_w.data);
    fclose(f);
    return 0;
}

static int test_fuzz_corpus(const char* fixtures_dir) {
    char filepath[1024];
    snprintf(filepath, sizeof(filepath), "%s/fuzz_corpus.bin", fixtures_dir);
    FILE* f = fopen(filepath, "rb");
    if (!f) {
        fprintf(stderr, "FAIL: Could not open %s\n", filepath);
        return 0;
    }

    uint32_t magic = 0, ver = 0, base_count = 0, count = 0;
    if (!fr_u32(f, &magic) || !fr_u32(f, &ver) || !fr_u32(f, &base_count)
     || magic != 0x46433653u || ver != 2u || base_count == 0u || base_count > 16u) {
        fprintf(stderr, "FAIL: Invalid fuzz_corpus.bin v2 header\n");
        fclose(f);
        return 0;
    }

    uint8_t* bases[16] = { 0 };
    uint32_t base_lens[16] = { 0 };
    uint8_t* work_buf = NULL;
    size_t   work_cap = 0;
    uint32_t ok_matched = 0, err_matched = 0, preflight_zero_alloc = 0, late_cleanups = 0, mismatches = 0;

    for (uint32_t b = 0; b < base_count; ++b) {
        if (!fr_u32(f, &base_lens[b])) goto fail;
        bases[b] = (uint8_t*)malloc(base_lens[b]);
        if (!bases[b] || !fr_exact(f, bases[b], base_lens[b])) goto fail;
    }
    if (!fr_u32(f, &count) || count < 4000u) goto fail;

    test_alloc_stats ast;
    s6k_allocator alloc = { (uint32_t)sizeof(s6k_allocator), tracked_alloc, tracked_free, &ast };

    for (uint32_t i = 0; i < count; ++i) {
        char label[128], exp_code[64];
        uint8_t exp_ok = 0, kind = 0;
        if (!fr_str(f, label, sizeof(label)) || !fr_u8(f, &exp_ok)
         || !fr_str(f, exp_code, sizeof(exp_code)) || !fr_u8(f, &kind)) {
            fprintf(stderr, "FAIL: Truncated fuzz_corpus.bin at case %u\n", i);
            goto fail;
        }

        uint32_t cur_len = 0;
        if (kind == 0u) {
            if (!fr_u32(f, &cur_len)) goto fail;
            if (cur_len > 0 && (!ensure_buf(&work_buf, &work_cap, cur_len) || !fr_exact(f, work_buf, cur_len))) goto fail;
        } else if (kind == 1u) {
            uint8_t base_idx = 0, rw_size = 0, rw_crc = 0;
            uint16_t n_patches = 0, extra_len = 0;
            if (!fr_u8(f, &base_idx) || base_idx >= base_count
             || !fr_u32(f, &cur_len) || !fr_u8(f, &rw_size) || !fr_u8(f, &rw_crc)
             || !fr_u16(f, &n_patches)) goto fail;
            if (!ensure_buf(&work_buf, &work_cap, cur_len)) goto fail;
            size_t copy_n = (cur_len < base_lens[base_idx]) ? (size_t)cur_len : (size_t)base_lens[base_idx];
            memcpy(work_buf, bases[base_idx], copy_n);
            for (uint16_t p = 0; p < n_patches; ++p) {
                uint32_t off = 0; uint8_t val = 0;
                if (!fr_u32(f, &off) || !fr_u8(f, &val) || off >= cur_len) goto fail;
                work_buf[off] = val;
            }
            if (!fr_u16(f, &extra_len)) goto fail;
            if (extra_len > 0) {
                if ((size_t)base_lens[base_idx] + (size_t)extra_len != (size_t)cur_len) goto fail;
                if (!fr_exact(f, work_buf + base_lens[base_idx], extra_len)) goto fail;
            }
            if (rw_size && cur_len >= 0x10u) {
                wr_u32_le(work_buf + 0x0Cu, cur_len);
            }
            if (rw_crc && cur_len >= 0x14u) {
                uint32_t crc = s6k_crc32c(work_buf + 0x14u, (size_t)cur_len - 0x14u);
                wr_u32_le(work_buf + 0x10u, crc);
            }
        } else {
            goto fail;
        }

        reset_alloc_stats(&ast);
        s6k_preset* preset = NULL;
        const uint8_t* input_ptr = (cur_len > 0) ? work_buf : (const uint8_t*)"";
        s6k_status st = s6k_decode(input_ptr, cur_len, &alloc, &preset);
        const char* got_code = s6k_status_js_code(st);

        if (exp_ok) {
            if (st != S6K_OK || !preset) {
                if (mismatches < 10) fprintf(stderr, "FAIL: [%s] expected OK, got %s\n", label, got_code);
                mismatches++;
            } else {
                ok_matched++;
            }
            s6k_preset_free(preset);
        } else {
            if (st == S6K_OK || preset != NULL) {
                if (mismatches < 10) fprintf(stderr, "FAIL: [%s] expected %s, got OK\n", label, exp_code);
                mismatches++;
                s6k_preset_free(preset);
            } else if (strcmp(got_code, exp_code) != 0) {
                if (mismatches < 10) fprintf(stderr, "FAIL: [%s] code mismatch: got=%s exp=%s\n", label, got_code, exp_code);
                mismatches++;
            } else {
                err_matched++;
                if (ast.alloc_calls == 0) preflight_zero_alloc++;
                else late_cleanups++;
            }
            if (strcmp(label, "ntcb_dos_w1_33280") == 0 || strcmp(label, "ntcb_dos_shannon_2048") == 0) {
                if (ast.alloc_calls != 0 || ast.peak_bytes != 0) {
                    fprintf(stderr, "FAIL: [%s] allocated %zu B before preflight reject!\n", label, ast.peak_bytes);
                    mismatches++;
                }
            }
        }

        if (ast.live_allocs != 0 || ast.live_bytes != 0 || ast.bad_free_count != 0) {
            fprintf(stderr, "FAIL: [%s] leak: live_allocs=%zu live_bytes=%zu\n", label, ast.live_allocs, ast.live_bytes);
            goto fail;
        }
    }

    for (uint32_t b = 0; b < base_count; ++b) free(bases[b]);
    free(work_buf);
    fclose(f);

    if (mismatches > 0) {
        fprintf(stderr, "FAIL: %u fuzz mismatches out of %u\n", mismatches, count);
        return 0;
    }
    printf("[PASS] Fuzz + Targeted DoS Parity: %u/%u exact (accepted=%u, rejected=%u [0-alloc preflight=%u, leak-free late=%u], 0 B leaked)\n",
        ok_matched + err_matched, count, ok_matched, err_matched, preflight_zero_alloc, late_cleanups);
    return 1;

fail:
    for (uint32_t b = 0; b < base_count; ++b) free(bases[b]);
    free(work_buf);
    fclose(f);
    return 0;
}

int main(int argc, char** argv) {
    const char* fixtures_dir = (argc >= 2) ? argv[1] : "fixtures";
    int ok = 1;
    ok &= test_crc32c_slots_and_api_guards();
    ok &= test_presets_corpus(fixtures_dir);
    ok &= test_fuzz_corpus(fixtures_dir);
    if (!ok) {
        fprintf(stderr, "=== TEST_CODEC FAILED ===\n");
        return 1;
    }
    printf("=== ALL LIBSYNTH6K_CORE TESTS PASSED ===\n");
    return 0;
}
