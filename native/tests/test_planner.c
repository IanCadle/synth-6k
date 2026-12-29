/*
 * Synth-6K v7.0 Native SDK — Stage A/B Planner Parity & Physical Lowering Tests
 * (native/tests/test_planner.c)
 *
 * Verifies:
 *   1. 26/26 live Dawn Stage-A JSON traces (native/build/traces/<name>.trace.json):
 *      exact op count, op order, kernel ID, workgroups, sampler modes, EVERY
 *      non-layout logical uniform field, 1032B/1024B buffer clears, and exact
 *      COPY_BUF_TO_TEX / COPY_TEX_TO_TEX subresource coordinates & formats.
 *   2. Stage B physical lowering on BOTH Vulkan 1.2+ (align=1) and DirectX 12
 *      (align=256) for all 26 plans: 512B-aligned non-overlapping staging slices,
 *      patched stride uniform words, exact required_dx12_descriptor_slots and
 *      required_vk_descriptor_sets, DX12 staging UAV <-> COPY_SRC transitions.
 *   3. Copy layout edge cases: 1x1, 2x2 (RGBA8, RG8, RG16, RGBA16F, BC5, BC7,
 *      ASTC_4X4), odd-width RG8 (1x1, 3x3, 13x7), multi-row, Vulkan
 *      bufferRowLength & DX12 Footprint.Width/Height.
 *   4. 16-tile 4096^2 unique slices, 2 nonzero array layers & neighbor-layer
 *      isolation, alias-overlap rejection preflight, feature gating, and 0 B
 *      custom allocator leaks.
 */

#include "synth6k/s6k_planner.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* =========================================================================
 * Leak-Tracking Custom Host Allocator
 * ========================================================================= */
typedef struct test_alloc_stats {
    size_t live_bytes;
    size_t live_count;
    size_t peak_bytes;
    size_t total_allocs;
} test_alloc_stats;

static void* tracked_alloc(void* user, size_t size, size_t align) {
    (void)align;
    test_alloc_stats* s = (test_alloc_stats*)user;
    void* p = malloc(size > 0u ? size : 1u);
    if (p) {
        s->live_bytes += size;
        s->live_count++;
        s->total_allocs++;
        if (s->live_bytes > s->peak_bytes) s->peak_bytes = s->live_bytes;
    }
    return p;
}

static void tracked_free(void* user, void* ptr, size_t size) {
    test_alloc_stats* s = (test_alloc_stats*)user;
    if (!ptr) return;
    if (s->live_bytes < size || s->live_count == 0u) {
        fprintf(stderr, "[FATAL] Allocator free mismatch: live=%zu size=%zu count=%zu\n",
            s->live_bytes, size, s->live_count);
        exit(2);
    }
    s->live_bytes -= size;
    s->live_count--;
    free(ptr);
}

/* =========================================================================
 * Minimal Strict Recursive-Descent JSON Parser (for *.trace.json)
 * ========================================================================= */
typedef enum jval_kind {
    J_NULL = 0, J_BOOL, J_NUM, J_STR, J_ARR, J_OBJ
} jval_kind;

typedef struct jval jval;

typedef struct jpair {
    char* key;
    jval* val;
} jpair;

struct jval {
    jval_kind kind;
    int       b;
    double    num;
    char*     str;
    jval**    items;
    size_t    len;
    jpair*    pairs;
};

typedef struct jparser {
    const char* s;
    size_t      pos;
    size_t      len;
} jparser;

static void jskip_ws(jparser* p) {
    while (p->pos < p->len) {
        char c = p->s[p->pos];
        if (c == ' ' || c == '\t' || c == '\r' || c == '\n') p->pos++;
        else break;
    }
}

static void jval_free(jval* v) {
    if (!v) return;
    if (v->kind == J_STR) free(v->str);
    else if (v->kind == J_ARR) {
        for (size_t i = 0; i < v->len; ++i) jval_free(v->items[i]);
        free(v->items);
    } else if (v->kind == J_OBJ) {
        for (size_t i = 0; i < v->len; ++i) {
            free(v->pairs[i].key);
            jval_free(v->pairs[i].val);
        }
        free(v->pairs);
    }
    free(v);
}

static char* jparse_string_raw(jparser* p) {
    if (p->pos >= p->len || p->s[p->pos] != '"') return NULL;
    p->pos++;
    size_t cap = 64u, n = 0u;
    char* buf = (char*)malloc(cap);
    if (!buf) return NULL;
    while (p->pos < p->len) {
        char c = p->s[p->pos++];
        if (c == '"') {
            buf[n] = '\0';
            return buf;
        }
        if (c == '\\' && p->pos < p->len) {
            char e = p->s[p->pos++];
            switch (e) {
                case 'n': c = '\n'; break;
                case 'r': c = '\r'; break;
                case 't': c = '\t'; break;
                case '\\': c = '\\'; break;
                case '"': c = '"'; break;
                case '/': c = '/'; break;
                default: c = e; break;
            }
        }
        if (n + 2u > cap) {
            cap *= 2u;
            char* nb = (char*)realloc(buf, cap);
            if (!nb) { free(buf); return NULL; }
            buf = nb;
        }
        buf[n++] = c;
    }
    free(buf);
    return NULL;
}

static jval* jparse_val(jparser* p);

static jval* jparse_val(jparser* p) {
    jskip_ws(p);
    if (p->pos >= p->len) return NULL;
    char c = p->s[p->pos];
    jval* v = (jval*)calloc(1u, sizeof(jval));
    if (!v) return NULL;

    if (c == '"') {
        v->kind = J_STR;
        v->str = jparse_string_raw(p);
        if (!v->str) { free(v); return NULL; }
        return v;
    }
    if (c == '{') {
        v->kind = J_OBJ;
        p->pos++;
        jskip_ws(p);
        if (p->pos < p->len && p->s[p->pos] == '}') { p->pos++; return v; }
        size_t cap = 8u;
        v->pairs = (jpair*)malloc(cap * sizeof(jpair));
        while (p->pos < p->len) {
            jskip_ws(p);
            char* k = jparse_string_raw(p);
            if (!k) { jval_free(v); return NULL; }
            jskip_ws(p);
            if (p->pos >= p->len || p->s[p->pos] != ':') { free(k); jval_free(v); return NULL; }
            p->pos++;
            jval* child = jparse_val(p);
            if (!child) { free(k); jval_free(v); return NULL; }
            if (v->len == cap) {
                cap *= 2u;
                v->pairs = (jpair*)realloc(v->pairs, cap * sizeof(jpair));
            }
            v->pairs[v->len].key = k;
            v->pairs[v->len].val = child;
            v->len++;
            jskip_ws(p);
            if (p->pos < p->len && p->s[p->pos] == ',') { p->pos++; continue; }
            if (p->pos < p->len && p->s[p->pos] == '}') { p->pos++; return v; }
            jval_free(v);
            return NULL;
        }
        jval_free(v);
        return NULL;
    }
    if (c == '[') {
        v->kind = J_ARR;
        p->pos++;
        jskip_ws(p);
        if (p->pos < p->len && p->s[p->pos] == ']') { p->pos++; return v; }
        size_t cap = 8u;
        v->items = (jval**)malloc(cap * sizeof(jval*));
        while (p->pos < p->len) {
            jval* child = jparse_val(p);
            if (!child) { jval_free(v); return NULL; }
            if (v->len == cap) {
                cap *= 2u;
                v->items = (jval**)realloc(v->items, cap * sizeof(jval*));
            }
            v->items[v->len++] = child;
            jskip_ws(p);
            if (p->pos < p->len && p->s[p->pos] == ',') { p->pos++; continue; }
            if (p->pos < p->len && p->s[p->pos] == ']') { p->pos++; return v; }
            jval_free(v);
            return NULL;
        }
        jval_free(v);
        return NULL;
    }
    if (c == 't' && p->pos + 4u <= p->len && memcmp(p->s + p->pos, "true", 4u) == 0) {
        v->kind = J_BOOL; v->b = 1; p->pos += 4u; return v;
    }
    if (c == 'f' && p->pos + 5u <= p->len && memcmp(p->s + p->pos, "false", 5u) == 0) {
        v->kind = J_BOOL; v->b = 0; p->pos += 5u; return v;
    }
    if (c == 'n' && p->pos + 4u <= p->len && memcmp(p->s + p->pos, "null", 4u) == 0) {
        v->kind = J_NULL; p->pos += 4u; return v;
    }
    {
        char* endp = NULL;
        v->kind = J_NUM;
        v->num = strtod(p->s + p->pos, &endp);
        if (!endp || endp == p->s + p->pos) { free(v); return NULL; }
        p->pos = (size_t)(endp - p->s);
        return v;
    }
}

static const jval* jobj_get(const jval* o, const char* key) {
    if (!o || o->kind != J_OBJ) return NULL;
    for (size_t i = 0; i < o->len; ++i) {
        if (strcmp(o->pairs[i].key, key) == 0) return o->pairs[i].val;
    }
    return NULL;
}

static uint8_t* read_file_all(const char* path, size_t* out_size) {
    FILE* f = fopen(path, "rb");
    if (!f) return NULL;
    if (fseek(f, 0, SEEK_END) != 0) { fclose(f); return NULL; }
    long sz = ftell(f);
    if (sz < 0) { fclose(f); return NULL; }
    rewind(f);
    uint8_t* buf = (uint8_t*)malloc((size_t)sz + 1u);
    if (!buf) { fclose(f); return NULL; }
    size_t got = fread(buf, 1u, (size_t)sz, f);
    fclose(f);
    if (got != (size_t)sz) { free(buf); return NULL; }
    buf[sz] = 0;
    *out_size = (size_t)sz;
    return buf;
}

static jval* load_json_file(const char* path) {
    size_t sz = 0u;
    uint8_t* raw = read_file_all(path, &sz);
    if (!raw) return NULL;
    jparser p;
    p.s = (const char*)raw; p.pos = 0u; p.len = sz;
    jval* root = jparse_val(&p);
    free(raw);
    return root;
}

/* =========================================================================
 * Float / Integer Uniform Comparison Helpers
 * ========================================================================= */
static float u32_as_f32(uint32_t u) {
    float f = 0.0f;
    memcpy(&f, &u, sizeof(float));
    return f;
}

static int32_t u32_as_i32(uint32_t u) {
    int32_t v = 0;
    memcpy(&v, &u, sizeof(int32_t));
    return v;
}

static int cmp_u32_field(const jval* lu, const char* key, uint32_t got, const char* sc, uint32_t op_idx) {
    const jval* jv = jobj_get(lu, key);
    if (!jv || jv->kind != J_NUM) {
        fprintf(stderr, "[FAIL] %s op#%u: missing JSON uint key '%s'\n", sc, op_idx, key);
        return 0;
    }
    uint32_t exp = (uint32_t)(int64_t)llround(jv->num);
    if (exp != got) {
        fprintf(stderr, "[FAIL] %s op#%u: u32 '%s' exp=%u got=%u\n", sc, op_idx, key, exp, got);
        return 0;
    }
    return 1;
}

static int cmp_i32_field(const jval* lu, const char* key, int32_t got, const char* sc, uint32_t op_idx) {
    const jval* jv = jobj_get(lu, key);
    if (!jv || jv->kind != J_NUM) {
        fprintf(stderr, "[FAIL] %s op#%u: missing JSON int key '%s'\n", sc, op_idx, key);
        return 0;
    }
    int32_t exp = (int32_t)llround(jv->num);
    if (exp != got) {
        fprintf(stderr, "[FAIL] %s op#%u: i32 '%s' exp=%d got=%d\n", sc, op_idx, key, exp, got);
        return 0;
    }
    return 1;
}

static int cmp_f32_val(double exp_d, float got, const char* key, const char* sc, uint32_t op_idx) {
    float exp = (float)exp_d;
    float diff = fabsf(exp - got);
    if (diff > 1e-5f) {
        fprintf(stderr, "[FAIL] %s op#%u: f32 '%s' exp=%.7g got=%.7g (diff=%.7g)\n", sc, op_idx, key, exp, got, diff);
        return 0;
    }
    return 1;
}

static int cmp_f32_field(const jval* lu, const char* key, float got, const char* sc, uint32_t op_idx) {
    const jval* jv = jobj_get(lu, key);
    if (!jv || jv->kind != J_NUM) {
        fprintf(stderr, "[FAIL] %s op#%u: missing JSON float key '%s'\n", sc, op_idx, key);
        return 0;
    }
    return cmp_f32_val(jv->num, got, key, sc, op_idx);
}

static int cmp_f32_arr(const jval* lu, const char* key, const uint32_t* u, uint32_t base_idx, uint32_t count, const char* sc, uint32_t op_idx) {
    const jval* jv = jobj_get(lu, key);
    if (!jv || jv->kind != J_ARR || jv->len != count) {
        fprintf(stderr, "[FAIL] %s op#%u: missing/bad array '%s'\n", sc, op_idx, key);
        return 0;
    }
    for (uint32_t k = 0u; k < count; ++k) {
        if (!cmp_f32_val(jv->items[k]->num, u32_as_f32(u[base_idx + k]), key, sc, op_idx)) return 0;
    }
    return 1;
}

static int compare_dispatch_logical_uniform(
    const s6k_op_dispatch_t* d,
    const jval*              lu,
    const char*              sc,
    uint32_t                 op_idx
) {
    const uint32_t* u = d->uniform_u32;
    switch (d->kernel_id) {
        case S6K_KERNEL_NTC_DECODE:
            return cmp_u32_field(lu, "dstW", u[0], sc, op_idx)
                && cmp_u32_field(lu, "dstH", u[1], sc, op_idx)
                && cmp_u32_field(lu, "fullW", u[2], sc, op_idx)
                && cmp_u32_field(lu, "fullH", u[3], sc, op_idx)
                && cmp_u32_field(lu, "w0", u[4], sc, op_idx)
                && cmp_u32_field(lu, "h0", u[5], sc, op_idx)
                && cmp_u32_field(lu, "w1", u[6], sc, op_idx)
                && cmp_u32_field(lu, "h1", u[7], sc, op_idx)
                && cmp_f32_field(lu, "borderClamp", u32_as_f32(u[8]), sc, op_idx)
                && cmp_i32_field(lu, "orgX", u32_as_i32(u[12]), sc, op_idx)
                && cmp_i32_field(lu, "orgY", u32_as_i32(u[13]), sc, op_idx);
        case S6K_KERNEL_NTC_INIT_FINE:
            return cmp_u32_field(lu, "dstW", u[0], sc, op_idx)
                && cmp_u32_field(lu, "dstH", u[1], sc, op_idx)
                && cmp_u32_field(lu, "lv", u[2], sc, op_idx)
                && cmp_u32_field(lu, "seed", u[3], sc, op_idx)
                && cmp_u32_field(lu, "hasCoarseRes", u[4], sc, op_idx)
                && cmp_u32_field(lu, "borderClampFlag", u[5], sc, op_idx)
                && cmp_u32_field(lu, "fullW", u[6], sc, op_idx)
                && cmp_u32_field(lu, "fullH", u[7], sc, op_idx)
                && cmp_f32_field(lu, "noiseMult", u32_as_f32(u[8]), sc, op_idx)
                && cmp_f32_field(lu, "srcOffX", u32_as_f32(u[9]), sc, op_idx)
                && cmp_f32_field(lu, "srcOffY", u32_as_f32(u[10]), sc, op_idx)
                && cmp_f32_field(lu, "srcSpanPx", u32_as_f32(u[11]), sc, op_idx)
                && cmp_i32_field(lu, "orgX", u32_as_i32(u[12]), sc, op_idx)
                && cmp_i32_field(lu, "orgY", u32_as_i32(u[13]), sc, op_idx);
        case S6K_KERNEL_NTC_FUSE_RESIDUAL:
            return cmp_u32_field(lu, "dstW", u[0], sc, op_idx)
                && cmp_u32_field(lu, "dstH", u[1], sc, op_idx)
                && cmp_u32_field(lu, "radius", u[2], sc, op_idx)
                && cmp_u32_field(lu, "flags", u[3], sc, op_idx)
                && cmp_u32_field(lu, "fullW", u[4], sc, op_idx)
                && cmp_u32_field(lu, "fullH", u[5], sc, op_idx)
                && cmp_f32_field(lu, "detailStrength", u32_as_f32(u[8]), sc, op_idx)
                && cmp_f32_field(lu, "maxResidual", u32_as_f32(u[9]), sc, op_idx);
        case S6K_KERNEL_NCA_UPSAMPLE:
            return cmp_u32_field(lu, "gridW", u[0], sc, op_idx)
                && cmp_u32_field(lu, "hiddenH", u[1], sc, op_idx)
                && cmp_u32_field(lu, "wLv", u[2], sc, op_idx)
                && cmp_u32_field(lu, "numSteps", u[4], sc, op_idx)
                && cmp_u32_field(lu, "seed", u[5], sc, op_idx)
                && cmp_u32_field(lu, "hasPrev", u[6], sc, op_idx)
                && cmp_u32_field(lu, "numLevels", u[7], sc, op_idx)
                && cmp_f32_field(lu, "srcOffX", u32_as_f32(u[9]), sc, op_idx)
                && cmp_f32_field(lu, "srcOffY", u32_as_f32(u[10]), sc, op_idx)
                && cmp_f32_field(lu, "noiseMult", u32_as_f32(u[11]), sc, op_idx)
                && cmp_i32_field(lu, "originX", u32_as_i32(u[12]), sc, op_idx)
                && cmp_i32_field(lu, "originY", u32_as_i32(u[13]), sc, op_idx)
                && cmp_i32_field(lu, "fullW", u32_as_i32(u[14]), sc, op_idx)
                && cmp_i32_field(lu, "srcSpanPx", u32_as_i32(u[15]), sc, op_idx);
        case S6K_KERNEL_NCA_STEP:
            return cmp_u32_field(lu, "gridW", u[0], sc, op_idx)
                && cmp_u32_field(lu, "hiddenH", u[1], sc, op_idx)
                && cmp_u32_field(lu, "wLv", u[2], sc, op_idx)
                && cmp_u32_field(lu, "stepIdx", u[3], sc, op_idx)
                && cmp_u32_field(lu, "numSteps", u[4], sc, op_idx)
                && cmp_u32_field(lu, "seed", u[5], sc, op_idx)
                && cmp_u32_field(lu, "hasPrev", u[6], sc, op_idx)
                && cmp_u32_field(lu, "numLevels", u[7], sc, op_idx)
                && cmp_f32_field(lu, "stepFrac", u32_as_f32(u[8]), sc, op_idx)
                && cmp_i32_field(lu, "fullW", u32_as_i32(u[14]), sc, op_idx);
        case S6K_KERNEL_NCA_PACK_PBR:
            return cmp_u32_field(lu, "outW", u[0], sc, op_idx)
                && cmp_u32_field(lu, "hiddenH", u[1], sc, op_idx)
                && cmp_u32_field(lu, "numLevels", u[7], sc, op_idx)
                && cmp_f32_field(lu, "normalRangeParam", u32_as_f32(u[8]), sc, op_idx)
                && cmp_i32_field(lu, "srcOffX", u32_as_i32(u[12]), sc, op_idx)
                && cmp_i32_field(lu, "srcOffY", u32_as_i32(u[13]), sc, op_idx)
                && cmp_i32_field(lu, "dstOffX", u32_as_i32(u[14]), sc, op_idx)
                && cmp_i32_field(lu, "dstOffY", u32_as_i32(u[15]), sc, op_idx);
        case S6K_KERNEL_NCA_PACK_EXT:
            return cmp_u32_field(lu, "outW", u[0], sc, op_idx)
                && cmp_u32_field(lu, "hiddenH", u[1], sc, op_idx)
                && cmp_u32_field(lu, "writeMask", u[4], sc, op_idx)
                && cmp_u32_field(lu, "numLevels", u[7], sc, op_idx)
                && cmp_i32_field(lu, "srcOffX", u32_as_i32(u[12]), sc, op_idx)
                && cmp_i32_field(lu, "srcOffY", u32_as_i32(u[13]), sc, op_idx)
                && cmp_i32_field(lu, "dstOffX", u32_as_i32(u[14]), sc, op_idx)
                && cmp_i32_field(lu, "dstOffY", u32_as_i32(u[15]), sc, op_idx);
        case S6K_KERNEL_PACK_GLTF_PBR:
            return cmp_u32_field(lu, "dstW", u[0], sc, op_idx)
                && cmp_u32_field(lu, "dstH", u[1], sc, op_idx)
                && cmp_u32_field(lu, "auxOrPackedSlots", u[4], sc, op_idx)
                && cmp_u32_field(lu, "packMode", u[5], sc, op_idx)
                && cmp_u32_field(lu, "auxCh", u[6], sc, op_idx)
                && cmp_u32_field(lu, "v5Flags", u[7], sc, op_idx)
                && cmp_f32_field(lu, "fallbackMetallic", u32_as_f32(u[8]), sc, op_idx)
                && cmp_f32_field(lu, "fallbackThickness", u32_as_f32(u[9]), sc, op_idx)
                && (!jobj_get(lu, "normalRangeParam") || cmp_f32_field(lu, "normalRangeParam", u32_as_f32(u[10]), sc, op_idx))
                && cmp_i32_field(lu, "srcOffX", u32_as_i32(u[12]), sc, op_idx)
                && cmp_i32_field(lu, "srcOffY", u32_as_i32(u[13]), sc, op_idx)
                && cmp_i32_field(lu, "dstOffX", u32_as_i32(u[14]), sc, op_idx)
                && cmp_i32_field(lu, "dstOffY", u32_as_i32(u[15]), sc, op_idx);
        case S6K_KERNEL_MIP_JOINT:
            return cmp_u32_field(lu, "dstW", u[0], sc, op_idx)
                && cmp_u32_field(lu, "dstH", u[1], sc, op_idx)
                && cmp_u32_field(lu, "srcW", u[2], sc, op_idx)
                && cmp_u32_field(lu, "srcH", u[3], sc, op_idx)
                && cmp_f32_field(lu, "normalRangeParam", u32_as_f32(u[4]), sc, op_idx)
                && cmp_f32_field(lu, "linearAlbedoMips", u32_as_f32(u[5]), sc, op_idx);
        case S6K_KERNEL_MIP_JOINT_EXT:
            return cmp_u32_field(lu, "dstW", u[0], sc, op_idx)
                && cmp_u32_field(lu, "dstH", u[1], sc, op_idx)
                && cmp_u32_field(lu, "srcW", u[2], sc, op_idx)
                && cmp_u32_field(lu, "srcH", u[3], sc, op_idx)
                && cmp_f32_field(lu, "alphaSlot", u32_as_f32(u[4]), sc, op_idx)
                && cmp_f32_field(lu, "alphaCutoff", u32_as_f32(u[5]), sc, op_idx)
                && (!jobj_get(lu, "normalRangeParam") || cmp_f32_field(lu, "normalRangeParam", u32_as_f32(u[6]), sc, op_idx))
                && (!jobj_get(lu, "linearAlbedoMips") || cmp_f32_field(lu, "linearAlbedoMips", u32_as_f32(u[7]), sc, op_idx));
        case S6K_KERNEL_ALPHA_HIST:
            return cmp_u32_field(lu, "w", u[0], sc, op_idx)
                && cmp_u32_field(lu, "h", u[1], sc, op_idx)
                && cmp_u32_field(lu, "alphaSlot", u[2], sc, op_idx)
                && cmp_u32_field(lu, "isMip0Ref", u[3], sc, op_idx)
                && cmp_f32_field(lu, "alphaCutoff", u32_as_f32(u[4]), sc, op_idx);
        case S6K_KERNEL_ALPHA_SOLVE:
            return cmp_u32_field(lu, "texelCount", u[0], sc, op_idx)
                && cmp_f32_field(lu, "alphaCutoff", u32_as_f32(u[4]), sc, op_idx)
                && cmp_f32_field(lu, "scaleMin", u32_as_f32(u[5]), sc, op_idx)
                && cmp_f32_field(lu, "scaleMax", u32_as_f32(u[6]), sc, op_idx)
                && cmp_f32_field(lu, "fallbackC0", u32_as_f32(u[7]), sc, op_idx);
        case S6K_KERNEL_ALPHA_APPLY:
            return cmp_u32_field(lu, "w", u[0], sc, op_idx)
                && cmp_u32_field(lu, "h", u[1], sc, op_idx)
                && cmp_u32_field(lu, "alphaSlot", u[2], sc, op_idx)
                && cmp_f32_field(lu, "alphaCutoff", u32_as_f32(u[4]), sc, op_idx);
        case S6K_KERNEL_ENCODE_BCN_PAIR:
        case S6K_KERNEL_ENCODE_BCN_EXT:
        case S6K_KERNEL_ENCODE_ASTC_PAIR:
            return cmp_u32_field(lu, "srcW", u[0], sc, op_idx)
                && cmp_u32_field(lu, "srcH", u[1], sc, op_idx)
                && cmp_u32_field(lu, "flags", u[3], sc, op_idx);
        case S6K_KERNEL_DETAIL_PACK_NORMAL_BUF:
        case S6K_KERNEL_DETAIL_PACK_SCALAR_BUF:
            return cmp_u32_field(lu, "srcW", u[0], sc, op_idx)
                && cmp_u32_field(lu, "srcH", u[1], sc, op_idx)
                && cmp_u32_field(lu, "mode", u[3], sc, op_idx);
        case S6K_KERNEL_DETAIL_PACK_NORMAL16_STATE:
            return cmp_u32_field(lu, "outW", u[0], sc, op_idx)
                && cmp_u32_field(lu, "outH", u[1], sc, op_idx)
                && cmp_u32_field(lu, "mode", u[3], sc, op_idx)
                && cmp_f32_field(lu, "normalRangeParam", u32_as_f32(u[4]), sc, op_idx)
                && cmp_f32_field(lu, "srcOffX", u32_as_f32(u[5]), sc, op_idx)
                && cmp_f32_field(lu, "srcOffY", u32_as_f32(u[6]), sc, op_idx);
        case S6K_KERNEL_PT_MIP:
            return cmp_u32_field(lu, "dstW", u[0], sc, op_idx)
                && cmp_u32_field(lu, "dstH", u[1], sc, op_idx)
                && cmp_u32_field(lu, "srcW", u[2], sc, op_idx)
                && cmp_u32_field(lu, "srcH", u[3], sc, op_idx)
                && cmp_u32_field(lu, "isSrgb", u[4], sc, op_idx);
        case S6K_KERNEL_APPLY_LIVING_PREVIEW:
            return cmp_f32_field(lu, "wetness", u32_as_f32(u[0]), sc, op_idx)
                && cmp_f32_field(lu, "patina", u32_as_f32(u[1]), sc, op_idx)
                && cmp_f32_field(lu, "wear", u32_as_f32(u[2]), sc, op_idx)
                && cmp_f32_field(lu, "roughBias", u32_as_f32(u[3]), sc, op_idx)
                && cmp_f32_arr(lu, "coatKc", u, 4u, 3u, sc, op_idx)
                && cmp_f32_field(lu, "coatDepth", u32_as_f32(u[7]), sc, op_idx)
                && cmp_f32_arr(lu, "coatSc", u, 8u, 3u, sc, op_idx);
        case S6K_KERNEL_ANTIREPEAT_BLEND:
        case S6K_KERNEL_ANTIREPEAT_FLOW:
            return cmp_f32_field(lu, "outW", u32_as_f32(u[0]), sc, op_idx)
                && cmp_f32_field(lu, "outH", u32_as_f32(u[1]), sc, op_idx)
                && cmp_f32_field(lu, "srcW", u32_as_f32(u[2]), sc, op_idx)
                && cmp_f32_field(lu, "srcH", u32_as_f32(u[3]), sc, op_idx)
                && cmp_f32_field(lu, "scale", u32_as_f32(u[4]), sc, op_idx)
                && cmp_u32_field(lu, "seed", u[5], sc, op_idx)
                && cmp_f32_arr(lu, "tileOffset", u, 6u, 2u, sc, op_idx)
                && cmp_f32_arr(lu, "meanAlb", u, 8u, 3u, sc, op_idx)
                && cmp_f32_field(lu, "contrastPreserve", u32_as_f32(u[11]), sc, op_idx)
                && cmp_f32_field(lu, "meanRough", u32_as_f32(u[12]), sc, op_idx)
                && cmp_f32_field(lu, "rotCode", u32_as_f32(u[13]), sc, op_idx)
                && cmp_f32_field(lu, "wrapPeriod", u32_as_f32(u[14]), sc, op_idx)
                && cmp_f32_field(lu, "heightSharpen", u32_as_f32(u[15]), sc, op_idx)
                && cmp_f32_field(lu, "uvRepeat", u32_as_f32(u[16]), sc, op_idx)
                && cmp_f32_field(lu, "normalRangeParam", u32_as_f32(u[17]), sc, op_idx)
                && cmp_f32_field(lu, "flowStrength", u32_as_f32(u[18]), sc, op_idx)
                && cmp_f32_field(lu, "useLinearAlb", u32_as_f32(u[19]), sc, op_idx)
                && (d->kernel_id != S6K_KERNEL_ANTIREPEAT_FLOW ||
                    (cmp_f32_field(lu, "flowW", u32_as_f32(u[20]), sc, op_idx) &&
                     cmp_f32_field(lu, "flowH", u32_as_f32(u[21]), sc, op_idx)));
        case S6K_KERNEL_SPOT_EDIT:
            return cmp_f32_field(lu, "ax", u32_as_f32(u[0]), sc, op_idx)
                && cmp_f32_field(lu, "ay", u32_as_f32(u[1]), sc, op_idx)
                && cmp_f32_field(lu, "bx", u32_as_f32(u[2]), sc, op_idx)
                && cmp_f32_field(lu, "by", u32_as_f32(u[3]), sc, op_idx)
                && cmp_f32_field(lu, "radius", u32_as_f32(u[4]), sc, op_idx)
                && cmp_f32_field(lu, "heightDelta", u32_as_f32(u[5]), sc, op_idx)
                && cmp_f32_field(lu, "wetness", u32_as_f32(u[6]), sc, op_idx)
                && cmp_f32_field(lu, "patina", u32_as_f32(u[7]), sc, op_idx)
                && cmp_f32_field(lu, "wear", u32_as_f32(u[8]), sc, op_idx)
                && cmp_f32_field(lu, "rimStrength", u32_as_f32(u[9]), sc, op_idx)
                && cmp_f32_field(lu, "normalStrength", u32_as_f32(u[10]), sc, op_idx)
                && cmp_f32_field(lu, "isCapsule", u32_as_f32(u[11]), sc, op_idx)
                && cmp_f32_arr(lu, "rect", u, 12u, 4u, sc, op_idx)
                && cmp_f32_field(lu, "texW", u32_as_f32(u[16]), sc, op_idx)
                && cmp_f32_field(lu, "texH", u32_as_f32(u[17]), sc, op_idx)
                && cmp_f32_field(lu, "wrap", u32_as_f32(u[18]), sc, op_idx)
                && (!jobj_get(lu, "normalRangeParam") || cmp_f32_field(lu, "normalRangeParam", u32_as_f32(u[19]), sc, op_idx))
                && cmp_f32_arr(lu, "coatKc", u, 20u, 3u, sc, op_idx)
                && cmp_f32_field(lu, "coatDepth", u32_as_f32(u[23]), sc, op_idx)
                && cmp_f32_arr(lu, "coatSc", u, 24u, 3u, sc, op_idx)
                && cmp_f32_field(lu, "roughBias", u32_as_f32(u[27]), sc, op_idx)
                && (!jobj_get(lu, "linearAlbedoMips") || cmp_f32_field(lu, "linearAlbedoMips", u32_as_f32(u[28]), sc, op_idx));
        case S6K_KERNEL_SPOT_EDIT_MULTI:
            return cmp_f32_field(lu, "segCount", u32_as_f32(u[0]), sc, op_idx)
                && cmp_f32_field(lu, "radius", u32_as_f32(u[4]), sc, op_idx)
                && cmp_f32_field(lu, "heightDelta", u32_as_f32(u[5]), sc, op_idx)
                && cmp_f32_field(lu, "wetness", u32_as_f32(u[6]), sc, op_idx)
                && cmp_f32_field(lu, "patina", u32_as_f32(u[7]), sc, op_idx)
                && cmp_f32_field(lu, "wear", u32_as_f32(u[8]), sc, op_idx)
                && cmp_f32_field(lu, "rimStrength", u32_as_f32(u[9]), sc, op_idx)
                && cmp_f32_field(lu, "normalStrength", u32_as_f32(u[10]), sc, op_idx)
                && cmp_f32_field(lu, "isMulti", u32_as_f32(u[11]), sc, op_idx)
                && cmp_f32_arr(lu, "rect", u, 12u, 4u, sc, op_idx)
                && cmp_f32_field(lu, "texW", u32_as_f32(u[16]), sc, op_idx)
                && cmp_f32_field(lu, "texH", u32_as_f32(u[17]), sc, op_idx)
                && cmp_f32_field(lu, "wrap", u32_as_f32(u[18]), sc, op_idx)
                && (!jobj_get(lu, "normalRangeParam") || cmp_f32_field(lu, "normalRangeParam", u32_as_f32(u[19]), sc, op_idx))
                && cmp_f32_arr(lu, "coatKc", u, 20u, 3u, sc, op_idx)
                && cmp_f32_field(lu, "coatDepth", u32_as_f32(u[23]), sc, op_idx)
                && cmp_f32_arr(lu, "coatSc", u, 24u, 3u, sc, op_idx)
                && cmp_f32_field(lu, "roughBias", u32_as_f32(u[27]), sc, op_idx)
                && (!jobj_get(lu, "linearAlbedoMips") || cmp_f32_field(lu, "linearAlbedoMips", u32_as_f32(u[28]), sc, op_idx));
        case S6K_KERNEL_SPOT_MIP_SUBRECT:
            return cmp_u32_field(lu, "dstW", u[0], sc, op_idx)
                && cmp_u32_field(lu, "dstH", u[1], sc, op_idx)
                && cmp_u32_field(lu, "srcOffX", u[2], sc, op_idx)
                && cmp_u32_field(lu, "srcOffY", u[3], sc, op_idx)
                && cmp_u32_field(lu, "srcMipW", u[4], sc, op_idx)
                && cmp_u32_field(lu, "srcMipH", u[5], sc, op_idx)
                && (!jobj_get(lu, "flags") || cmp_u32_field(lu, "flags", u[6], sc, op_idx))
                && (!jobj_get(lu, "normalRangeBits") || cmp_u32_field(lu, "normalRangeBits", u[7], sc, op_idx));
        default:
            fprintf(stderr, "[FAIL] %s op#%u: unexpected kernel id %d\n", sc, op_idx, (int)d->kernel_id);
            return 0;
    }
}

static const char* sampler_mode_str(s6k_sampler_mode_t m) {
    if (m == S6K_SAMPLER_WRAP)  return "WRAP";
    if (m == S6K_SAMPLER_CLAMP) return "CLAMP";
    return "NONE";
}

/* =========================================================================
 * Stage-B Invariant Verifier (runs on EVERY plan for BOTH VK and DX12!)
 * ========================================================================= */
static int verify_physical_plan_invariants(
    const s6k_plan*         logical,
    const s6k_backend_caps* caps,
    const s6k_allocator*    alloc,
    const char*             label
) {
    s6k_physical_plan* phys = NULL;
    s6k_status st = s6k_lower_physical_plan(logical, caps, alloc, &phys);
    if (st != S6K_OK || !phys) {
        fprintf(stderr, "[FAIL] %s (%s): s6k_lower_physical_plan failed: %s\n",
            label, caps->backend_kind == S6K_BACKEND_VK ? "VK" : "DX12", s6k_status_name(st));
        return 0;
    }

    int ok = 1;
    uint32_t expected_dx12_slots = 0u;
    uint32_t expected_vk_sets = 0u;

    /* 1. Verify staging slices are 512B-aligned and strictly non-overlapping per staging buffer */
    for (uint32_t i = 0u; i < phys->stage_slice_count; ++i) {
        const s6k_stage_slice_t* a = &phys->stage_slices[i];
        if ((a->byte_offset % caps->copy_offset_align) != 0u) {
            fprintf(stderr, "[FAIL] %s: slice %u offset %llu not aligned to %u\n",
                label, i, (unsigned long long)a->byte_offset, caps->copy_offset_align);
            ok = 0; break;
        }
        if (caps->backend_kind == S6K_BACKEND_DX12 && (a->row_pitch_bytes % 256u) != 0u) {
            fprintf(stderr, "[FAIL] %s: DX12 slice %u row_pitch=%u not 256B aligned\n", label, i, a->row_pitch_bytes);
            ok = 0; break;
        }
        for (uint32_t j = i + 1u; j < phys->stage_slice_count; ++j) {
            const s6k_stage_slice_t* b = &phys->stage_slices[j];
            if (a->buf_res_id != b->buf_res_id) continue;
            uint64_t a_end = a->byte_offset + a->byte_size;
            uint64_t b_end = b->byte_offset + b->byte_size;
            if (a->byte_offset < b_end && b->byte_offset < a_end) {
                fprintf(stderr, "[FAIL] %s: overlapping stage slices %u and %u on buf %u!\n",
                    label, i, j, a->buf_res_id);
                ok = 0; break;
            }
        }
        if (!ok) break;
    }

    /* 2. Verify ops, PSO indices, descriptor slot accounting, stride patching, and strict buffer + texture subresource state machine */
    s6k_res_access_t* sim_buf = (s6k_res_access_t*)calloc(phys->resource_count ? phys->resource_count : 1u, sizeof(s6k_res_access_t));
    s6k_res_access_t** sim_tex = (s6k_res_access_t**)calloc(phys->resource_count ? phys->resource_count : 1u, sizeof(s6k_res_access_t*));
    for (uint32_t r = 0u; r < phys->resource_count; ++r) {
        const s6k_plan_resource_t* pr = &phys->resources[r];
        sim_buf[r] = pr->initial_access;
        if (pr->is_external && !pr->is_external_out && pr->initial_access == S6K_ACCESS_UNDEFINED) {
            fprintf(stderr, "[FAIL] %s: external input resource %u has UNDEFINED initial_access (would discard VK pixels!)\n", label, r);
            ok = 0;
        }
        if (pr->kind != S6K_PLAN_RES_BUFFER) {
            uint32_t mips = pr->mip_levels ? pr->mip_levels : 1u;
            uint32_t layers = pr->layers ? pr->layers : 1u;
            uint32_t cnt = mips * layers;
            sim_tex[r] = (s6k_res_access_t*)malloc((size_t)cnt * sizeof(s6k_res_access_t));
            for (uint32_t s = 0u; s < cnt; ++s) sim_tex[r][s] = pr->initial_access;
        }
    }

    for (uint32_t i = 0u; i < phys->op_count && ok; ++i) {
        const s6k_plan_op_t* op = &phys->ops[i];
        if (op->kind == S6K_OP_BARRIER_BUF) {
            if (sim_buf[op->u.barrier_buf.res_id] != op->u.barrier_buf.before) {
                fprintf(stderr, "[FAIL] %s op#%u: BARRIER_BUF res=%u before=%d != tracked=%d\n",
                    label, i, op->u.barrier_buf.res_id, (int)op->u.barrier_buf.before, (int)sim_buf[op->u.barrier_buf.res_id]);
                ok = 0; break;
            }
            sim_buf[op->u.barrier_buf.res_id] = op->u.barrier_buf.after;
        } else if (op->kind == S6K_OP_BARRIER_TEX) {
            const s6k_op_barrier_tex_t* bt = &op->u.barrier_tex;
            const s6k_plan_resource_t* pr = &phys->resources[bt->res_id];
            uint32_t sub = s6k_dx12_calc_subresource(bt->mip, bt->layer, pr->mip_levels ? pr->mip_levels : 1u, pr->layers ? pr->layers : 1u);
            if (bt->dx12_subresource != sub || sim_tex[bt->res_id][sub] != bt->before) {
                fprintf(stderr, "[FAIL] %s op#%u: BARRIER_TEX res=%u sub=%u before=%d != tracked=%d\n",
                    label, i, bt->res_id, sub, (int)bt->before, (int)sim_tex[bt->res_id][sub]);
                ok = 0; break;
            }
            sim_tex[bt->res_id][sub] = bt->after;
        } else if (op->kind == S6K_OP_DISPATCH) {
            const s6k_op_dispatch_t* d = &op->u.dispatch;
            if (d->dx12_pso_index < 0 || d->dx12_pso_index >= (int32_t)S6K_DX12_PSO_COUNT) {
                fprintf(stderr, "[FAIL] %s: invalid dx12_pso_index %d\n", label, d->dx12_pso_index);
                ok = 0; break;
            }
            if (d->dx12_descriptor_offset != expected_dx12_slots) {
                fprintf(stderr, "[FAIL] %s: descriptor offset mismatch exp=%u got=%u\n",
                    label, expected_dx12_slots, d->dx12_descriptor_offset);
                ok = 0; break;
            }
            for (uint32_t bi = 0u; bi < d->binding_count && ok; ++bi) {
                const s6k_plan_binding_t* b = &d->bindings[bi];
                const s6k_plan_resource_t* pr = &phys->resources[b->res_id];
                s6k_res_access_t want = b->is_uav ? S6K_ACCESS_UAV_COMPUTE : S6K_ACCESS_SRV_COMPUTE;
                if (pr->kind == S6K_PLAN_RES_BUFFER) {
                    if (sim_buf[b->res_id] != want) {
                        fprintf(stderr, "[FAIL] %s op#%u (%s): buf res=%u state=%d != want=%d\n",
                            label, i, S6K_KERNEL_ABI[d->kernel_id].name, b->res_id, (int)sim_buf[b->res_id], (int)want);
                        ok = 0; break;
                    }
                } else {
                    uint32_t mips = pr->mip_levels ? pr->mip_levels : 1u;
                    uint32_t layers = pr->layers ? pr->layers : 1u;
                    uint32_t mc = b->mip_count ? b->mip_count : 1u;
                    uint32_t lc = b->layer_count ? b->layer_count : 1u;
                    for (uint32_t l = 0u; l < lc && ok; ++l) {
                        for (uint32_t m = 0u; m < mc && ok; ++m) {
                            uint32_t sub = s6k_dx12_calc_subresource(b->base_mip + m, b->base_layer + l, mips, layers);
                            if (sim_tex[b->res_id][sub] != want) {
                                fprintf(stderr, "[FAIL] %s op#%u (%s): tex res=%u sub=%u state=%d != want=%d\n",
                                    label, i, S6K_KERNEL_ABI[d->kernel_id].name, b->res_id, sub, (int)sim_tex[b->res_id][sub], (int)want);
                                ok = 0;
                            }
                        }
                    }
                }
            }
            expected_dx12_slots += S6K_KERNEL_ABI[d->kernel_id].dx12_table_descriptor_count;
            expected_vk_sets++;
            if (d->stride_word_index >= 0 && d->uniform_u32[d->stride_word_index] == 0u) {
                fprintf(stderr, "[FAIL] %s: dispatch %u stride word unpatched (0)!\n", label, i);
                ok = 0; break;
            }
        } else if (op->kind == S6K_OP_CLEAR_BUFFER) {
            if (sim_buf[op->u.clear_buf.res_id] != S6K_ACCESS_COPY_DST) {
                fprintf(stderr, "[FAIL] %s op#%u: CLEAR_BUFFER buf not in COPY_DST!\n", label, i);
                ok = 0; break;
            }
        } else if (op->kind == S6K_OP_COPY_BUF_TO_TEX) {
            const s6k_op_copy_buf_to_tex_t* c = &op->u.copy_b2t;
            const s6k_plan_resource_t* pr = &phys->resources[c->dst_res_id];
            uint32_t sub = s6k_dx12_calc_subresource(c->dst_mip, c->dst_layer, pr->mip_levels ? pr->mip_levels : 1u, pr->layers ? pr->layers : 1u);
            if (sim_buf[c->src_res_id] != S6K_ACCESS_COPY_SRC || sim_tex[c->dst_res_id][sub] != S6K_ACCESS_COPY_DST) {
                fprintf(stderr, "[FAIL] %s op#%u: COPY_BUF_TO_TEX state violation!\n", label, i);
                ok = 0; break;
            }
            if (c->stage_slice_index < 0 || (uint32_t)c->stage_slice_index >= phys->stage_slice_count) {
                fprintf(stderr, "[FAIL] %s: COPY_BUF_TO_TEX invalid slice %d\n", label, c->stage_slice_index);
                ok = 0; break;
            }
        } else if (op->kind == S6K_OP_COPY_TEX_TO_TEX) {
            const s6k_op_copy_tex_to_tex_t* c = &op->u.copy_t2t;
            const s6k_plan_resource_t* ps = &phys->resources[c->src_res_id];
            const s6k_plan_resource_t* pd = &phys->resources[c->dst_res_id];
            uint32_t ssub = s6k_dx12_calc_subresource(c->src_mip, c->src_layer, ps->mip_levels ? ps->mip_levels : 1u, ps->layers ? ps->layers : 1u);
            uint32_t dsub = s6k_dx12_calc_subresource(c->dst_mip, c->dst_layer, pd->mip_levels ? pd->mip_levels : 1u, pd->layers ? pd->layers : 1u);
            if (sim_tex[c->src_res_id][ssub] != S6K_ACCESS_COPY_SRC || sim_tex[c->dst_res_id][dsub] != S6K_ACCESS_COPY_DST) {
                fprintf(stderr, "[FAIL] %s op#%u: COPY_TEX_TO_TEX state violation!\n", label, i);
                ok = 0; break;
            }
        }
    }
    for (uint32_t r = 0u; r < phys->resource_count; ++r) free(sim_tex[r]);
    free(sim_tex);
    free(sim_buf);

    if (ok && phys->required_dx12_descriptor_slots != expected_dx12_slots) {
        fprintf(stderr, "[FAIL] %s: required_dx12_descriptor_slots exp=%u got=%u\n",
            label, expected_dx12_slots, phys->required_dx12_descriptor_slots);
        ok = 0;
    }
    if (ok && phys->required_vk_descriptor_sets != expected_vk_sets) {
        fprintf(stderr, "[FAIL] %s: required_vk_descriptor_sets exp=%u got=%u\n",
            label, expected_vk_sets, phys->required_vk_descriptor_sets);
        ok = 0;
    }

    s6k_physical_plan_free(phys);
    return ok;
}

/* =========================================================================
 * Test Suite 1: 26/26 Live Dawn Trace Parity
 * ========================================================================= */
static int run_one_trace_scenario(
    const char*          traces_dir,
    const char*          repo_root,
    const char*          file_name,
    const s6k_allocator* alloc,
    uint32_t*            out_total_ops
) {
    char trace_path[1024];
    snprintf(trace_path, sizeof(trace_path), "%s/%s", traces_dir, file_name);
    jval* root = load_json_file(trace_path);
    if (!root) {
        fprintf(stderr, "[FAIL] Could not load trace JSON: %s\n", trace_path);
        return 0;
    }

    const char* id  = jobj_get(root, "id")->str;
    const char* api = jobj_get(root, "api")->str;
    const jval* jpreset = jobj_get(root, "preset");
    const jval* jopts   = jobj_get(root, "options");
    const jval* jops    = jobj_get(root, "ops");
    const jval* jextra  = jobj_get(root, "extra");

    s6k_preset* preset = NULL;
    if (jpreset && jpreset->kind == J_STR) {
        char preset_path[1024];
        snprintf(preset_path, sizeof(preset_path), "%s/%s", repo_root, jpreset->str);
        size_t psz = 0u;
        uint8_t* pbytes = read_file_all(preset_path, &psz);
        if (!pbytes) {
            fprintf(stderr, "[FAIL] %s: failed to read preset %s\n", id, preset_path);
            jval_free(root);
            return 0;
        }
        s6k_status dst = s6k_decode(pbytes, psz, alloc, &preset);
        free(pbytes);
        if (dst != S6K_OK) {
            fprintf(stderr, "[FAIL] %s: s6k_decode failed: %s\n", id, s6k_status_name(dst));
            jval_free(root);
            return 0;
        }
    }

    s6k_plan* plan = NULL;
    s6k_status st = S6K_ERR_INVALID_ARG;

    if (strcmp(api, "bakeMaterial") == 0) {
        s6k_bake_material_desc d;
        memset(&d, 0, sizeof(d));
        d.struct_size  = (uint32_t)sizeof(d);
        d.size         = (uint32_t)jobj_get(jopts, "size")->num;
        d.generate_mips = (jobj_get(jopts, "generateMips") && jobj_get(jopts, "generateMips")->b) ? 1u : 0u;
        d.supports_bc  = 1u;
        d.supports_astc = 0u;
        d.supports_unorm16 = 0u; /* Dawn WebGPU environment lacks texture-formats-tier1 */
        d.normal_range = jobj_get(jopts, "normalRange") ? (float)jobj_get(jopts, "normalRange")->num : 1.0f;
        d.scalar_scale = jobj_get(jopts, "scalarScale") ? (float)jobj_get(jopts, "scalarScale")->num : 1.0f;
        d.linear_albedo_mips = (jobj_get(jopts, "linearAlbedoMips") && jobj_get(jopts, "linearAlbedoMips")->b) ? 1u : 0u;

        const jval* jprof = jobj_get(jopts, "outputProfile");
        if (jprof && jprof->kind == J_STR) {
            if (strcmp(jprof->str, "detail-hybrid") == 0)             d.output_profile = S6K_OUTPUT_DETAIL_HYBRID;
            else if (strcmp(jprof->str, "detail-compact-1tex") == 0)  d.output_profile = S6K_OUTPUT_DETAIL_COMPACT_1TEX;
            else                                                      d.output_profile = S6K_OUTPUT_PBR_2TEX;
        }
        const jval* jcomp = jobj_get(jopts, "compression");
        const jval* jfmt  = jobj_get(jopts, "format");
        if (jcomp && jcomp->kind == J_STR) {
            if (strcmp(jcomp->str, "uncompressed") == 0) d.compression = S6K_COMPRESS_UNCOMPRESSED;
            else if (strcmp(jcomp->str, "bc") == 0)      d.compression = S6K_COMPRESS_BC;
            else if (strcmp(jcomp->str, "astc") == 0)    d.compression = S6K_COMPRESS_ASTC;
            else                                         d.compression = S6K_COMPRESS_AUTO;
        } else if (jfmt && jfmt->kind == J_STR) {
            if (strcmp(jfmt->str, "bc7") == 0) d.compression = S6K_COMPRESS_BC;
            else if (strcmp(jfmt->str, "rgba8") == 0) d.compression = S6K_COMPRESS_UNCOMPRESSED;
        }
        const jval* jda = jobj_get(jopts, "detailAlpha");
        if (jda && jda->kind == J_STR && strcmp(jda->str, "ao") == 0) d.detail_alpha = S6K_DETAIL_ALPHA_AO;
        const jval* jnp = jobj_get(jopts, "normalPrecision");
        if (jnp && jnp->kind == J_STR && strcmp(jnp->str, "16bit") == 0) d.normal_precision = S6K_NORMAL_PREC_16BIT;

        st = s6k_plan_bake_material(preset, &d, alloc, &plan);

    } else if (strcmp(api, "bakeGltfPbr") == 0) {
        s6k_bake_gltf_desc d;
        memset(&d, 0, sizeof(d));
        d.struct_size        = (uint32_t)sizeof(d);
        d.size               = (uint32_t)jobj_get(jopts, "size")->num;
        d.compression        = S6K_COMPRESS_BC;
        d.generate_mips      = (jobj_get(jopts, "generateMips") && jobj_get(jopts, "generateMips")->b) ? 1u : 0u;
        d.linear_albedo_mips = (jobj_get(jopts, "linearAlbedoMips") && jobj_get(jopts, "linearAlbedoMips")->b) ? 1u : 0u;
        d.bc5_normal         = (jobj_get(jopts, "bc5Normal") && jobj_get(jopts, "bc5Normal")->b) ? 1u : 0u;
        d.emit_occlusion     = (jobj_get(jopts, "emitOcclusion") && jobj_get(jopts, "emitOcclusion")->b) ? 1u : 0u;
        d.normal_range       = jobj_get(jopts, "normalRange") ? (float)jobj_get(jopts, "normalRange")->num : 1.0f;
        d.supports_bc        = 1u;
        d.emit_height        = 1u;
        d.emit_thickness     = 1u;
        d.emit_emissive      = 1u;
        d.emit_aniso         = 1u;
        st = s6k_plan_bake_gltf_pbr(preset, &d, alloc, &plan);

    } else if (strcmp(api, "custom_asymmetric_cutout_2048") == 0) {
        s6k_cutout_mip_chain_desc d;
        memset(&d, 0, sizeof(d));
        d.struct_size  = (uint32_t)sizeof(d);
        d.size         = (uint32_t)jobj_get(jopts, "size")->num;
        d.core_w       = (uint32_t)jobj_get(jopts, "coreW")->num;
        d.alpha_slot   = 1u;
        d.alpha_cutoff = (float)jobj_get(jopts, "alphaCutoff")->num;
        d.fallback_c0  = (float)(2015680.0 / 4194304.0);
        d.scale_min    = 0.5f;
        d.scale_max    = 4.0f;
        (void)jextra;
        st = s6k_plan_cutout_mip_chain(&d, alloc, &plan);

    } else if (strcmp(api, "custom_antirepeat_flow") == 0) {
        s6k_antirepeat_desc d;
        memset(&d, 0, sizeof(d));
        d.struct_size        = (uint32_t)sizeof(d);
        d.out_w              = (uint32_t)jobj_get(jopts, "outW")->num;
        d.out_h              = (uint32_t)jobj_get(jopts, "outH")->num;
        d.src_w              = 256u;
        d.src_h              = 256u;
        d.flow_w             = 64u;
        d.flow_h             = 64u;
        d.rotate_mode        = S6K_AR_ROT_FLOW;
        d.scale              = (float)jobj_get(jopts, "scale")->num;
        d.seed               = (float)jobj_get(jopts, "seed")->num;
        d.seed_u32           = (uint32_t)(int64_t)llround(jobj_get(jopts, "seed")->num);
        d.has_seed_u32       = 1u;
        d.seamless           = (jobj_get(jopts, "seamless") && jobj_get(jopts, "seamless")->b) ? 1u : 0u;
        d.normal_range       = (float)jobj_get(jopts, "normalRange")->num;
        d.linear_albedo_mips = jobj_get(jopts, "linearAlbedoMips")->b ? 1u : 0u;
        d.has_flow_tex       = 1u;
        st = s6k_plan_antirepeat(&d, alloc, &plan);

    } else if (strcmp(api, "custom_spot_edit_multi_layer") == 0) {
        s6k_surface_edit_desc d;
        memset(&d, 0, sizeof(d));
        d.struct_size     = (uint32_t)sizeof(d);
        d.tex_w           = (uint32_t)jobj_get(jopts, "size")->num;
        d.tex_h           = d.tex_w;
        const char* fstr  = jobj_get(jopts, "format")->str;
        s6k_tex_format_t tfmt = (strcmp(fstr, "bc7-rgba-unorm") == 0) ? S6K_TEX_FMT_BC7_RGBA_UNORM : S6K_TEX_FMT_RGBA8_UNORM;
        d.format0         = tfmt;
        d.format1         = tfmt;
        s6k_spot_segment seg = { 460.0f, 200.0f, 760.0f, 340.0f };
        d.segment_count   = 1u;
        d.segments        = &seg;
        d.is_capsule      = 1u;
        d.wrap            = 1u;
        d.update_mips     = 1u;
        d.radius          = 12.0f;
        d.height_delta    = -0.35f;
        d.wetness         = 0.80f;
        d.patina          = 0.45f;
        d.wear            = 0.0f;
        d.rim_strength    = 0.25f;
        d.normal_strength = 1.0f;
        d.normal_range       = jobj_get(jopts, "normalRange") ? (float)jobj_get(jopts, "normalRange")->num : 1.0f;
        d.linear_albedo_mips = (jobj_get(jopts, "linearAlbedoMips") && jobj_get(jopts, "linearAlbedoMips")->b) ? 1u : 0u;
        uint32_t layers   = (uint32_t)jobj_get(jopts, "layers")->num;
        uint32_t tlayer   = (uint32_t)jobj_get(jopts, "targetLayer")->num;
        d.target0.resource_key = 0xA001u;
        d.target0.layer        = tlayer;
        d.target0.array_layers = layers;
        d.target1.resource_key = 0xA002u;
        d.target1.layer        = tlayer;
        d.target1.array_layers = layers;
        st = s6k_plan_surface_edit(&d, alloc, &plan);

    } else if (strcmp(api, "custom_living_patina_curve") == 0) {
        s6k_living_preview_desc d;
        memset(&d, 0, sizeof(d));
        d.struct_size = (uint32_t)sizeof(d);
        d.width       = (uint32_t)jobj_get(jopts, "size")->num;
        d.height      = d.width;
        d.patina      = (float)jobj_get(jopts, "patina")->num;
        d.wetness     = (float)jobj_get(jopts, "wetness")->num;
        d.wear        = (float)jobj_get(jopts, "wear")->num;
        d.rough_bias  = (float)jobj_get(jopts, "roughBias")->num;
        st = s6k_plan_living_preview(&d, alloc, &plan);
    }

    int ok = 1;
    if (st != S6K_OK || !plan) {
        fprintf(stderr, "[FAIL] %s: planner returned %s\n", id, s6k_status_name(st));
        ok = 0;
        goto cleanup;
    }

    if ((size_t)plan->op_count != jops->len) {
        fprintf(stderr, "[FAIL] %s: op_count mismatch! expected=%zu got=%u\n", id, jops->len, plan->op_count);
        ok = 0;
        goto cleanup;
    }

    for (uint32_t i = 0u; i < plan->op_count; ++i) {
        const jval* jo = jops->items[i];
        const char* jkind = jobj_get(jo, "op")->str;
        const s6k_plan_op_t* op = &plan->ops[i];

        if (strcmp(jkind, "DISPATCH") == 0) {
            if (op->kind != S6K_OP_DISPATCH) {
                fprintf(stderr, "[FAIL] %s op#%u: expected DISPATCH got kind=%d\n", id, i, (int)op->kind);
                ok = 0; break;
            }
            const s6k_op_dispatch_t* d = &op->u.dispatch;
            const char* exp_k = jobj_get(jo, "kernel")->str;
            const char* got_k = S6K_KERNEL_ABI[d->kernel_id].name;
            if (strcmp(exp_k, got_k) != 0) {
                fprintf(stderr, "[FAIL] %s op#%u: kernel exp=%s got=%s\n", id, i, exp_k, got_k);
                ok = 0; break;
            }
            const jval* jwg = jobj_get(jo, "workgroups");
            if ((uint32_t)jwg->items[0]->num != d->wg_x ||
                (uint32_t)jwg->items[1]->num != d->wg_y ||
                (uint32_t)jwg->items[2]->num != d->wg_z) {
                fprintf(stderr, "[FAIL] %s op#%u (%s): wg exp=[%u,%u,%u] got=[%u,%u,%u]\n",
                    id, i, got_k,
                    (uint32_t)jwg->items[0]->num, (uint32_t)jwg->items[1]->num, (uint32_t)jwg->items[2]->num,
                    d->wg_x, d->wg_y, d->wg_z);
                ok = 0; break;
            }
            /* Strictly match samplerMode on all kernels that declare a sampler in s6k_shader_abi.h */
            if (S6K_KERNEL_ABI[d->kernel_id].has_sampler) {
                const char* exp_s = jobj_get(jo, "samplerMode")->str;
                const char* got_s = sampler_mode_str(d->sampler_mode);
                if (strcmp(exp_s, got_s) != 0) {
                    fprintf(stderr, "[FAIL] %s op#%u (%s): sampler exp=%s got=%s\n", id, i, got_k, exp_s, got_s);
                    ok = 0; break;
                }
            } else if (d->sampler_mode != S6K_SAMPLER_NONE) {
                fprintf(stderr, "[FAIL] %s op#%u (%s): samplerless kernel must emit S6K_SAMPLER_NONE\n", id, i, got_k);
                ok = 0; break;
            }
            if (!compare_dispatch_logical_uniform(d, jobj_get(jo, "logicalUniform"), id, i)) {
                ok = 0; break;
            }
        } else if (strcmp(jkind, "CLEAR_BUFFER") == 0) {
            if (op->kind != S6K_OP_CLEAR_BUFFER) {
                fprintf(stderr, "[FAIL] %s op#%u: expected CLEAR_BUFFER got kind=%d\n", id, i, (int)op->kind);
                ok = 0; break;
            }
            uint64_t exp_off = (uint64_t)jobj_get(jo, "offset")->num;
            uint64_t exp_sz  = (uint64_t)jobj_get(jo, "size")->num;
            const char* exp_role = jobj_get(jo, "role")->str;
            const char* got_role = s6k_plan_res_role_name(plan->resources[op->u.clear_buf.res_id].role);
            if (op->u.clear_buf.offset != exp_off || op->u.clear_buf.size != exp_sz || strcmp(exp_role, got_role) != 0) {
                fprintf(stderr, "[FAIL] %s op#%u: CLEAR_BUFFER exp=(%s,%llu,%llu) got=(%s,%llu,%llu)\n",
                    id, i, exp_role, (unsigned long long)exp_off, (unsigned long long)exp_sz,
                    got_role, (unsigned long long)op->u.clear_buf.offset, (unsigned long long)op->u.clear_buf.size);
                ok = 0; break;
            }
        } else if (strcmp(jkind, "COPY_BUF_TO_TEX") == 0) {
            if (op->kind != S6K_OP_COPY_BUF_TO_TEX) {
                fprintf(stderr, "[FAIL] %s op#%u: expected COPY_BUF_TO_TEX got kind=%d\n", id, i, (int)op->kind);
                ok = 0; break;
            }
            const s6k_op_copy_buf_to_tex_t* c = &op->u.copy_b2t;
            uint32_t exp_mip   = (uint32_t)jobj_get(jo, "dstMip")->num;
            uint32_t exp_layer = (uint32_t)jobj_get(jo, "dstLayer")->num;
            uint32_t exp_x     = (uint32_t)jobj_get(jo, "dstX")->num;
            uint32_t exp_y     = (uint32_t)jobj_get(jo, "dstY")->num;
            uint32_t exp_w     = (uint32_t)jobj_get(jo, "logicalW")->num;
            uint32_t exp_h     = (uint32_t)jobj_get(jo, "logicalH")->num;
            const char* exp_fmt = jobj_get(jo, "dstFormat")->str;
            const char* got_fmt = s6k_tex_format_name(c->format);
            if (c->dst_mip != exp_mip || c->dst_layer != exp_layer ||
                c->dst_x != exp_x || c->dst_y != exp_y ||
                c->logical_w != exp_w || c->logical_h != exp_h ||
                strcmp(exp_fmt, got_fmt) != 0) {
                fprintf(stderr, "[FAIL] %s op#%u: COPY_BUF_TO_TEX exp=(m%u l%u %u,%u %ux%u %s) got=(m%u l%u %u,%u %ux%u %s)\n",
                    id, i, exp_mip, exp_layer, exp_x, exp_y, exp_w, exp_h, exp_fmt,
                    c->dst_mip, c->dst_layer, c->dst_x, c->dst_y, c->logical_w, c->logical_h, got_fmt);
                ok = 0; break;
            }
        } else if (strcmp(jkind, "COPY_TEX_TO_TEX") == 0) {
            if (op->kind != S6K_OP_COPY_TEX_TO_TEX) {
                fprintf(stderr, "[FAIL] %s op#%u: expected COPY_TEX_TO_TEX got kind=%d\n", id, i, (int)op->kind);
                ok = 0; break;
            }
            const s6k_op_copy_tex_to_tex_t* c = &op->u.copy_t2t;
            uint32_t esm = (uint32_t)jobj_get(jo, "srcMip")->num;
            uint32_t esl = (uint32_t)jobj_get(jo, "srcLayer")->num;
            uint32_t esx = (uint32_t)jobj_get(jo, "srcX")->num;
            uint32_t esy = (uint32_t)jobj_get(jo, "srcY")->num;
            uint32_t edm = (uint32_t)jobj_get(jo, "dstMip")->num;
            uint32_t edl = (uint32_t)jobj_get(jo, "dstLayer")->num;
            uint32_t edx = (uint32_t)jobj_get(jo, "dstX")->num;
            uint32_t edy = (uint32_t)jobj_get(jo, "dstY")->num;
            uint32_t elw = (uint32_t)jobj_get(jo, "logicalW")->num;
            uint32_t elh = (uint32_t)jobj_get(jo, "logicalH")->num;
            if (c->src_mip != esm || c->src_layer != esl || c->src_x != esx || c->src_y != esy ||
                c->dst_mip != edm || c->dst_layer != edl || c->dst_x != edx || c->dst_y != edy ||
                c->logical_w != elw || c->logical_h != elh) {
                fprintf(stderr, "[FAIL] %s op#%u: COPY_TEX_TO_TEX mismatch\n", id, i);
                ok = 0; break;
            }
        } else {
            fprintf(stderr, "[FAIL] %s op#%u: unknown JSON op '%s'\n", id, i, jkind);
            ok = 0; break;
        }
    }

    if (ok) {
        s6k_backend_caps vk_caps, dx_caps;
        s6k_backend_caps_init_vk(&vk_caps);
        s6k_backend_caps_init_dx12(&dx_caps);
        ok = verify_physical_plan_invariants(plan, &vk_caps, alloc, id)
          && verify_physical_plan_invariants(plan, &dx_caps, alloc, id);
    }

    if (ok) {
        *out_total_ops += plan->op_count;
        printf("  [PASS] %-42s | ops=%3u | Stage A 1:1 + VK/DX12 Stage B OK\n", id, plan->op_count);
    }

cleanup:
    s6k_plan_free(plan);
    s6k_preset_free(preset);
    jval_free(root);
    return ok;
}

/* =========================================================================
 * Test Suite 2: Physical Lowering Edge Cases (1x1, 2x2, odd RG8, 4096^2 16-tile,
 * 2 nonzero array layers, alias rejection, DX12 staging transitions & slots)
 * ========================================================================= */
static int assert_copy_layout(
    s6k_tex_format_t fmt, uint32_t w, uint32_t h, uint32_t align,
    uint32_t exp_pitch, uint32_t exp_vk_row_len, uint32_t exp_dx_w, uint32_t exp_dx_h, uint32_t exp_stride,
    const char* name
) {
    s6k_copy_layout_t lay;
    s6k_status st = s6k_compute_copy_layout(fmt, w, h, align, &lay);
    if (st != S6K_OK) {
        fprintf(stderr, "[FAIL] copy_layout %s: returned %s\n", name, s6k_status_name(st));
        return 0;
    }
    if (lay.row_pitch_bytes != exp_pitch || lay.vk_buffer_row_length != exp_vk_row_len ||
        lay.dx12_footprint_w != exp_dx_w || lay.dx12_footprint_h != exp_dx_h ||
        lay.stride_units != exp_stride) {
        fprintf(stderr, "[FAIL] copy_layout %s: exp(pitch=%u vkRL=%u dx=%ux%u str=%u) got(pitch=%u vkRL=%u dx=%ux%u str=%u)\n",
            name, exp_pitch, exp_vk_row_len, exp_dx_w, exp_dx_h, exp_stride,
            lay.row_pitch_bytes, lay.vk_buffer_row_length, lay.dx12_footprint_w, lay.dx12_footprint_h, lay.stride_units);
        return 0;
    }
    return 1;
}

static int run_physical_lowering_unit_tests(const char* repo_root, const s6k_allocator* alloc) {
    printf("\n--- Running Stage B Physical Lowering & Preflight Edge-Case Tests ---\n");
    int ok = 1;

    /* 1. Copy layout matrix: 1x1, 2x2, odd-width RG8, multi-row across RGBA8/RG8/RG16/RGBA16F/BC5/BC7/ASTC */
    ok &= assert_copy_layout(S6K_TEX_FMT_RGBA8_UNORM, 1u, 1u, 1u,    4u,   0u, 1u, 1u,  1u, "1x1 RGBA8 VK");
    ok &= assert_copy_layout(S6K_TEX_FMT_RGBA8_UNORM, 1u, 1u, 256u, 256u, 64u, 1u, 1u, 64u, "1x1 RGBA8 DX12");
    ok &= assert_copy_layout(S6K_TEX_FMT_RGBA8_UNORM, 2u, 2u, 1u,    8u,   0u, 2u, 2u,  2u, "2x2 RGBA8 VK");
    ok &= assert_copy_layout(S6K_TEX_FMT_RGBA8_UNORM, 2u, 2u, 256u, 256u, 64u, 2u, 2u, 64u, "2x2 RGBA8 DX12");

    /* Odd-width RG8 catches shader 2-px/u32 padding even on tight Vulkan! */
    ok &= assert_copy_layout(S6K_TEX_FMT_RG8_UNORM, 1u, 1u, 1u,      4u,   2u, 1u, 1u,  1u, "1x1 RG8 VK (odd padded!)");
    ok &= assert_copy_layout(S6K_TEX_FMT_RG8_UNORM, 1u, 1u, 256u,  256u, 128u, 1u, 1u, 64u, "1x1 RG8 DX12");
    ok &= assert_copy_layout(S6K_TEX_FMT_RG8_UNORM, 2u, 2u, 1u,      4u,   0u, 2u, 2u,  1u, "2x2 RG8 VK");
    ok &= assert_copy_layout(S6K_TEX_FMT_RG8_UNORM, 2u, 2u, 256u,  256u, 128u, 2u, 2u, 64u, "2x2 RG8 DX12");
    ok &= assert_copy_layout(S6K_TEX_FMT_RG8_UNORM, 3u, 5u, 1u,      8u,   4u, 3u, 5u,  2u, "3x5 odd RG8 VK");
    ok &= assert_copy_layout(S6K_TEX_FMT_RG8_UNORM, 13u, 7u, 1u,    28u,  14u, 13u, 7u, 7u, "13x7 odd RG8 VK");
    ok &= assert_copy_layout(S6K_TEX_FMT_RG8_UNORM, 13u, 7u, 256u, 256u, 128u, 13u, 7u, 64u, "13x7 odd RG8 DX12");

    ok &= assert_copy_layout(S6K_TEX_FMT_RG16_UNORM, 1u, 1u, 1u,     4u,   0u, 1u, 1u,  1u, "1x1 RG16 VK");
    ok &= assert_copy_layout(S6K_TEX_FMT_RG16_UNORM, 2u, 2u, 1u,     8u,   0u, 2u, 2u,  2u, "2x2 RG16 VK");
    ok &= assert_copy_layout(S6K_TEX_FMT_RG16_UNORM, 2u, 2u, 256u, 256u,  64u, 2u, 2u, 64u, "2x2 RG16 DX12");
    ok &= assert_copy_layout(S6K_TEX_FMT_RGBA16_FLOAT, 2u, 2u, 1u,  16u,   0u, 2u, 2u,  4u, "2x2 RGBA16F VK");
    ok &= assert_copy_layout(S6K_TEX_FMT_RGBA16_FLOAT, 2u, 2u, 256u,256u, 32u, 2u, 2u, 64u, "2x2 RGBA16F DX12");

    ok &= assert_copy_layout(S6K_TEX_FMT_BC5_RG_UNORM, 1u, 1u, 1u,  16u,   0u, 4u, 4u,  1u, "1x1 BC5 VK");
    ok &= assert_copy_layout(S6K_TEX_FMT_BC5_RG_UNORM, 2u, 2u, 256u,256u, 64u, 4u, 4u, 16u, "2x2 BC5 DX12");
    ok &= assert_copy_layout(S6K_TEX_FMT_BC7_RGBA_UNORM, 1u, 1u, 1u,16u,   0u, 4u, 4u,  1u, "1x1 BC7 VK");
    ok &= assert_copy_layout(S6K_TEX_FMT_BC7_RGBA_UNORM, 2u, 2u, 256u,256u,64u, 4u, 4u, 16u, "2x2 BC7 DX12");
    ok &= assert_copy_layout(S6K_TEX_FMT_BC7_RGBA_UNORM, 19u, 11u, 1u,80u, 0u, 20u, 12u, 5u, "19x11 BC7 VK");
    ok &= assert_copy_layout(S6K_TEX_FMT_BC7_RGBA_UNORM, 19u, 11u, 256u,256u,64u, 20u, 12u, 16u, "19x11 BC7 DX12");
    ok &= assert_copy_layout(S6K_TEX_FMT_ASTC_4X4_UNORM, 2u, 2u, 1u,16u,   0u, 4u, 4u,  1u, "2x2 ASTC VK");
    if (!ok) return 0;
    printf("  [PASS] Copy layout matrix (22 edge cases: 1x1/2x2/odd-RG8/multi-row/BC5/BC7/ASTC)\n");

    /* Load skin_fine_young.s6k & danger_sign.s6k for structural lowering tests */
    char path_skin[1024], path_bp[1024];
    snprintf(path_skin, sizeof(path_skin), "%s/presets/skin/skin_fine_young.s6k", repo_root);
    snprintf(path_bp, sizeof(path_bp), "%s/presets/blueprint/danger_sign.s6k", repo_root);
    size_t sz_s = 0u, sz_b = 0u;
    uint8_t* raw_s = read_file_all(path_skin, &sz_s);
    uint8_t* raw_b = read_file_all(path_bp, &sz_b);
    s6k_preset* pr_skin = NULL;
    s6k_preset* pr_bp = NULL;
    if (!raw_s || !raw_b || s6k_decode(raw_s, sz_s, alloc, &pr_skin) != S6K_OK ||
        s6k_decode(raw_b, sz_b, alloc, &pr_bp) != S6K_OK) {
        fprintf(stderr, "[FAIL] Failed to decode test presets for Stage B unit tests\n");
        free(raw_s); free(raw_b);
        return 0;
    }
    free(raw_s); free(raw_b);

    /* 2. Alias-overlap rejection preflight across all builders */
    {
        s6k_bake_material_desc md;
        memset(&md, 0, sizeof(md));
        md.struct_size = (uint32_t)sizeof(md);
        md.size = 512u;
        md.compression = S6K_COMPRESS_BC;
        md.supports_bc = 1u;
        md.target0.resource_key = 0xDEAD0001u; md.target0.layer = 2u; md.target0.array_layers = 4u;
        md.target1.resource_key = 0xDEAD0001u; md.target1.layer = 2u; md.target1.array_layers = 4u;
        s6k_plan* bad = NULL;
        if (s6k_plan_bake_material(pr_skin, &md, alloc, &bad) != S6K_ERR_INVALID_ARG || bad != NULL) {
            fprintf(stderr, "[FAIL] bakeMaterial alias (same key + same layer) was NOT rejected!\n");
            ok = 0;
        }
        /* Different layers on same texture array MUST succeed */
        md.target1.layer = 3u;
        s6k_plan* good_layers = NULL;
        if (s6k_plan_bake_material(pr_skin, &md, alloc, &good_layers) != S6K_OK || !good_layers) {
            fprintf(stderr, "[FAIL] bakeMaterial distinct layers (2 vs 3) on same texture array failed!\n");
            ok = 0;
        } else {
            /* Verify Stage B DX12 barriers ONLY touch layers 2 (out0) and 3 (out1), NEVER layers 0 or 1! */
            s6k_backend_caps dx_caps;
            s6k_backend_caps_init_dx12(&dx_caps);
            s6k_physical_plan* phys = NULL;
            if (s6k_lower_physical_plan(good_layers, &dx_caps, alloc, &phys) != S6K_OK) {
                ok = 0;
            } else {
                uint32_t out0_hits = 0u, out1_hits = 0u;
                for (uint32_t i = 0u; i < phys->op_count; ++i) {
                    const s6k_plan_op_t* op = &phys->ops[i];
                    if (op->kind == S6K_OP_BARRIER_TEX) {
                        const s6k_plan_resource_t* r = &phys->resources[op->u.barrier_tex.res_id];
                        if (r->role == S6K_ROLE_OUTPUT_TEX0) {
                            if (op->u.barrier_tex.layer != 2u) { fprintf(stderr, "[FAIL] out0 touched wrong layer %u\n", op->u.barrier_tex.layer); ok = 0; }
                            uint32_t exp_sub = s6k_dx12_calc_subresource(op->u.barrier_tex.mip, 2u, r->mip_levels, r->layers);
                            if (op->u.barrier_tex.dx12_subresource != exp_sub) { fprintf(stderr, "[FAIL] out0 subresource mismatch\n"); ok = 0; }
                            out0_hits++;
                        } else if (r->role == S6K_ROLE_OUTPUT_TEX1) {
                            if (op->u.barrier_tex.layer != 3u) { fprintf(stderr, "[FAIL] out1 touched wrong layer %u\n", op->u.barrier_tex.layer); ok = 0; }
                            uint32_t exp_sub = s6k_dx12_calc_subresource(op->u.barrier_tex.mip, 3u, r->mip_levels, r->layers);
                            if (op->u.barrier_tex.dx12_subresource != exp_sub) { fprintf(stderr, "[FAIL] out1 subresource mismatch\n"); ok = 0; }
                            out1_hits++;
                        }
                    }
                }
                if (out0_hits == 0u || out1_hits == 0u) {
                    fprintf(stderr, "[FAIL] Expected nonzero barriers on layers 2 and 3\n");
                    ok = 0;
                }
                s6k_physical_plan_free(phys);
            }
            s6k_plan_free(good_layers);
        }
    }
    if (ok) printf("  [PASS] Alias-overlap rejection + 2 nonzero array layers (layers 2 & 3 isolated, D3D12CalcSubresource exact)\n");

    /* 3. 16-tile 4096^2 Mode-Q: unique 512B-aligned slices + DX12 staging UAV <-> COPY_SRC transitions */
    {
        s6k_bake_material_desc md;
        memset(&md, 0, sizeof(md));
        md.struct_size   = (uint32_t)sizeof(md);
        md.size          = 4096u;
        md.compression   = S6K_COMPRESS_BC;
        md.generate_mips = 1u;
        md.supports_bc   = 1u;
        s6k_plan* p4k = NULL;
        s6k_physical_plan* phys_dx = NULL;
        s6k_backend_caps dx_caps;
        s6k_backend_caps_init_dx12(&dx_caps);
        if (s6k_plan_bake_material(pr_bp, &md, alloc, &p4k) != S6K_OK ||
            s6k_lower_physical_plan(p4k, &dx_caps, alloc, &phys_dx) != S6K_OK) {
            fprintf(stderr, "[FAIL] 4096^2 Mode-Q lowering failed\n");
            ok = 0;
        } else {
            uint32_t stage0_uav_to_src = 0u, stage0_src_to_uav = 0u;
            uint32_t m0_tile_count = 0u;
            uint8_t tile_seen[16];
            memset(tile_seen, 0, sizeof(tile_seen));
            for (uint32_t i = 0u; i < phys_dx->op_count; ++i) {
                const s6k_plan_op_t* op = &phys_dx->ops[i];
                if (op->kind == S6K_OP_BARRIER_BUF && phys_dx->resources[op->u.barrier_buf.res_id].role == S6K_ROLE_STAGE0) {
                    if (op->u.barrier_buf.before == S6K_ACCESS_UAV_COMPUTE && op->u.barrier_buf.after == S6K_ACCESS_COPY_SRC) stage0_uav_to_src++;
                    if (op->u.barrier_buf.before == S6K_ACCESS_COPY_SRC && op->u.barrier_buf.after == S6K_ACCESS_UAV_COMPUTE) stage0_src_to_uav++;
                } else if (op->kind == S6K_OP_COPY_BUF_TO_TEX &&
                           phys_dx->resources[op->u.copy_b2t.dst_res_id].role == S6K_ROLE_OUTPUT_TEX0 &&
                           op->u.copy_b2t.dst_mip == 0u) {
                    uint32_t qx = op->u.copy_b2t.dst_x / 1024u;
                    uint32_t qy = op->u.copy_b2t.dst_y / 1024u;
                    if (qx < 4u && qy < 4u && !tile_seen[qy * 4u + qx]) {
                        tile_seen[qy * 4u + qx] = 1u;
                        m0_tile_count++;
                    }
                }
            }
            /* 43 encodes -> 43 slices on stage0 + 43 on stage1 = 86 slices; 43 UAV->COPY_SRC and 42 COPY_SRC->UAV */
            if (m0_tile_count != 16u || phys_dx->stage_slice_count != 86u ||
                stage0_uav_to_src != 43u || stage0_src_to_uav != 42u) {
                fprintf(stderr, "[FAIL] 4096^2 Mode-Q: tiles=%u slices=%u uav->src=%u src->uav=%u\n",
                    m0_tile_count, phys_dx->stage_slice_count, stage0_uav_to_src, stage0_src_to_uav);
                ok = 0;
            } else {
                printf("  [PASS] 4096^2 16-tile Mode-Q: 16 unique tiles, 86 unique 512B slices, DX12 staging UAV<->COPY_SRC=%u/%u, DX12 slots=%u, VK sets=%u\n",
                    stage0_uav_to_src, stage0_src_to_uav, phys_dx->required_dx12_descriptor_slots, phys_dx->required_vk_descriptor_sets);
            }
        }
        s6k_physical_plan_free(phys_dx);
        s6k_plan_free(p4k);
    }

    /* 4. Extra builders: pack_aux, encode_rgba8 (single & pair), encode_astc (+ feature gate), antirepeat blend */
    {
        s6k_backend_caps vk_caps, dx_caps;
        s6k_backend_caps_init_vk(&vk_caps);
        s6k_backend_caps_init_dx12(&dx_caps);

        /* pack_aux */
        s6k_pack_aux_desc pa;
        memset(&pa, 0, sizeof(pa));
        pa.struct_size = (uint32_t)sizeof(pa);
        pa.size = 512u;
        pa.channel_mode = 1u;
        pa.aux_flags = 1u;
        s6k_plan* p = NULL;
        if (s6k_plan_pack_aux(pr_skin, &pa, alloc, &p) != S6K_OK ||
            !verify_physical_plan_invariants(p, &vk_caps, alloc, "pack_aux") ||
            !verify_physical_plan_invariants(p, &dx_caps, alloc, "pack_aux")) ok = 0;
        s6k_plan_free(p); p = NULL;

        /* encode_rgba8 pair */
        s6k_encode_rgba8_desc er;
        memset(&er, 0, sizeof(er));
        er.struct_size = (uint32_t)sizeof(er);
        er.width = 256u; er.height = 256u; er.is_pair = 1u; er.generate_mips = 1u;
        er.dst_format0 = S6K_TEX_FMT_BC7_RGBA_UNORM; er.dst_format1 = S6K_TEX_FMT_BC5_RG_UNORM;
        er.bc5_tex1 = 1u;
        if (s6k_plan_encode_rgba8(&er, alloc, &p) != S6K_OK ||
            !verify_physical_plan_invariants(p, &vk_caps, alloc, "encode_rgba8_pair") ||
            !verify_physical_plan_invariants(p, &dx_caps, alloc, "encode_rgba8_pair")) ok = 0;
        s6k_plan_free(p); p = NULL;

        /* encode_astc + feature gate rejection when supports_astc == 0 */
        s6k_encode_astc_desc ea;
        memset(&ea, 0, sizeof(ea));
        ea.struct_size = (uint32_t)sizeof(ea);
        ea.width = 128u; ea.height = 128u; ea.generate_mips = 1u;
        if (s6k_plan_encode_astc(&ea, alloc, &p) != S6K_OK) {
            ok = 0;
        } else {
            s6k_physical_plan* blocked = NULL;
            if (s6k_lower_physical_plan(p, &dx_caps, alloc, &blocked) != S6K_ERR_FEATURE_NOT_ENABLED || blocked != NULL) {
                fprintf(stderr, "[FAIL] ASTC lowering without supports_astc must fail with S6K_ERR_FEATURE_NOT_ENABLED\n");
                ok = 0;
            }
            vk_caps.supports_astc = 1u;
            if (!verify_physical_plan_invariants(p, &vk_caps, alloc, "encode_astc")) ok = 0;
            vk_caps.supports_astc = 0u;
        }
        s6k_plan_free(p); p = NULL;

        /* antirepeat blend */
        s6k_antirepeat_desc ar;
        memset(&ar, 0, sizeof(ar));
        ar.struct_size = (uint32_t)sizeof(ar);
        ar.out_w = 512u; ar.out_h = 512u; ar.src_w = 256u; ar.src_h = 256u;
        ar.rotate_mode = S6K_AR_ROT_90;
        if (s6k_plan_antirepeat(&ar, alloc, &p) != S6K_OK ||
            !verify_physical_plan_invariants(p, &vk_caps, alloc, "antirepeat_blend") ||
            !verify_physical_plan_invariants(p, &dx_caps, alloc, "antirepeat_blend")) ok = 0;
        s6k_plan_free(p); p = NULL;
    }
    if (ok) printf("  [PASS] Additional API builders (pack_aux, encode_rgba8 pair, encode_astc + feature gate, antirepeat blend)\n");

    s6k_preset_free(pr_skin);
    s6k_preset_free(pr_bp);
    return ok;
}

static int run_standalone_ci_preset_matrix(const char* repo_root, const s6k_allocator* alloc) {
    printf("\n--- Running CI Standalone Multi-Tier Stage A + VK/DX12 Stage B Matrix ---\n");
    int ok = 1;
    s6k_backend_caps vk_caps, dx_caps;
    s6k_backend_caps_init_vk(&vk_caps);
    s6k_backend_caps_init_dx12(&dx_caps);

    /* 1. Classic NCAP (sand_dry), Ultra NCAP (pebbles), Blueprint (red_brick, danger_sign), v5 Cutout/Emissive/Aniso */
    const char* ncap_presets[2] = { "presets/classic/sand_dry.s6k", "presets/ultra/pebbles.s6k" };
    for (uint32_t i = 0u; i < 2u; ++i) {
        char ppath[1024];
        snprintf(ppath, sizeof(ppath), "%s/%s", repo_root, ncap_presets[i]);
        size_t psz = 0u;
        uint8_t* raw = read_file_all(ppath, &psz);
        s6k_preset* pr = NULL;
        if (!raw || s6k_decode(raw, psz, alloc, &pr) != S6K_OK) {
            fprintf(stderr, "[FAIL] CI standalone decode failed: %s\n", ppath);
            free(raw);
            return 0;
        }
        free(raw);
        s6k_bake_material_desc md;
        memset(&md, 0, sizeof(md));
        md.struct_size = (uint32_t)sizeof(md);
        md.size = 2048u; md.compression = S6K_COMPRESS_BC; md.generate_mips = 1u; md.supports_bc = 1u;
        s6k_plan* pl = NULL;
        if (s6k_plan_bake_material(pr, &md, alloc, &pl) != S6K_OK) {
            ok = 0;
        } else {
            /* NCAP MUST stay WRAP even on 2048^2 Mode-Q tiles */
            for (uint32_t oi = 0u; oi < pl->op_count; ++oi) {
                if (pl->ops[oi].kind == S6K_OP_DISPATCH &&
                    (pl->ops[oi].u.dispatch.kernel_id == S6K_KERNEL_NCA_UPSAMPLE ||
                     pl->ops[oi].u.dispatch.kernel_id == S6K_KERNEL_NCA_STEP)) {
                    if (pl->ops[oi].u.dispatch.sampler_mode != S6K_SAMPLER_WRAP) {
                        fprintf(stderr, "[FAIL] NCAP %s used non-WRAP sampler!\n", ncap_presets[i]);
                        ok = 0;
                    }
                }
            }
            ok &= verify_physical_plan_invariants(pl, &vk_caps, alloc, ncap_presets[i]);
            ok &= verify_physical_plan_invariants(pl, &dx_caps, alloc, ncap_presets[i]);
            s6k_plan_free(pl);
        }
        s6k_preset_free(pr);
    }

    /* 2. Blueprint red_brick 2048^2 Mode-Q: NTC=WRAP, FineNCA=CLAMP */
    {
        char ppath[1024];
        snprintf(ppath, sizeof(ppath), "%s/presets/blueprint/red_brick.s6k", repo_root);
        size_t psz = 0u;
        uint8_t* raw = read_file_all(ppath, &psz);
        s6k_preset* pr = NULL;
        if (!raw || s6k_decode(raw, psz, alloc, &pr) != S6K_OK) { free(raw); return 0; }
        free(raw);
        s6k_bake_material_desc md;
        memset(&md, 0, sizeof(md));
        md.struct_size = (uint32_t)sizeof(md);
        md.size = 2048u; md.compression = S6K_COMPRESS_BC; md.generate_mips = 1u; md.supports_bc = 1u;
        s6k_plan* pl = NULL;
        if (s6k_plan_bake_material(pr, &md, alloc, &pl) != S6K_OK) {
            ok = 0;
        } else {
            uint32_t ntc_wrap = 0u, fine_clamp = 0u;
            for (uint32_t oi = 0u; oi < pl->op_count; ++oi) {
                if (pl->ops[oi].kind != S6K_OP_DISPATCH) continue;
                s6k_kernel_id_t k = pl->ops[oi].u.dispatch.kernel_id;
                s6k_sampler_mode_t sm = pl->ops[oi].u.dispatch.sampler_mode;
                if (k == S6K_KERNEL_NTC_DECODE) { if (sm == S6K_SAMPLER_WRAP) ntc_wrap++; else ok = 0; }
                if (k == S6K_KERNEL_NTC_INIT_FINE || k == S6K_KERNEL_NCA_STEP) { if (sm == S6K_SAMPLER_CLAMP) fine_clamp++; else ok = 0; }
            }
            if (ntc_wrap == 0u || fine_clamp == 0u) ok = 0;
            ok &= verify_physical_plan_invariants(pl, &vk_caps, alloc, "ci_bp_red_brick_2048");
            ok &= verify_physical_plan_invariants(pl, &dx_caps, alloc, "ci_bp_red_brick_2048");
            s6k_plan_free(pl);
        }
        s6k_preset_free(pr);
    }

    /* 3. v5 glTF Cutout (chainlink_fence 2048^2 -> M08 1x1032B + 11x1024B, 0 AUX_SCALED), Emissive (molten_lava), Aniso (brushed_steel) */
    {
        const char* gltf_presets[3] = {
            "presets/classic/chainlink_fence.s6k",
            "presets/classic/molten_lava.s6k",
            "presets/classic/brushed_steel.s6k"
        };
        const uint32_t gltf_sizes[3] = { 2048u, 512u, 512u };
        for (uint32_t i = 0u; i < 3u; ++i) {
            char ppath[1024];
            snprintf(ppath, sizeof(ppath), "%s/%s", repo_root, gltf_presets[i]);
            size_t psz = 0u;
            uint8_t* raw = read_file_all(ppath, &psz);
            s6k_preset* pr = NULL;
            if (!raw || s6k_decode(raw, psz, alloc, &pr) != S6K_OK) { free(raw); return 0; }
            free(raw);
            s6k_bake_gltf_desc gd;
            memset(&gd, 0, sizeof(gd));
            gd.struct_size = (uint32_t)sizeof(gd);
            gd.size = gltf_sizes[i]; gd.compression = S6K_COMPRESS_BC; gd.generate_mips = 1u; gd.supports_bc = 1u;
            gd.emit_height = 1u; gd.emit_thickness = 1u; gd.emit_emissive = 1u; gd.emit_aniso = 1u;
            s6k_plan* pl = NULL;
            if (s6k_plan_bake_gltf_pbr(pr, &gd, alloc, &pl) != S6K_OK) {
                ok = 0;
            } else {
                if (i == 0u) {
                    uint32_t c263200 = 0u, c1024 = 0u, c262144 = 0u, aux_sc_cnt = 0u;
                    for (uint32_t ri = 0u; ri < pl->resource_count; ++ri) {
                        if (pl->resources[ri].role == S6K_ROLE_AUX_SCALED) aux_sc_cnt++;
                    }
                    for (uint32_t oi = 0u; oi < pl->op_count; ++oi) {
                        if (pl->ops[oi].kind == S6K_OP_CLEAR_BUFFER) {
                            if (pl->ops[oi].u.clear_buf.offset == 0u && pl->ops[oi].u.clear_buf.size == 263200u) c263200++;
                            if (pl->ops[oi].u.clear_buf.offset == 0u && pl->ops[oi].u.clear_buf.size == 1024u) c1024++;
                            if (pl->ops[oi].u.clear_buf.offset == 1056u && pl->ops[oi].u.clear_buf.size == 262144u) c262144++;
                        }
                    }
                    if (c263200 != 1u || c1024 != 11u || c262144 != 11u || aux_sc_cnt != 0u) {
                        fprintf(stderr, "[FAIL] CI cutout 2048 S1 clears exp=1/11/11 aux_sc=0 got=%u/%u/%u aux_sc=%u\n",
                            c263200, c1024, c262144, aux_sc_cnt);
                        ok = 0;
                    }
                }
                ok &= verify_physical_plan_invariants(pl, &vk_caps, alloc, gltf_presets[i]);
                ok &= verify_physical_plan_invariants(pl, &dx_caps, alloc, gltf_presets[i]);
                s6k_plan_free(pl);
            }
            s6k_preset_free(pr);
        }
    }

    /* 4. Synthetic cutout_mip_chain + wrapped multi-seg surface_edit + living_preview */
    {
        s6k_cutout_mip_chain_desc cd;
        memset(&cd, 0, sizeof(cd));
        cd.struct_size = (uint32_t)sizeof(cd);
        cd.size = 2048u; cd.core_w = 1024u; cd.alpha_slot = 1u; cd.alpha_cutoff = 0.5f; cd.fallback_c0 = 0.48f;
        s6k_plan* pl = NULL;
        if (s6k_plan_cutout_mip_chain(&cd, alloc, &pl) != S6K_OK ||
            !verify_physical_plan_invariants(pl, &vk_caps, alloc, "ci_cutout_4tile") ||
            !verify_physical_plan_invariants(pl, &dx_caps, alloc, "ci_cutout_4tile")) ok = 0;
        s6k_plan_free(pl); pl = NULL;

        s6k_surface_edit_desc ed;
        memset(&ed, 0, sizeof(ed));
        s6k_spot_segment seg = { 460.0f, 200.0f, 760.0f, 340.0f };
        ed.struct_size = (uint32_t)sizeof(ed);
        ed.tex_w = 512u; ed.tex_h = 512u;
        ed.format0 = S6K_TEX_FMT_BC7_RGBA_UNORM; ed.format1 = S6K_TEX_FMT_BC7_RGBA_UNORM;
        ed.segment_count = 1u; ed.segments = &seg; ed.is_capsule = 1u; ed.wrap = 1u; ed.update_mips = 1u;
        ed.radius = 12.0f; ed.height_delta = -0.35f; ed.wetness = 0.8f; ed.patina = 0.45f; ed.rim_strength = 0.25f;
        ed.target0.resource_key = 0xB001u; ed.target0.layer = 2u; ed.target0.array_layers = 3u;
        ed.target1.resource_key = 0xB002u; ed.target1.layer = 2u; ed.target1.array_layers = 3u;
        if (s6k_plan_surface_edit(&ed, alloc, &pl) != S6K_OK ||
            !verify_physical_plan_invariants(pl, &vk_caps, alloc, "ci_spot_bc7_l2") ||
            !verify_physical_plan_invariants(pl, &dx_caps, alloc, "ci_spot_bc7_l2")) ok = 0;
        s6k_plan_free(pl); pl = NULL;

        s6k_living_preview_desc lv;
        memset(&lv, 0, sizeof(lv));
        lv.struct_size = (uint32_t)sizeof(lv);
        lv.width = 64u; lv.height = 64u; lv.patina = 1.0f;
        if (s6k_plan_living_preview(&lv, alloc, &pl) != S6K_OK ||
            !verify_physical_plan_invariants(pl, &vk_caps, alloc, "ci_living_64") ||
            !verify_physical_plan_invariants(pl, &dx_caps, alloc, "ci_living_64")) ok = 0;
        s6k_plan_free(pl); pl = NULL;
    }

    if (ok) printf("  [PASS] CI standalone multi-tier Stage A + VK/DX12 Stage B matrix (NCAP/BP/Cutout/Emissive/Aniso/Spot/Living)\n");
    return ok;
}

/* =========================================================================
 * Test Suite 3: v7.1 Hardening Regression Matrix
 * Covers G01, G02, G03, G05, N01, N02, N03, N04, M03, M05, M08, M09, M11, M13
 * ========================================================================= */
static int run_v71_hardening_regression_tests(const char* repo_root, const s6k_allocator* alloc) {
    printf("\n--- Running v7.1 Planner Hardening Regression Tests (G01-G05/N01-N04/M03-M13) ---\n");
    int ok = 1;
    s6k_backend_caps vk_caps, dx_caps;
    s6k_backend_caps_init_vk(&vk_caps);
    s6k_backend_caps_init_dx12(&dx_caps);

    char path_bp[1024], path_cutout[1024];
    snprintf(path_bp, sizeof(path_bp), "%s/presets/blueprint/danger_sign.s6k", repo_root);
    snprintf(path_cutout, sizeof(path_cutout), "%s/presets/classic/chainlink_fence.s6k", repo_root);
    size_t sz_bp = 0u, sz_cut = 0u;
    uint8_t* raw_bp = read_file_all(path_bp, &sz_bp);
    uint8_t* raw_cut = read_file_all(path_cutout, &sz_cut);
    s6k_preset* pr_bp = NULL;
    s6k_preset* pr_cut = NULL;
    if (!raw_bp || !raw_cut ||
        s6k_decode(raw_bp, sz_bp, alloc, &pr_bp) != S6K_OK ||
        s6k_decode(raw_cut, sz_cut, alloc, &pr_cut) != S6K_OK) {
        fprintf(stderr, "[FAIL] v7.1 regressions: failed to decode presets\n");
        free(raw_bp); free(raw_cut);
        return 0;
    }
    free(raw_bp); free(raw_cut);

    /* 1. G01 + G02 + N04: glTF array layer 1 isolation, bc5_normal, emit_occlusion (packMode==2, zero dummy SRV+UAV alias), normal_range & linear_albedo_mips */
    for (int comp_pass = 0; comp_pass < 2; ++comp_pass) {
        s6k_bake_gltf_desc gd;
        memset(&gd, 0, sizeof(gd));
        gd.struct_size        = (uint32_t)sizeof(gd);
        gd.size               = 512u;
        gd.compression        = comp_pass ? S6K_COMPRESS_BC : S6K_COMPRESS_UNCOMPRESSED;
        gd.generate_mips      = 1u;
        gd.linear_albedo_mips = 1u;
        gd.bc5_normal         = 1u;
        gd.supports_bc        = 1u;
        gd.emit_occlusion     = 1u;
        gd.emit_height        = 1u;
        gd.emit_thickness     = 1u;
        gd.emit_emissive      = 1u;
        gd.emit_aniso         = 1u;
        gd.normal_range       = 0.45f;
        for (uint32_t s = 0u; s < S6K_PLAN_GLTF_MAX_OUTS; ++s) {
            gd.targets[s].resource_key = 0x710000u + (uint64_t)s;
            gd.targets[s].layer        = 1u;
            gd.targets[s].array_layers = 4u;
        }
        s6k_plan* pl = NULL;
        if (s6k_plan_bake_gltf_pbr(pr_cut, &gd, alloc, &pl) != S6K_OK || !pl) {
            fprintf(stderr, "[FAIL] G01/G02/N04 glTF plan failed (comp=%d)\n", comp_pass);
            ok = 0;
        } else {
            int found_occ = 0, found_nrm = 0;
            uint32_t pack_mode2_cnt = 0u, mip_ext_checked = 0u, pack_nr_checked = 0u;
            for (uint32_t ri = 0u; ri < pl->resource_count; ++ri) {
                const s6k_plan_resource_t* r = &pl->resources[ri];
                if (r->is_external_out) {
                    if (r->kind != S6K_PLAN_RES_TEX2D_ARRAY || r->layers != 4u) {
                        fprintf(stderr, "[FAIL] G01 glTF output role=%d not TEX2D_ARRAY(4)\n", (int)r->role);
                        ok = 0;
                    }
                }
                if (r->role == S6K_ROLE_GLTF_OUT_OCCLUSION) {
                    found_occ = 1;
                    if (r->external_slot != (uint8_t)S6K_EXT_SLOT_OUT3) {
                        fprintf(stderr, "[FAIL] G02 occlusion external_slot != OUT3\n");
                        ok = 0;
                    }
                }
                if (r->role == S6K_ROLE_GLTF_OUT_NORMAL) {
                    found_nrm = 1;
                    s6k_tex_format_t exp_nfmt = comp_pass ? S6K_TEX_FMT_BC5_RG_UNORM : S6K_TEX_FMT_RGBA8_UNORM;
                    if (r->format != exp_nfmt) {
                        fprintf(stderr, "[FAIL] G02 normal format exp=%d got=%d\n", (int)exp_nfmt, (int)r->format);
                        ok = 0;
                    }
                }
            }
            if (!found_occ || !found_nrm || fabsf(pl->meta.normal_range - 0.45f) > 1e-5f) {
                fprintf(stderr, "[FAIL] G02/N04 meta check occ=%d nrm=%d nr=%.4f\n", found_occ, found_nrm, pl->meta.normal_range);
                ok = 0;
            }
            for (uint32_t oi = 0u; oi < pl->op_count; ++oi) {
                const s6k_plan_op_t* op = &pl->ops[oi];
                if (op->kind == S6K_OP_DISPATCH) {
                    const s6k_op_dispatch_t* d = &op->u.dispatch;
                    /* Verify ZERO simultaneous SRV+UAV aliasing of DUMMY_RGBA8 on any dispatch */
                    int dummy_srv = 0, dummy_uav = 0;
                    for (uint32_t bi = 0u; bi < d->binding_count; ++bi) {
                        const s6k_plan_resource_t* br = &pl->resources[d->bindings[bi].res_id];
                        if (br->role == S6K_ROLE_DUMMY_RGBA8) {
                            if (d->bindings[bi].is_uav) dummy_uav = 1;
                            else dummy_srv = 1;
                        }
                        if (br->is_external_out && d->bindings[bi].base_layer != 1u) {
                            fprintf(stderr, "[FAIL] G01 dispatch wrote wrong layer %u on external out\n", d->bindings[bi].base_layer);
                            ok = 0;
                        }
                    }
                    if (dummy_srv && dummy_uav) {
                        fprintf(stderr, "[FAIL] G02 DUMMY_RGBA8 aliased as SRV+UAV in kernel %s\n", S6K_KERNEL_ABI[d->kernel_id].name);
                        ok = 0;
                    }
                    if (d->kernel_id == S6K_KERNEL_PACK_GLTF_PBR) {
                        if (d->uniform_u32[5] == 2u) pack_mode2_cnt++;
                        if (fabsf(u32_as_f32(d->uniform_u32[10]) - 0.45f) > 1e-5f) {
                            fprintf(stderr, "[FAIL] N04 cs_pack_gltf_pbr u[10] normal_range mismatch\n");
                            ok = 0;
                        }
                        pack_nr_checked++;
                    } else if (d->kernel_id == S6K_KERNEL_MIP_JOINT_EXT) {
                        if (fabsf(u32_as_f32(d->uniform_u32[6]) - 0.45f) > 1e-5f ||
                            fabsf(u32_as_f32(d->uniform_u32[7]) - 1.0f) > 1e-5f) {
                            fprintf(stderr, "[FAIL] N04 cs_mip_joint_ext u[6..7] mismatch\n");
                            ok = 0;
                        }
                        mip_ext_checked++;
                    }
                } else if (op->kind == S6K_OP_COPY_BUF_TO_TEX) {
                    if (pl->resources[op->u.copy_b2t.dst_res_id].is_external_out && op->u.copy_b2t.dst_layer != 1u) {
                        fprintf(stderr, "[FAIL] G01 copy_b2t wrote wrong layer %u\n", op->u.copy_b2t.dst_layer);
                        ok = 0;
                    }
                } else if (op->kind == S6K_OP_COPY_TEX_TO_TEX) {
                    if (pl->resources[op->u.copy_t2t.dst_res_id].is_external_out && op->u.copy_t2t.dst_layer != 1u) {
                        fprintf(stderr, "[FAIL] G01 copy_t2t wrote wrong layer %u\n", op->u.copy_t2t.dst_layer);
                        ok = 0;
                    }
                }
            }
            if (pack_mode2_cnt == 0u || mip_ext_checked == 0u || pack_nr_checked == 0u) {
                fprintf(stderr, "[FAIL] G02/N04 missing dispatches mode2=%u mipExt=%u packNr=%u\n",
                    pack_mode2_cnt, mip_ext_checked, pack_nr_checked);
                ok = 0;
            }
            /* Verify Stage-B DX12 barriers ONLY touch layer 1 on every glTF output */
            s6k_physical_plan* phys = NULL;
            if (s6k_lower_physical_plan(pl, &dx_caps, alloc, &phys) != S6K_OK || !phys) {
                ok = 0;
            } else {
                for (uint32_t oi = 0u; oi < phys->op_count; ++oi) {
                    if (phys->ops[oi].kind == S6K_OP_BARRIER_TEX) {
                        const s6k_plan_resource_t* r = &phys->resources[phys->ops[oi].u.barrier_tex.res_id];
                        if (r->is_external_out && phys->ops[oi].u.barrier_tex.layer != 1u) {
                            fprintf(stderr, "[FAIL] G01 Stage-B touched non-target layer %u\n", phys->ops[oi].u.barrier_tex.layer);
                            ok = 0;
                        }
                    }
                }
                s6k_physical_plan_free(phys);
            }
            ok &= verify_physical_plan_invariants(pl, &vk_caps, alloc, comp_pass ? "g01_g02_bc" : "g01_g02_rgba8");
            ok &= verify_physical_plan_invariants(pl, &dx_caps, alloc, comp_pass ? "g01_g02_bc" : "g01_g02_rgba8");
            s6k_plan_free(pl);
        }
    }
    if (ok) printf("  [PASS] G01 + G02 + N04 (glTF TEX2D_ARRAY layer 1, BC5 normal, packMode=2 occlusion, normal_range/linear_albedo)\n");

    /* 2. G03 + N01: Shared tiling policy on BOTH bake_material and bake_gltf_pbr */
    {
        s6k_plan* p = NULL;
        /* Invalid non-POT / non-divisor tile_size 2048/768 MUST return S6K_ERR_INVALID_ARG */
        s6k_bake_material_desc md;
        memset(&md, 0, sizeof(md));
        md.struct_size = (uint32_t)sizeof(md);
        md.size = 2048u; md.tile_size = 768u; md.bake_mode = S6K_BAKE_MODE_TILED; md.supports_bc = 1u;
        if (s6k_plan_bake_material(pr_bp, &md, alloc, &p) != S6K_ERR_INVALID_ARG || p != NULL) {
            fprintf(stderr, "[FAIL] N01 bake_material(2048/768) not rejected!\n");
            ok = 0;
        }
        if (s6k_plan_bake_material(pr_cut, &md, alloc, &p) != S6K_ERR_INVALID_ARG || p != NULL) {
            fprintf(stderr, "[FAIL] N01 NCAP bake_material(2048/768) not rejected!\n");
            ok = 0;
        }
        s6k_bake_gltf_desc gd;
        memset(&gd, 0, sizeof(gd));
        gd.struct_size = (uint32_t)sizeof(gd);
        gd.size = 2048u; gd.tile_size = 768u; gd.bake_mode = S6K_BAKE_MODE_TILED; gd.supports_bc = 1u;
        if (s6k_plan_bake_gltf_pbr(pr_bp, &gd, alloc, &p) != S6K_ERR_INVALID_ARG || p != NULL) {
            fprintf(stderr, "[FAIL] N01 bake_gltf_pbr(2048/768) not rejected!\n");
            ok = 0;
        }
        /* Valid G03: MONOLITHIC 2048 on glTF (NTC) -> WORK0 = 2048x2048, 0 COARSE0 */
        gd.tile_size = 0u; gd.bake_mode = S6K_BAKE_MODE_MONOLITHIC; gd.generate_mips = 1u;
        if (s6k_plan_bake_gltf_pbr(pr_bp, &gd, alloc, &p) != S6K_OK || !p) {
            fprintf(stderr, "[FAIL] G03 glTF MONOLITHIC 2048 failed\n");
            ok = 0;
        } else {
            uint32_t w0_w = 0u, coarse_cnt = 0u;
            for (uint32_t ri = 0u; ri < p->resource_count; ++ri) {
                if (p->resources[ri].role == S6K_ROLE_WORK0) w0_w = p->resources[ri].width;
                if (p->resources[ri].role == S6K_ROLE_COARSE0) coarse_cnt++;
            }
            if (w0_w != 2048u || coarse_cnt != 0u) {
                fprintf(stderr, "[FAIL] G03 glTF MONOLITHIC 2048 got WORK0=%u coarse=%u\n", w0_w, coarse_cnt);
                ok = 0;
            }
            s6k_plan_free(p); p = NULL;
        }
        /* Valid G03: TILED 2048 with tile_size = 512 on glTF (NTC) -> WORK0 = 512x512 */
        gd.tile_size = 512u; gd.bake_mode = S6K_BAKE_MODE_TILED;
        if (s6k_plan_bake_gltf_pbr(pr_bp, &gd, alloc, &p) != S6K_OK || !p) {
            fprintf(stderr, "[FAIL] G03 glTF TILED 2048/512 failed\n");
            ok = 0;
        } else {
            uint32_t w0_w = 0u;
            for (uint32_t ri = 0u; ri < p->resource_count; ++ri) {
                if (p->resources[ri].role == S6K_ROLE_WORK0) w0_w = p->resources[ri].width;
            }
            if (w0_w != 512u) {
                fprintf(stderr, "[FAIL] G03 glTF TILED 2048/512 got WORK0=%u\n", w0_w);
                ok = 0;
            }
            ok &= verify_physical_plan_invariants(p, &vk_caps, alloc, "g03_gltf_2048_512");
            ok &= verify_physical_plan_invariants(p, &dx_caps, alloc, "g03_gltf_2048_512");
            s6k_plan_free(p); p = NULL;
        }
    }
    if (ok) printf("  [PASS] G03 + N01 (shared tiling policy: 2048/768 rejected, MONOLITHIC 2048 & TILED 2048/512 honored)\n");

    /* 3. G05: External inputs finalized in Stage B (never stranded in COPY_SRC/SRV_COMPUTE), aliases deduplicated */
    {
        s6k_encode_rgba8_desc er;
        memset(&er, 0, sizeof(er));
        er.struct_size = (uint32_t)sizeof(er);
        er.width = 64u; er.height = 64u; er.generate_mips = 0u;
        er.dst_format0 = S6K_TEX_FMT_RGBA8_UNORM;
        er.src0.resource_key = 0x5001u; er.src0.initial_access = S6K_ACCESS_SHADER_READ;
        er.dst0.resource_key = 0x5002u; er.dst0.initial_access = S6K_ACCESS_UNDEFINED;
        s6k_plan* p = NULL;
        s6k_physical_plan* phys = NULL;
        if (s6k_plan_encode_rgba8(&er, alloc, &p) != S6K_OK ||
            s6k_lower_physical_plan(p, &vk_caps, alloc, &phys) != S6K_OK) {
            ok = 0;
        } else {
            s6k_res_access_t last_in0 = S6K_ACCESS_UNDEFINED;
            for (uint32_t oi = 0u; oi < phys->op_count; ++oi) {
                if (phys->ops[oi].kind == S6K_OP_BARRIER_TEX) {
                    const s6k_plan_resource_t* r = &phys->resources[phys->ops[oi].u.barrier_tex.res_id];
                    if (r->role == S6K_ROLE_INPUT_TEX0) last_in0 = phys->ops[oi].u.barrier_tex.after;
                }
            }
            if (last_in0 != S6K_ACCESS_SHADER_READ) {
                fprintf(stderr, "[FAIL] G05 encode_rgba8 INPUT_TEX0 final state exp=SHADER_READ got=%d\n", (int)last_in0);
                ok = 0;
            }
            s6k_physical_plan_free(phys);
            s6k_plan_free(p);
        }
        /* Also verify G05 in-place alias deduplication: shared external_key between IN0 & OUT0 emits only 1 final barrier */
        er.dst0.resource_key = 0x5001u;
        p = NULL; phys = NULL;
        if (s6k_plan_encode_rgba8(&er, alloc, &p) != S6K_OK ||
            s6k_lower_physical_plan(p, &vk_caps, alloc, &phys) != S6K_OK) {
            ok = 0;
        } else {
            uint32_t final_to_sr = 0u;
            for (uint32_t oi = 0u; oi < phys->op_count; ++oi) {
                if (phys->ops[oi].kind == S6K_OP_BARRIER_TEX &&
                    phys->ops[oi].u.barrier_tex.after == S6K_ACCESS_SHADER_READ) {
                    final_to_sr++;
                }
            }
            if (final_to_sr != 1u) {
                fprintf(stderr, "[FAIL] G05 in-place alias emitted %u final SHADER_READ barriers (expected 1)\n", final_to_sr);
                ok = 0;
            }
            s6k_physical_plan_free(phys);
            s6k_plan_free(p);
        }
    }
    if (ok) printf("  [PASS] G05 (Stage B restores touched external inputs to SHADER_READ, never leaves COPY_SRC)\n");

    /* 4. N02: Preset seed 0 preserved verbatim (NOT rewritten to 311) */
    {
        s6k_preset zero_pr = *pr_cut;
        zero_pr.seed = 0u;
        s6k_bake_material_desc md;
        memset(&md, 0, sizeof(md));
        md.struct_size = (uint32_t)sizeof(md);
        md.size = 128u; md.compression = S6K_COMPRESS_UNCOMPRESSED; md.generate_mips = 0u;
        s6k_plan* p = NULL;
        if (s6k_plan_bake_material(&zero_pr, &md, alloc, &p) != S6K_OK || !p) {
            ok = 0;
        } else {
            int checked = 0;
            for (uint32_t oi = 0u; oi < p->op_count; ++oi) {
                if (p->ops[oi].kind == S6K_OP_DISPATCH &&
                    p->ops[oi].u.dispatch.kernel_id == S6K_KERNEL_NCA_UPSAMPLE) {
                    if (p->ops[oi].u.dispatch.uniform_u32[5] != 0u) {
                        fprintf(stderr, "[FAIL] N02 seed=0 coerced to %u!\n", p->ops[oi].u.dispatch.uniform_u32[5]);
                        ok = 0;
                    }
                    checked = 1;
                    break;
                }
            }
            if (!checked) ok = 0;
            s6k_plan_free(p);
        }
    }
    if (ok) printf("  [PASS] N02 (preset->seed == 0u preserved verbatim)\n");

    /* 5. N03: Non-finite floats (NaN / -Inf) rejected across builders */
    {
        float nan_v = (float)strtod("nan", NULL);
        float ninf_v = -HUGE_VALF;
        s6k_plan* p = NULL;

        s6k_bake_material_desc md;
        memset(&md, 0, sizeof(md));
        md.struct_size = (uint32_t)sizeof(md);
        md.size = 128u; md.normal_range = nan_v;
        if (s6k_plan_bake_material(pr_bp, &md, alloc, &p) != S6K_ERR_INVALID_ARG) ok = 0;
        md.normal_range = ninf_v;
        if (s6k_plan_bake_material(pr_bp, &md, alloc, &p) != S6K_ERR_INVALID_ARG) ok = 0;

        s6k_bake_gltf_desc gd;
        memset(&gd, 0, sizeof(gd));
        gd.struct_size = (uint32_t)sizeof(gd);
        gd.size = 128u; gd.normal_range = nan_v;
        if (s6k_plan_bake_gltf_pbr(pr_bp, &gd, alloc, &p) != S6K_ERR_INVALID_ARG) ok = 0;

        s6k_antirepeat_desc ar;
        memset(&ar, 0, sizeof(ar));
        ar.struct_size = (uint32_t)sizeof(ar);
        ar.out_w = 128u; ar.out_h = 128u; ar.src_w = 128u; ar.src_h = 128u; ar.scale = nan_v;
        if (s6k_plan_antirepeat(&ar, alloc, &p) != S6K_ERR_INVALID_ARG) ok = 0;
    }
    if (ok) printf("  [PASS] N03 (NaN / -Inf rejected with S6K_ERR_INVALID_ARG)\n");

    /* 6. M03 + M05: surface_edit normalRange/linearAlbedoMips + maxStep <= 0.25*dim */
    {
        s6k_surface_edit_desc ed;
        memset(&ed, 0, sizeof(ed));
        s6k_spot_segment seg = { 100.0f, 100.0f, 300.0f, 100.0f }; /* dx=200 > 0.25*512=128 -> 2 segments! */
        ed.struct_size        = (uint32_t)sizeof(ed);
        ed.tex_w              = 512u;
        ed.tex_h              = 512u;
        ed.format0            = S6K_TEX_FMT_RGBA8_UNORM;
        ed.format1            = S6K_TEX_FMT_RGBA8_UNORM;
        ed.segment_count      = 1u;
        ed.segments           = &seg;
        ed.is_capsule         = 1u;
        ed.wrap               = 1u;
        ed.update_mips        = 1u;
        ed.radius             = 12.0f;
        ed.height_delta       = -0.25f;
        ed.normal_range       = 0.45f;
        ed.linear_albedo_mips = 1u;
        s6k_plan* p = NULL;
        if (s6k_plan_surface_edit(&ed, alloc, &p) != S6K_OK || !p) {
            ok = 0;
        } else {
            if (p->spot_segment_count < 2u) {
                fprintf(stderr, "[FAIL] M05 dx=200 on 512 wrap not subdivided (seg_count=%u)\n", p->spot_segment_count);
                ok = 0;
            }
            uint32_t checked_edit = 0u, checked_mip = 0u;
            float nr_f = 0.45f;
            uint32_t nr_bits = 0u;
            memcpy(&nr_bits, &nr_f, sizeof(uint32_t));
            for (uint32_t oi = 0u; oi < p->op_count; ++oi) {
                if (p->ops[oi].kind != S6K_OP_DISPATCH) continue;
                const s6k_op_dispatch_t* d = &p->ops[oi].u.dispatch;
                if (d->kernel_id == S6K_KERNEL_SPOT_EDIT_MULTI) {
                    if (fabsf(u32_as_f32(d->uniform_u32[19]) - 0.45f) > 1e-5f ||
                        fabsf(u32_as_f32(d->uniform_u32[28]) - 1.0f) > 1e-5f) {
                        fprintf(stderr, "[FAIL] M03 cs_spot_edit_multi u[19]/u[28] mismatch\n");
                        ok = 0;
                    }
                    checked_edit++;
                } else if (d->kernel_id == S6K_KERNEL_SPOT_MIP_SUBRECT) {
                    if (d->uniform_u32[6] != 1u || d->uniform_u32[7] != nr_bits) {
                        fprintf(stderr, "[FAIL] M03 cs_spot_mip_subrect u[6]/u[7] mismatch\n");
                        ok = 0;
                    }
                    checked_mip++;
                }
            }
            if (checked_edit == 0u || checked_mip == 0u) ok = 0;
            s6k_plan_free(p);
        }
    }
    if (ok) printf("  [PASS] M03 + M05 (surface_edit normal_range/linear_albedo_mips + 0.25*dim subdivision)\n");

    /* 7. M09 + M11 + M13: antirepeat seamless even-hex snap, rot=NONE+has_flow_tex -> BLEND, raw u32 seed */
    {
        s6k_antirepeat_desc ar;
        memset(&ar, 0, sizeof(ar));
        ar.struct_size  = (uint32_t)sizeof(ar);
        ar.out_w        = 256u;
        ar.out_h        = 256u;
        ar.src_w        = 256u;
        ar.src_h        = 256u;
        ar.rotate_mode  = S6K_AR_ROT_NONE;
        ar.has_flow_tex = 1u; /* M11: MUST still pick BLEND when rotate_mode == NONE! */
        ar.scale        = 3.0f;
        ar.uv_repeat    = 1.0f;
        ar.seamless     = 1u; /* M09: scale=3, uvRepeat=1 -> wrapPeriod=2, effectiveScale=4.0! */
        ar.has_seed_u32 = 1u;
        ar.seed_u32     = 0x7F801234u; /* M13: NaN bit pattern preserved bit-exact in u[5]! */
        s6k_plan* p = NULL;
        if (s6k_plan_antirepeat(&ar, alloc, &p) != S6K_OK || !p || p->op_count != 1u) {
            ok = 0;
        } else {
            const s6k_op_dispatch_t* d = &p->ops[0].u.dispatch;
            if (d->kernel_id != S6K_KERNEL_ANTIREPEAT_BLEND) {
                fprintf(stderr, "[FAIL] M11 rot=NONE+has_flow_tex picked kernel %s instead of BLEND\n",
                    S6K_KERNEL_ABI[d->kernel_id].name);
                ok = 0;
            }
            if (fabsf(u32_as_f32(d->uniform_u32[4]) - 4.0f) > 1e-5f ||
                fabsf(u32_as_f32(d->uniform_u32[14]) - 2.0f) > 1e-5f) {
                fprintf(stderr, "[FAIL] M09 seamless snap exp scale=4/wp=2 got %.4f/%.4f\n",
                    u32_as_f32(d->uniform_u32[4]), u32_as_f32(d->uniform_u32[14]));
                ok = 0;
            }
            if (d->uniform_u32[5] != 0x7F801234u) {
                fprintf(stderr, "[FAIL] M13 raw u32 seed exp=0x7F801234 got=0x%08X\n", d->uniform_u32[5]);
                ok = 0;
            }
            s6k_plan_free(p);
        }
    }
    if (ok) printf("  [PASS] M09 + M11 + M13 (antirepeat even-hex seamless snap, rot-gated flow, bit-exact u32 seed)\n");

    /* 8. M08 standalone s6k_plan_cutout_mip_chain 2048^2 clear count = 1/11 and 0 AUX_SCALED */
    {
        s6k_cutout_mip_chain_desc cd;
        memset(&cd, 0, sizeof(cd));
        cd.struct_size = (uint32_t)sizeof(cd);
        cd.size = 2048u; cd.core_w = 1024u; cd.alpha_slot = 1u; cd.alpha_cutoff = 0.5f; cd.fallback_c0 = 0.48f;
        s6k_plan* p = NULL;
        if (s6k_plan_cutout_mip_chain(&cd, alloc, &p) != S6K_OK || !p) {
            ok = 0;
        } else {
            uint32_t c263200 = 0u, c1024 = 0u, c262144 = 0u, aux_sc = 0u, coarse_w = 0u;
            for (uint32_t ri = 0u; ri < p->resource_count; ++ri) {
                if (p->resources[ri].role == S6K_ROLE_AUX_SCALED) aux_sc++;
                if (p->resources[ri].role == S6K_ROLE_COARSE0) coarse_w = p->resources[ri].width;
            }
            for (uint32_t oi = 0u; oi < p->op_count; ++oi) {
                if (p->ops[oi].kind == S6K_OP_CLEAR_BUFFER) {
                    if (p->ops[oi].u.clear_buf.offset == 0u && p->ops[oi].u.clear_buf.size == 263200u) c263200++;
                    if (p->ops[oi].u.clear_buf.offset == 0u && p->ops[oi].u.clear_buf.size == 1024u) c1024++;
                    if (p->ops[oi].u.clear_buf.offset == 1056u && p->ops[oi].u.clear_buf.size == 262144u) c262144++;
                }
            }
            if (c263200 != 1u || c1024 != 11u || c262144 != 11u || aux_sc != 0u || coarse_w != 1024u) {
                fprintf(stderr, "[FAIL] M08/S1 cutout_mip_chain exp 1/11/11 aux_sc=0 cw=1024 got %u/%u/%u aux_sc=%u cw=%u\n",
                    c263200, c1024, c262144, aux_sc, coarse_w);
                ok = 0;
            }
            s6k_plan_free(p);
        }
    }
    if (ok) printf("  [PASS] M08/S1 (cutout_mip_chain 2048^2: 1x263200B + 11x(1024B+262144B) clears, 0 AUX_SCALED, global coarse 1024^2)\n");

    /* 9. v7.1.1 A1: cutout_mip_chain honors coarse_*_target.layer across copies, Castano & mip_joint_ext */
    {
        s6k_cutout_mip_chain_desc cd;
        memset(&cd, 0, sizeof(cd));
        cd.struct_size = (uint32_t)sizeof(cd);
        cd.size = 256u; cd.core_w = 128u; cd.alpha_slot = 0u; cd.alpha_cutoff = 0.5f; cd.fallback_c0 = 0.5f;
        cd.coarse_alb_target.resource_key        = 0xA101u; cd.coarse_alb_target.layer = 1u; cd.coarse_alb_target.array_layers = 2u;
        cd.coarse_nrm_target.resource_key        = 0xA102u; cd.coarse_nrm_target.layer = 1u; cd.coarse_nrm_target.array_layers = 2u;
        cd.coarse_ext_box_target.resource_key    = 0xA103u; cd.coarse_ext_box_target.layer = 1u; cd.coarse_ext_box_target.array_layers = 2u;
        cd.coarse_ext_scaled_target.resource_key = 0xA104u; cd.coarse_ext_scaled_target.layer = 1u; cd.coarse_ext_scaled_target.array_layers = 2u;
        s6k_plan* p = NULL;
        if (s6k_plan_cutout_mip_chain(&cd, alloc, &p) != S6K_OK || !p) {
            fprintf(stderr, "[FAIL] A1 cutout_mip_chain layer=1 plan failed\n");
            ok = 0;
        } else {
            uint32_t c_ids[4] = { 0u, 0u, 0u, 0u }, c_found = 0u;
            for (uint32_t ri = 0u; ri < p->resource_count; ++ri) {
                const s6k_plan_resource_t* r = &p->resources[ri];
                if (r->role == S6K_ROLE_COARSE0 || r->role == S6K_ROLE_COARSE1 ||
                    r->role == S6K_ROLE_COARSE_EXT_BOX || r->role == S6K_ROLE_COARSE_EXT_SCALED) {
                    if (r->kind != S6K_PLAN_RES_TEX2D_ARRAY) {
                        fprintf(stderr, "[FAIL] A1 coarse res %u kind=%d != TEX2D_ARRAY\n", ri, (int)r->kind);
                        ok = 0;
                    }
                    if (c_found < 4u) c_ids[c_found++] = ri;
                }
            }
            if (c_found != 4u) ok = 0;
            uint32_t l1_copies = 0u, l1_bindings = 0u;
            for (uint32_t oi = 0u; oi < p->op_count; ++oi) {
                const s6k_plan_op_t* op = &p->ops[oi];
                if (op->kind == S6K_OP_COPY_TEX_TO_TEX) {
                    for (uint32_t ci = 0u; ci < c_found; ++ci) {
                        if (op->u.copy_t2t.dst_res_id == c_ids[ci]) {
                            if (op->u.copy_t2t.dst_layer != 1u) {
                                fprintf(stderr, "[FAIL] A1 copy op %u targeted layer %u instead of 1\n", oi, op->u.copy_t2t.dst_layer);
                                ok = 0;
                            }
                            l1_copies++;
                        }
                    }
                } else if (op->kind == S6K_OP_DISPATCH) {
                    const s6k_op_dispatch_t* d = &op->u.dispatch;
                    for (uint32_t bi = 0u; bi < d->binding_count; ++bi) {
                        for (uint32_t ci = 0u; ci < c_found; ++ci) {
                            if (d->bindings[bi].res_id == c_ids[ci]) {
                                if (d->bindings[bi].base_layer != 1u) {
                                    fprintf(stderr, "[FAIL] A1 dispatch op %u binding %u targeted layer %u instead of 1\n",
                                        oi, bi, d->bindings[bi].base_layer);
                                    ok = 0;
                                }
                                l1_bindings++;
                            }
                        }
                    }
                }
            }
            if (l1_copies != 12u || l1_bindings < 40u) {
                fprintf(stderr, "[FAIL] A1 expected 12 copies and >=40 layer-1 bindings, got %u / %u\n", l1_copies, l1_bindings);
                ok = 0;
            }
            if (!verify_physical_plan_invariants(p, &vk_caps, alloc, "v711_a1_cutout_l1") ||
                !verify_physical_plan_invariants(p, &dx_caps, alloc, "v711_a1_cutout_l1")) {
                ok = 0;
            }
            s6k_plan_free(p);
        }
    }

    /* 10. v7.1.1 A2: cutout_mip_chain float validation (NaN, Inf, >=1 cutoff, >1 fallback, inverted scale) */
    {
        float nan_v = (float)strtod("nan", NULL);
        float inf_v = HUGE_VALF;
        s6k_cutout_mip_chain_desc base_cd;
        memset(&base_cd, 0, sizeof(base_cd));
        base_cd.struct_size = (uint32_t)sizeof(base_cd);
        base_cd.size = 256u; base_cd.core_w = 128u; base_cd.alpha_slot = 0u;

        s6k_cutout_mip_chain_desc bad[9];
        for (int i = 0; i < 9; ++i) bad[i] = base_cd;
        bad[0].alpha_cutoff = inf_v;
        bad[1].alpha_cutoff = nan_v;
        bad[2].alpha_cutoff = 1.0f;
        bad[3].fallback_c0  = nan_v;
        bad[4].fallback_c0  = 1.2f;
        bad[5].scale_min    = nan_v;
        bad[6].scale_max    = inf_v;
        bad[7].scale_min    = 4.0f; bad[7].scale_max = 1.0f;
        bad[8].scale_min    = 5.0f; /* default scale_max=4.0 -> 5 > 4 */

        for (int i = 0; i < 9; ++i) {
            s6k_plan* p = NULL;
            if (s6k_plan_cutout_mip_chain(&bad[i], alloc, &p) != S6K_ERR_INVALID_ARG || p != NULL) {
                fprintf(stderr, "[FAIL] A2 invalid cutout desc case %d was not rejected\n", i);
                s6k_plan_free(p);
                ok = 0;
            }
        }
    }

    /* 11. v7.1.1 A3: Untiled cutout_mip_chain (256/256) emits exact 9 solves & 0 AUX_SCALED */
    {
        s6k_cutout_mip_chain_desc cd;
        memset(&cd, 0, sizeof(cd));
        cd.struct_size = (uint32_t)sizeof(cd);
        cd.size = 256u; cd.core_w = 256u; cd.alpha_slot = 0u;
        s6k_plan* p = NULL;
        if (s6k_plan_cutout_mip_chain(&cd, alloc, &p) != S6K_OK || !p) {
            fprintf(stderr, "[FAIL] A3 untiled 256^2 cutout plan failed\n");
            ok = 0;
        } else {
            uint32_t solves = 0u, aux_sc = 0u, c263200 = 0u, c1024 = 0u, c262144 = 0u, work0_mips = 0u;
            for (uint32_t ri = 0u; ri < p->resource_count; ++ri) {
                if (p->resources[ri].role == S6K_ROLE_AUX_SCALED) aux_sc++;
                if (p->resources[ri].role == S6K_ROLE_WORK0) work0_mips = p->resources[ri].mip_levels;
            }
            for (uint32_t oi = 0u; oi < p->op_count; ++oi) {
                if (p->ops[oi].kind == S6K_OP_DISPATCH &&
                    p->ops[oi].u.dispatch.kernel_id == S6K_KERNEL_ALPHA_SOLVE) solves++;
                if (p->ops[oi].kind == S6K_OP_CLEAR_BUFFER) {
                    if (p->ops[oi].u.clear_buf.offset == 0u && p->ops[oi].u.clear_buf.size == 263200u) c263200++;
                    if (p->ops[oi].u.clear_buf.offset == 0u && p->ops[oi].u.clear_buf.size == 1024u) c1024++;
                    if (p->ops[oi].u.clear_buf.offset == 1056u && p->ops[oi].u.clear_buf.size == 262144u) c262144++;
                }
            }
            if (solves != 9u || aux_sc != 0u || c263200 != 1u || c1024 != 9u || c262144 != 9u || work0_mips != 1u) {
                fprintf(stderr, "[FAIL] A3/S1 untiled 256^2 exp solves=9 aux_sc=0 clears=1/9/9 w0_mips=1 got %u %u %u/%u/%u %u\n",
                    solves, aux_sc, c263200, c1024, c262144, work0_mips);
                ok = 0;
            }
            s6k_plan_free(p);
        }
    }
    if (ok) printf("  [PASS] A1 + A2 + A3 (cutout layer-1 targeting, float validation, untiled 9-solve shortcut)\n");

    /* 12. v7.1.1 G03 + Trap #1: Strict explicit bake_mode matrix (NTC 256/128 tiled, NCAP reject impossible, MONO+tile_size ok) */
    {
        s6k_bake_gltf_desc gd;
        memset(&gd, 0, sizeof(gd));
        gd.struct_size = (uint32_t)sizeof(gd);
        gd.size = 256u; gd.bake_mode = S6K_BAKE_MODE_TILED; gd.tile_size = 128u; gd.generate_mips = 0u;
        s6k_plan* p = NULL;
        if (s6k_plan_bake_gltf_pbr(pr_bp, &gd, alloc, &p) != S6K_OK || !p) {
            fprintf(stderr, "[FAIL] G03 NTC TILED 256/128 failed\n");
            ok = 0;
        } else {
            uint32_t ntc_decodes = 0u;
            for (uint32_t oi = 0u; oi < p->op_count; ++oi) {
                if (p->ops[oi].kind == S6K_OP_DISPATCH &&
                    p->ops[oi].u.dispatch.kernel_id == S6K_KERNEL_NTC_DECODE) ntc_decodes++;
            }
            if (ntc_decodes < 4u) {
                fprintf(stderr, "[FAIL] G03 NTC TILED 256/128 fell back to monolithic (ntc_decodes=%u)\n", ntc_decodes);
                ok = 0;
            }
            s6k_plan_free(p);
        }

        /* Trap #1: MONOLITHIC + valid non-zero tile_size MUST remain accepted and run monolithic */
        gd.bake_mode = S6K_BAKE_MODE_MONOLITHIC; gd.tile_size = 128u; p = NULL;
        if (s6k_plan_bake_gltf_pbr(pr_bp, &gd, alloc, &p) != S6K_OK || !p) {
            fprintf(stderr, "[FAIL] G03 Trap #1 NTC MONOLITHIC 256 with tile_size=128 rejected!\n");
            ok = 0;
        } else {
            s6k_plan_free(p);
        }

        /* Impossible explicit modes MUST reject with S6K_ERR_INVALID_ARG */
        gd.size = 64u; gd.bake_mode = S6K_BAKE_MODE_TILED; gd.tile_size = 0u; p = NULL;
        if (s6k_plan_bake_gltf_pbr(pr_bp, &gd, alloc, &p) != S6K_ERR_INVALID_ARG) ok = 0;
        gd.size = 256u; gd.bake_mode = S6K_BAKE_MODE_TILED; gd.tile_size = 256u; p = NULL;
        if (s6k_plan_bake_gltf_pbr(pr_bp, &gd, alloc, &p) != S6K_ERR_INVALID_ARG) ok = 0;
        gd.size = 2048u; gd.bake_mode = S6K_BAKE_MODE_MONOLITHIC; gd.tile_size = 0u; p = NULL;
        if (s6k_plan_bake_gltf_pbr(pr_cut, &gd, alloc, &p) != S6K_ERR_INVALID_ARG) ok = 0;
        gd.size = 1024u; gd.bake_mode = S6K_BAKE_MODE_TILED; gd.tile_size = 512u; p = NULL;
        if (s6k_plan_bake_gltf_pbr(pr_cut, &gd, alloc, &p) != S6K_ERR_INVALID_ARG) ok = 0;

        /* AUTO on NCAP 2048 & 1024 MUST succeed */
        gd.size = 2048u; gd.bake_mode = S6K_BAKE_MODE_AUTO; gd.tile_size = 1024u; p = NULL;
        if (s6k_plan_bake_gltf_pbr(pr_cut, &gd, alloc, &p) != S6K_OK || !p) ok = 0;
        s6k_plan_free(p);
    }

    /* 13. v7.1.1 C2 (M09 0.2 x 10 seamless) + C4 (M15 S6K_SAMPLER_WRAP on BLEND & FLOW) */
    {
        s6k_antirepeat_desc ar;
        memset(&ar, 0, sizeof(ar));
        ar.struct_size = (uint32_t)sizeof(ar);
        ar.out_w = 256u; ar.out_h = 256u; ar.src_w = 256u; ar.src_h = 256u;
        ar.scale = 0.2f; ar.uv_repeat = 10.0f; ar.seamless = 1u;
        const s6k_antirepeat_rotate_t modes[2] = { S6K_AR_ROT_FREE, S6K_AR_ROT_FLOW };
        for (int mi = 0; mi < 2; ++mi) {
            ar.rotate_mode = modes[mi];
            s6k_plan* p = NULL;
            if (s6k_plan_antirepeat(&ar, alloc, &p) != S6K_OK || !p || p->op_count != 1u) {
                fprintf(stderr, "[FAIL] C2/C4 antirepeat 0.2x10 mode %d failed\n", mi);
                ok = 0;
            } else {
                const s6k_op_dispatch_t* d = &p->ops[0].u.dispatch;
                if (fabsf(u32_as_f32(d->uniform_u32[4]) - 0.2f) > 1e-5f ||
                    fabsf(u32_as_f32(d->uniform_u32[14]) - 1.0f) > 1e-5f ||
                    d->sampler_mode != S6K_SAMPLER_WRAP ||
                    d->dx12_pso_index < 0) {
                    fprintf(stderr, "[FAIL] C2/C4 mode %d scale=%.4f wp=%.4f smp=%d pso=%d\n",
                        mi, u32_as_f32(d->uniform_u32[4]), u32_as_f32(d->uniform_u32[14]),
                        (int)d->sampler_mode, d->dx12_pso_index);
                    ok = 0;
                }
                if (!verify_physical_plan_invariants(p, &vk_caps, alloc, "v711_ar_wrap") ||
                    !verify_physical_plan_invariants(p, &dx_caps, alloc, "v711_ar_wrap")) ok = 0;
                s6k_plan_free(p);
            }
        }
        /* Reject explicit wrapPeriod violating MIN_HEX_SCALE = 1e-4 */
        ar.rotate_mode = S6K_AR_ROT_FREE; ar.uv_repeat = 30000.0f; ar.wrap_period = 1.0f;
        s6k_plan* pbad = NULL;
        if (s6k_plan_antirepeat(&ar, alloc, &pbad) != S6K_ERR_INVALID_ARG) ok = 0;
        s6k_plan_free(pbad);
    }
    if (ok) printf("  [PASS] G03 + C2 + C4 (strict tiling policy, seamless 0.2x10, S6K_SAMPLER_WRAP on BLEND/FLOW)\n");

    /* 14. v7.1.2 Hardening (N1 value_mask, N3 cutout_mip_chain_full, N4a/N4b/N4d validation, S2 tile_offset wrap) */
    {
        /* 14a. N1: s6k_antirepeat_desc_init + explicit 0.0f / signed flow_strength + legacy compat + bad mask reject */
        s6k_antirepeat_desc ar;
        s6k_antirepeat_desc_init(&ar);
        ar.out_w = 128u; ar.out_h = 128u; ar.src_w = 128u; ar.src_h = 128u;
        ar.rotate_mode = S6K_AR_ROT_FLOW;
        ar.flow_strength = 0.0f;
        ar.contrast_preserve = 0.0f;
        ar.height_sharpen = 0.0f;
        ar.mean_rough = 0.0f;
        ar.value_mask |= S6K_AR_VAL_MEAN_ALB;
        ar.mean_alb[0] = 0.0f; ar.mean_alb[1] = 0.0f; ar.mean_alb[2] = 0.0f;
        s6k_plan* p = NULL;
        if (s6k_plan_antirepeat(&ar, alloc, &p) != S6K_OK || !p) {
            fprintf(stderr, "[FAIL] N1 explicit zero antirepeat failed\n");
            ok = 0;
        } else {
            const uint32_t* u = p->ops[0].u.dispatch.uniform_u32;
            if (u32_as_f32(u[18]) != 0.0f || u32_as_f32(u[11]) != 0.0f ||
                u32_as_f32(u[15]) != 0.0f || u32_as_f32(u[12]) != 0.0f ||
                u32_as_f32(u[8]) != 0.0f || u32_as_f32(u[9]) != 0.0f || u32_as_f32(u[10]) != 0.0f) {
                fprintf(stderr, "[FAIL] N1 explicit zeros coerced: flow=%.3f c=%.3f hs=%.3f mr=%.3f alb=%.3f\n",
                    u32_as_f32(u[18]), u32_as_f32(u[11]), u32_as_f32(u[15]), u32_as_f32(u[12]), u32_as_f32(u[8]));
                ok = 0;
            }
            s6k_plan_free(p);
        }

        /* Explicit negative flow_strength allowed when S6K_AR_VAL_FLOW_STRENGTH set */
        ar.flow_strength = -0.5f; p = NULL;
        if (s6k_plan_antirepeat(&ar, alloc, &p) != S6K_OK || !p) {
            fprintf(stderr, "[FAIL] N1 negative flow_strength failed\n");
            ok = 0;
        } else {
            if (fabsf(u32_as_f32(p->ops[0].u.dispatch.uniform_u32[18]) - (-0.5f)) > 1e-6f) ok = 0;
            s6k_plan_free(p);
        }

        /* Legacy value_mask == 0 still coerces 0.0f -> defaults */
        ar.value_mask = 0u; ar.flow_strength = 0.0f; p = NULL;
        if (s6k_plan_antirepeat(&ar, alloc, &p) != S6K_OK || !p) {
            ok = 0;
        } else {
            const uint32_t* u = p->ops[0].u.dispatch.uniform_u32;
            if (fabsf(u32_as_f32(u[18]) - 1.0f) > 1e-6f || fabsf(u32_as_f32(u[11]) - 0.85f) > 1e-6f ||
                fabsf(u32_as_f32(u[15]) - 0.85f) > 1e-6f || fabsf(u32_as_f32(u[12]) - 0.65f) > 1e-6f ||
                fabsf(u32_as_f32(u[8]) - 0.25f) > 1e-6f) {
                fprintf(stderr, "[FAIL] N1 legacy zero-mask defaults regressed\n");
                ok = 0;
            }
            s6k_plan_free(p);
        }

        /* Unknown value_mask bit and negative explicit contrast must reject */
        ar.value_mask = 0x20u; p = NULL;
        if (s6k_plan_antirepeat(&ar, alloc, &p) != S6K_ERR_INVALID_ARG || p != NULL) ok = 0;
        s6k_plan_free(p);
        ar.value_mask = S6K_AR_VAL_CONTRAST_PRESERVE; ar.contrast_preserve = -0.1f; p = NULL;
        if (s6k_plan_antirepeat(&ar, alloc, &p) != S6K_ERR_INVALID_ARG || p != NULL) ok = 0;
        s6k_plan_free(p);

        /* 14b. N3: s6k_plan_cutout_mip_chain_full (256/128 tiled & 256/256 untiled) */
        {
            s6k_cutout_mip_chain_desc fd;
            memset(&fd, 0, sizeof(fd));
            fd.struct_size = (uint32_t)sizeof(fd);
            fd.size = 256u; fd.core_w = 128u; fd.alpha_slot = 0u; fd.alpha_cutoff = 0.5f; fd.fallback_c0 = 0.5f;
            s6k_plan* fp = NULL;
            if (s6k_plan_cutout_mip_chain_full(&fd, alloc, &fp) != S6K_OK || !fp) {
                fprintf(stderr, "[FAIL] N3 cutout_mip_chain_full(256,128) failed\n");
                ok = 0;
            } else {
                uint32_t ext_in_256 = 0u, int_work_128 = 0u, crop_copies = 0u, c263200 = 0u, c1024 = 0u, c262144 = 0u;
                for (uint32_t ri = 0u; ri < fp->resource_count; ++ri) {
                    const s6k_plan_resource_t* r = &fp->resources[ri];
                    if (r->is_external && !r->is_external_out && r->width == 256u && r->height == 256u) ext_in_256++;
                    if (!r->is_external && r->width == 128u && r->height == 128u &&
                        (r->role == S6K_ROLE_WORK0 || r->role == S6K_ROLE_WORK1 || r->role == S6K_ROLE_AUX_BOX)) int_work_128++;
                }
                for (uint32_t oi = 0u; oi < fp->op_count; ++oi) {
                    if (fp->ops[oi].kind == S6K_OP_COPY_TEX_TO_TEX &&
                        fp->ops[oi].u.copy_t2t.logical_w == 128u && fp->ops[oi].u.copy_t2t.logical_h == 128u) crop_copies++;
                    if (fp->ops[oi].kind == S6K_OP_CLEAR_BUFFER) {
                        if (fp->ops[oi].u.clear_buf.offset == 0u && fp->ops[oi].u.clear_buf.size == 263200u) c263200++;
                        if (fp->ops[oi].u.clear_buf.offset == 0u && fp->ops[oi].u.clear_buf.size == 1024u) c1024++;
                        if (fp->ops[oi].u.clear_buf.offset == 1056u && fp->ops[oi].u.clear_buf.size == 262144u) c262144++;
                    }
                }
                if (ext_in_256 != 3u || int_work_128 != 3u || crop_copies != 12u ||
                    c263200 != 1u || c1024 != 8u || c262144 != 8u) {
                    fprintf(stderr, "[FAIL] N3 cutout_full(256,128) ext=%u work=%u crops=%u clears=%u/%u/%u\n",
                        ext_in_256, int_work_128, crop_copies, c263200, c1024, c262144);
                    ok = 0;
                }
                if (!verify_physical_plan_invariants(fp, &vk_caps, alloc, "v712_n3_cutout_full") ||
                    !verify_physical_plan_invariants(fp, &dx_caps, alloc, "v712_n3_cutout_full")) ok = 0;
                s6k_plan_free(fp);
            }

            /* N4b: negative cutout params must reject */
            fd.alpha_cutoff = -0.1f; fp = NULL;
            if (s6k_plan_cutout_mip_chain_full(&fd, alloc, &fp) != S6K_ERR_INVALID_ARG || fp != NULL) ok = 0;
            s6k_plan_free(fp);
            fd.alpha_cutoff = 0.5f; fd.fallback_c0 = -0.1f; fp = NULL;
            if (s6k_plan_cutout_mip_chain(&fd, alloc, &fp) != S6K_ERR_INVALID_ARG || fp != NULL) ok = 0;
            s6k_plan_free(fp);
            fd.fallback_c0 = 0.5f; fd.scale_min = -0.5f; fp = NULL;
            if (s6k_plan_cutout_mip_chain(&fd, alloc, &fp) != S6K_ERR_INVALID_ARG || fp != NULL) ok = 0;
            s6k_plan_free(fp);
        }

        /* 14c. N4a + N4b: External target layer/mip bounds & unified 0 < alpha_cutoff < 1 on glTF */
        {
            s6k_bake_gltf_desc gd;
            memset(&gd, 0, sizeof(gd));
            gd.struct_size = (uint32_t)sizeof(gd);
            gd.size = 256u; gd.generate_mips = 1u;
            /* N4a: layer >= array_layers rejected; layer == array_layers - 1 accepted */
            gd.targets[0].array_layers = 2u; gd.targets[0].layer = 2u;
            s6k_plan* pbad = NULL;
            if (s6k_plan_bake_gltf_pbr(pr_bp, &gd, alloc, &pbad) != S6K_ERR_INVALID_ARG || pbad != NULL) ok = 0;
            s6k_plan_free(pbad);
            gd.targets[0].layer = 1u;
            /* N4a: mip_levels < required (9 for 256^2) rejected */
            gd.targets[0].mip_levels = 1u; pbad = NULL;
            if (s6k_plan_bake_gltf_pbr(pr_bp, &gd, alloc, &pbad) != S6K_ERR_INVALID_ARG || pbad != NULL) ok = 0;
            s6k_plan_free(pbad);
            gd.targets[0].mip_levels = 9u;
            s6k_plan* pok = NULL;
            if (s6k_plan_bake_gltf_pbr(pr_bp, &gd, alloc, &pok) != S6K_OK || !pok) ok = 0;
            s6k_plan_free(pok);
            /* N4b: alpha_cutoff_override >= 1.0f or < 0.0f rejected */
            const float bad_cutoffs[3] = { 1.0f, 1.25f, -0.1f };
            for (int ci = 0; ci < 3; ++ci) {
                gd.alpha_cutoff_override = bad_cutoffs[ci]; pbad = NULL;
                if (s6k_plan_bake_gltf_pbr(pr_bp, &gd, alloc, &pbad) != S6K_ERR_INVALID_ARG || pbad != NULL) ok = 0;
                s6k_plan_free(pbad);
            }
        }

        /* 14d. N4d + S2: Anti-repeat wrap_period overflow, uv_repeat floor, and f64 tile_offset wrap */
        {
            s6k_antirepeat_desc ar2;
            s6k_antirepeat_desc_init(&ar2);
            ar2.out_w = 128u; ar2.out_h = 128u; ar2.src_w = 128u; ar2.src_h = 128u;
            ar2.rotate_mode = S6K_AR_ROT_FREE;
            ar2.seamless = 1u; ar2.scale = 3.4e38f; ar2.uv_repeat = 1.0f;
            s6k_plan* pbad = NULL;
            if (s6k_plan_antirepeat(&ar2, alloc, &pbad) != S6K_ERR_INVALID_ARG || pbad != NULL) ok = 0;
            s6k_plan_free(pbad);

            ar2.scale = 4.0f; ar2.wrap_period = 20000000.0f; pbad = NULL;
            if (s6k_plan_antirepeat(&ar2, alloc, &pbad) != S6K_ERR_INVALID_ARG || pbad != NULL) ok = 0;
            s6k_plan_free(pbad);

            ar2.wrap_period = 0.0f; ar2.seamless = 0u; ar2.uv_repeat = 5e-5f; pbad = NULL;
            if (s6k_plan_antirepeat(&ar2, alloc, &pbad) != S6K_ERR_INVALID_ARG || pbad != NULL) ok = 0;
            s6k_plan_free(pbad);

            ar2.uv_repeat = 1e-4f; s6k_plan* pok = NULL;
            if (s6k_plan_antirepeat(&ar2, alloc, &pok) != S6K_OK || !pok) ok = 0;
            s6k_plan_free(pok);

            /* S2: seamless wraps tile_offset mod uv_repeat; non-seamless preserves verbatim */
            s6k_antirepeat_desc_init(&ar2);
            ar2.out_w = 128u; ar2.out_h = 128u; ar2.src_w = 128u; ar2.src_h = 128u;
            ar2.rotate_mode = S6K_AR_ROT_FREE;
            ar2.seamless = 1u; ar2.uv_repeat = 1.0f; ar2.scale = 4.0f;
            ar2.tile_offset[0] = 1.0f; ar2.tile_offset[1] = -0.25f;
            pok = NULL;
            if (s6k_plan_antirepeat(&ar2, alloc, &pok) != S6K_OK || !pok) {
                ok = 0;
            } else {
                const uint32_t* u = pok->ops[0].u.dispatch.uniform_u32;
                if (u[6] != 0u || fabsf(u32_as_f32(u[7]) - 0.75f) > 1e-6f) {
                    fprintf(stderr, "[FAIL] S2 seamless tile_offset wrap got u[6]=0x%08X u[7]=%.4f\n",
                        u[6], u32_as_f32(u[7]));
                    ok = 0;
                }
                s6k_plan_free(pok);
            }
            ar2.seamless = 0u; pok = NULL;
            if (s6k_plan_antirepeat(&ar2, alloc, &pok) != S6K_OK || !pok) {
                ok = 0;
            } else {
                const uint32_t* u = pok->ops[0].u.dispatch.uniform_u32;
                if (fabsf(u32_as_f32(u[6]) - 1.0f) > 1e-6f || fabsf(u32_as_f32(u[7]) - (-0.25f)) > 1e-6f) {
                    fprintf(stderr, "[FAIL] S2 non-seamless tile_offset altered: got %.4f, %.4f\n",
                        u32_as_f32(u[6]), u32_as_f32(u[7]));
                    ok = 0;
                }
                s6k_plan_free(pok);
            }
        }
    }
    if (ok) printf("  [PASS] v7.1.2 Hardening (N1 value_mask, N3 cutout_full, N4a/N4b/N4d bounds, S1 2-range clears, S2 f64 offset wrap)\n");

    /* 15. v7.1.3 Hardening (F4b seamless NONE/90 snap + exact fmod 2^56 mod 3 + Catch F4b-FINITE; F4c UINT32_MAX layer) */
    {
        /* 15a. F4b: seamless NONE & 90 snap uv_repeat in {0.25, 0.499, 0.5} -> repeat=1, wp=2, scale=4 */
        const float snap_reps[3] = { 0.25f, 0.499f, 0.5f };
        const s6k_antirepeat_rotate_t snap_modes[2] = { S6K_AR_ROT_NONE, S6K_AR_ROT_90 };
        for (int mi = 0; mi < 2; ++mi) {
            for (int ri = 0; ri < 3; ++ri) {
                s6k_antirepeat_desc ar3;
                s6k_antirepeat_desc_init(&ar3);
                ar3.out_w = 128u; ar3.out_h = 128u; ar3.src_w = 128u; ar3.src_h = 128u;
                ar3.rotate_mode = snap_modes[mi];
                ar3.seamless = 1u; ar3.scale = 4.0f; ar3.uv_repeat = snap_reps[ri];
                s6k_plan* p3 = NULL;
                if (s6k_plan_antirepeat(&ar3, alloc, &p3) != S6K_OK || !p3) {
                    fprintf(stderr, "[FAIL] F4b seamless mode=%d uv_repeat=%.3f rejected\n", mi, snap_reps[ri]);
                    ok = 0;
                } else {
                    const uint32_t* u3 = p3->ops[0].u.dispatch.uniform_u32;
                    if (fabsf(u32_as_f32(u3[16]) - 1.0f) > 1e-6f ||
                        fabsf(u32_as_f32(u3[14]) - 2.0f) > 1e-6f ||
                        fabsf(u32_as_f32(u3[4])  - 4.0f) > 1e-6f) {
                        fprintf(stderr, "[FAIL] F4b mode=%d uv=%.3f got rep=%.4f wp=%.4f sc=%.4f\n",
                            mi, snap_reps[ri], u32_as_f32(u3[16]), u32_as_f32(u3[14]), u32_as_f32(u3[4]));
                        ok = 0;
                    }
                    s6k_plan_free(p3);
                }
            }
        }

        /* 15b. F4b: exact IEEE-754 fmod on extreme offsets: (+2^56 mod 3 == 1, -2^56 mod 3 == 2) */
        {
            s6k_antirepeat_desc ar3;
            s6k_antirepeat_desc_init(&ar3);
            ar3.out_w = 128u; ar3.out_h = 128u; ar3.src_w = 128u; ar3.src_h = 128u;
            ar3.rotate_mode = S6K_AR_ROT_FLOW;
            ar3.seamless = 1u; ar3.uv_repeat = 3.0f; ar3.scale = 4.0f;
            ar3.tile_offset[0] = ldexpf(1.0f, 56);
            ar3.tile_offset[1] = -ldexpf(1.0f, 56);
            s6k_plan* p3 = NULL;
            if (s6k_plan_antirepeat(&ar3, alloc, &p3) != S6K_OK || !p3) {
                fprintf(stderr, "[FAIL] F4b extreme offset plan failed\n");
                ok = 0;
            } else {
                const uint32_t* u3 = p3->ops[0].u.dispatch.uniform_u32;
                if (fabsf(u32_as_f32(u3[6]) - 1.0f) > 1e-6f || fabsf(u32_as_f32(u3[7]) - 2.0f) > 1e-6f) {
                    fprintf(stderr, "[FAIL] F4b fmod(+-2^56, 3) exp (1, 2) got (%.4f, %.4f)\n",
                        u32_as_f32(u3[6]), u32_as_f32(u3[7]));
                    ok = 0;
                }
                s6k_plan_free(p3);
            }
        }

        /* 15c. Catch F4b-FINITE: has_seed_u32=1 accepts raw 0x7F800001 even if float seed is NaN;
         * non-finite tile_offset or non-finite seed (when has_seed_u32==0) rejected */
        {
            float nan_v = (float)strtod("nan", NULL);
            s6k_antirepeat_desc ar3;
            s6k_antirepeat_desc_init(&ar3);
            ar3.out_w = 128u; ar3.out_h = 128u; ar3.src_w = 128u; ar3.src_h = 128u;
            ar3.rotate_mode = S6K_AR_ROT_FREE;
            ar3.has_seed_u32 = 1u; ar3.seed_u32 = 0x7F800001u; ar3.seed = nan_v;
            s6k_plan* p3 = NULL;
            if (s6k_plan_antirepeat(&ar3, alloc, &p3) != S6K_OK || !p3 ||
                p3->ops[0].u.dispatch.uniform_u32[5] != 0x7F800001u) {
                fprintf(stderr, "[FAIL] F4b-FINITE has_seed_u32=1 with NaN float seed failed\n");
                ok = 0;
            }
            s6k_plan_free(p3);

            ar3.has_seed_u32 = 0u; p3 = NULL;
            if (s6k_plan_antirepeat(&ar3, alloc, &p3) != S6K_ERR_INVALID_ARG || p3 != NULL) ok = 0;
            s6k_plan_free(p3);

            ar3.seed = 0.0f; ar3.tile_offset[0] = nan_v; p3 = NULL;
            if (s6k_plan_antirepeat(&ar3, alloc, &p3) != S6K_ERR_INVALID_ARG || p3 != NULL) ok = 0;
            s6k_plan_free(p3);
        }

        /* 15d. F4c: Reject layer == UINT32_MAX when array_layers == 0 (prevents layer + 1u wrap to 0) */
        {
            s6k_antirepeat_desc ar3;
            s6k_antirepeat_desc_init(&ar3);
            ar3.out_w = 128u; ar3.out_h = 128u; ar3.src_w = 128u; ar3.src_h = 128u;
            ar3.rotate_mode = S6K_AR_ROT_FLOW;
            ar3.dst0.layer = UINT32_MAX; ar3.dst0.array_layers = 0u; ar3.dst0.resource_key = 1u;
            s6k_plan* p3 = NULL;
            if (s6k_plan_antirepeat(&ar3, alloc, &p3) != S6K_ERR_INVALID_ARG || p3 != NULL) {
                fprintf(stderr, "[FAIL] F4c antirepeat layer=UINT32_MAX was not rejected\n");
                ok = 0;
            }
            s6k_plan_free(p3);

            s6k_bake_gltf_desc gd3;
            memset(&gd3, 0, sizeof(gd3));
            gd3.struct_size = (uint32_t)sizeof(gd3);
            gd3.size = 128u;
            gd3.targets[0].layer = UINT32_MAX; gd3.targets[0].array_layers = 0u;
            p3 = NULL;
            if (s6k_plan_bake_gltf_pbr(pr_bp, &gd3, alloc, &p3) != S6K_ERR_INVALID_ARG || p3 != NULL) {
                fprintf(stderr, "[FAIL] F4c gltf target layer=UINT32_MAX was not rejected\n");
                ok = 0;
            }
            s6k_plan_free(p3);
        }
    }
    if (ok) printf("  [PASS] v7.1.3 Hardening (F4b NONE/90 0.25 snap + exact fmod +-2^56 mod 3, F4c UINT32_MAX layer reject)\n");

    /* 16. v7.1.4 Hardening (Kit 2 8B ping-pong fuseTarget + Trap R-1 span0==span1 fallback + 8C2 FUSE_FLAG_PBR2TEX_ONLY) */
    {
        /* 16a. 4K Mode-Q pbr-2tex BC: 0 S6K_ROLE_NTC_STATE_OUT allocations, 3 distinct fuse textures,
         * bit3 (8u) ONLY on terminal full-scale fuse (NEVER on half-scale), Stage-B VK & DX12 lower cleanly. */
        {
            s6k_bake_material_desc md4;
            memset(&md4, 0, sizeof(md4));
            md4.struct_size = (uint32_t)sizeof(md4);
            md4.size = 4096u;
            md4.output_profile = S6K_OUTPUT_PBR_2TEX;
            md4.compression = S6K_COMPRESS_BC;
            md4.generate_mips = 1u;
            md4.supports_bc = 1u;
            s6k_plan* p4 = NULL;
            if (s6k_plan_bake_material(pr_bp, &md4, alloc, &p4) != S6K_OK || !p4) {
                fprintf(stderr, "[FAIL] 16a 4K Mode-Q pbr-2tex plan failed\n");
                ok = 0;
            } else {
                uint32_t ntc_out_cnt = 0u, half_fuses = 0u, full_fuses = 0u;
                for (uint32_t ri = 0u; ri < p4->resource_count; ++ri) {
                    if (p4->resources[ri].role == S6K_ROLE_NTC_STATE_OUT) ntc_out_cnt++;
                }
                if (ntc_out_cnt != 0u) {
                    fprintf(stderr, "[FAIL] 16a expected 0 S6K_ROLE_NTC_STATE_OUT under 8B, got %u\n", ntc_out_cnt);
                    ok = 0;
                }
                for (uint32_t oi = 0u; oi < p4->op_count; ++oi) {
                    const s6k_plan_op_t* op = &p4->ops[oi];
                    if (op->kind != S6K_OP_DISPATCH || op->u.dispatch.kernel_id != S6K_KERNEL_NTC_FUSE_RESIDUAL) continue;
                    uint32_t base_id = S6K_PLAN_INVALID_RES_ID;
                    uint32_t nca_id  = S6K_PLAN_INVALID_RES_ID;
                    uint32_t out_id  = S6K_PLAN_INVALID_RES_ID;
                    for (uint32_t bi = 0u; bi < op->u.dispatch.binding_count; ++bi) {
                        const s6k_plan_binding_t* b = &op->u.dispatch.bindings[bi];
                        if (b->vk_binding == 2u) base_id = b->res_id;
                        else if (b->vk_binding == 3u) nca_id = b->res_id;
                        else if (b->vk_binding == 5u) out_id = b->res_id;
                    }
                    if (base_id == S6K_PLAN_INVALID_RES_ID || nca_id == S6K_PLAN_INVALID_RES_ID ||
                        out_id == S6K_PLAN_INVALID_RES_ID || out_id == base_id || out_id == nca_id) {
                        fprintf(stderr, "[FAIL] 16a fuse aliasing hazard: base=%u nca=%u out=%u\n", base_id, nca_id, out_id);
                        ok = 0;
                    } else {
                        s6k_plan_res_role_t r = p4->resources[out_id].role;
                        if (r != S6K_ROLE_NCA_STATE_A && r != S6K_ROLE_NCA_STATE_B) {
                            fprintf(stderr, "[FAIL] 16a fuse out role=%d expected NCA_STATE_A/B\n", (int)r);
                            ok = 0;
                        }
                    }
                    uint32_t flags = op->u.dispatch.uniform_u32[3];
                    if ((flags & 1u) != 0u) {
                        half_fuses++;
                        if ((flags & 8u) != 0u) {
                            fprintf(stderr, "[FAIL] 16a half-scale fuse unexpectedly set bit3 (flags=0x%X)\n", flags);
                            ok = 0;
                        }
                    } else {
                        full_fuses++;
                        if ((flags & 8u) != 8u) {
                            fprintf(stderr, "[FAIL] 16a pbr-2tex full-scale fuse missing bit3 (flags=0x%X)\n", flags);
                            ok = 0;
                        }
                    }
                }
                if (half_fuses != 16u || full_fuses != 16u) {
                    fprintf(stderr, "[FAIL] 16a expected 16 half + 16 full fuses at 4K, got %u/%u\n", half_fuses, full_fuses);
                    ok = 0;
                }
                /* Verify Stage-B physical lowering on BOTH VK & DX12 inserts barriers cleanly */
                s6k_physical_plan* pp_vk = NULL;
                s6k_physical_plan* pp_dx = NULL;
                if (s6k_lower_physical_plan(p4, &vk_caps, alloc, &pp_vk) != S6K_OK || !pp_vk ||
                    s6k_lower_physical_plan(p4, &dx_caps, alloc, &pp_dx) != S6K_OK || !pp_dx) {
                    fprintf(stderr, "[FAIL] 16a Stage-B lowering failed under 8B\n");
                    ok = 0;
                }
                s6k_physical_plan_free(pp_vk);
                s6k_physical_plan_free(pp_dx);
                s6k_plan_free(p4);
            }
        }

        /* 16b. Trap R-1: synthetic span0 == span1 schedule (outW=64, steps0=18, steps1=2 -> span0=88 == span1)
         * MUST fall back to S6K_ROLE_NTC_STATE_OUT for res_half while still reusing ping-pong for out_full! */
        {
            s6k_preset syn = *pr_bp;
            syn.ncap.num_levels = 2u;
            syn.ncap.level_steps[0] = 18u;
            syn.ncap.level_steps[1] = 2u;

            s6k_bake_material_desc md_eq;
            memset(&md_eq, 0, sizeof(md_eq));
            md_eq.struct_size = (uint32_t)sizeof(md_eq);
            md_eq.size = 128u;
            md_eq.bake_mode = S6K_BAKE_MODE_TILED;
            md_eq.tile_size = 64u;
            md_eq.output_profile = S6K_OUTPUT_PBR_2TEX;
            md_eq.compression = S6K_COMPRESS_UNCOMPRESSED;
            md_eq.generate_mips = 0u;
            s6k_plan* peq = NULL;
            if (s6k_plan_bake_material(&syn, &md_eq, alloc, &peq) != S6K_OK || !peq) {
                fprintf(stderr, "[FAIL] 16b Trap R-1 span0==span1 plan failed\n");
                ok = 0;
            } else {
                uint32_t ntc_out_cnt = 0u, half_used_out = 0u, full_used_pp = 0u;
                for (uint32_t ri = 0u; ri < peq->resource_count; ++ri) {
                    if (peq->resources[ri].role == S6K_ROLE_NTC_STATE_OUT) ntc_out_cnt++;
                }
                for (uint32_t oi = 0u; oi < peq->op_count; ++oi) {
                    const s6k_plan_op_t* op = &peq->ops[oi];
                    if (op->kind != S6K_OP_DISPATCH || op->u.dispatch.kernel_id != S6K_KERNEL_NTC_FUSE_RESIDUAL) continue;
                    uint32_t out_id = S6K_PLAN_INVALID_RES_ID;
                    for (uint32_t bi = 0u; bi < op->u.dispatch.binding_count; ++bi) {
                        if (op->u.dispatch.bindings[bi].vk_binding == 5u) out_id = op->u.dispatch.bindings[bi].res_id;
                    }
                    if (out_id == S6K_PLAN_INVALID_RES_ID) { ok = 0; continue; }
                    s6k_plan_res_role_t r = peq->resources[out_id].role;
                    if ((op->u.dispatch.uniform_u32[3] & 1u) != 0u) {
                        if (r == S6K_ROLE_NTC_STATE_OUT) half_used_out++;
                    } else {
                        if (r == S6K_ROLE_NCA_STATE_A || r == S6K_ROLE_NCA_STATE_B) full_used_pp++;
                    }
                }
                if (ntc_out_cnt != 1u || half_used_out != 4u || full_used_pp != 4u) {
                    fprintf(stderr, "[FAIL] 16b Trap R-1 fallback mismatch: ntc_out=%u half_out=%u full_pp=%u\n",
                        ntc_out_cnt, half_used_out, full_used_pp);
                    ok = 0;
                }
                s6k_plan_free(peq);
            }
        }

        /* 16c. Trap S-3: 8C2 bit3=8u MUST be 0 on detail-hybrid, detail-compact-1tex, pack_aux,
         * and glTF with ext/emissive; and 1 on base-only glTF full-scale fuse. */
        {
            const s6k_output_profile_t det_profs[2] = { S6K_OUTPUT_DETAIL_HYBRID, S6K_OUTPUT_DETAIL_COMPACT_1TEX };
            for (int di = 0; di < 2; ++di) {
                s6k_bake_material_desc dm;
                memset(&dm, 0, sizeof(dm));
                dm.struct_size = (uint32_t)sizeof(dm);
                dm.size = 256u;
                dm.output_profile = det_profs[di];
                dm.compression = S6K_COMPRESS_UNCOMPRESSED;
                s6k_plan* dp = NULL;
                if (s6k_plan_bake_material(pr_bp, &dm, alloc, &dp) != S6K_OK || !dp) {
                    ok = 0;
                } else {
                    for (uint32_t oi = 0u; oi < dp->op_count; ++oi) {
                        const s6k_plan_op_t* op = &dp->ops[oi];
                        if (op->kind == S6K_OP_DISPATCH &&
                            op->u.dispatch.kernel_id == S6K_KERNEL_NTC_FUSE_RESIDUAL &&
                            (op->u.dispatch.uniform_u32[3] & 8u) != 0u) {
                            fprintf(stderr, "[FAIL] 16c detail profile %d unexpectedly set bit3\n", di);
                            ok = 0;
                        }
                    }
                    s6k_plan_free(dp);
                }
            }

            /* pack_aux reads layer 2 -> bit3 MUST be 0 */
            s6k_pack_aux_desc pa;
            memset(&pa, 0, sizeof(pa));
            pa.struct_size = (uint32_t)sizeof(pa);
            pa.size = 256u;
            s6k_plan* pap = NULL;
            if (s6k_plan_pack_aux(pr_bp, &pa, alloc, &pap) != S6K_OK || !pap) {
                ok = 0;
            } else {
                for (uint32_t oi = 0u; oi < pap->op_count; ++oi) {
                    const s6k_plan_op_t* op = &pap->ops[oi];
                    if (op->kind == S6K_OP_DISPATCH &&
                        op->u.dispatch.kernel_id == S6K_KERNEL_NTC_FUSE_RESIDUAL &&
                        (op->u.dispatch.uniform_u32[3] & 8u) != 0u) {
                        fprintf(stderr, "[FAIL] 16c pack_aux unexpectedly set bit3\n");
                        ok = 0;
                    }
                }
                s6k_plan_free(pap);
            }

            /* glTF base-only (channel_mask=0) -> bit3=1 on full-scale; glTF with metallic ext -> bit3=0 everywhere */
            s6k_bake_gltf_desc gd_base;
            memset(&gd_base, 0, sizeof(gd_base));
            gd_base.struct_size = (uint32_t)sizeof(gd_base);
            gd_base.size = 256u;
            gd_base.compression = S6K_COMPRESS_UNCOMPRESSED;
            s6k_preset syn_base = *pr_bp;
            syn_base.ntcb.channel_mask = 0u;
            (void)s6k_resolve_channel_slots(0u, &syn_base.ntcb.slots);
            s6k_plan* gpb = NULL;
            if (s6k_plan_bake_gltf_pbr(&syn_base, &gd_base, alloc, &gpb) != S6K_OK || !gpb) {
                ok = 0;
            } else {
                uint32_t full_b3 = 0u;
                for (uint32_t oi = 0u; oi < gpb->op_count; ++oi) {
                    const s6k_plan_op_t* op = &gpb->ops[oi];
                    if (op->kind != S6K_OP_DISPATCH || op->u.dispatch.kernel_id != S6K_KERNEL_NTC_FUSE_RESIDUAL) continue;
                    uint32_t fl = op->u.dispatch.uniform_u32[3];
                    if ((fl & 1u) != 0u && (fl & 8u) != 0u) ok = 0;
                    if ((fl & 1u) == 0u && (fl & 8u) == 8u) full_b3++;
                }
                if (full_b3 == 0u) {
                    fprintf(stderr, "[FAIL] 16c base-only glTF missing bit3 on full-scale fuse\n");
                    ok = 0;
                }
                s6k_plan_free(gpb);
            }

            s6k_preset syn_ext = *pr_bp;
            syn_ext.ntcb.channel_mask = S6K_CHANNEL_METALLIC;
            (void)s6k_resolve_channel_slots(S6K_CHANNEL_METALLIC, &syn_ext.ntcb.slots);
            s6k_plan* gpe = NULL;
            if (s6k_plan_bake_gltf_pbr(&syn_ext, &gd_base, alloc, &gpe) != S6K_OK || !gpe) {
                ok = 0;
            } else {
                for (uint32_t oi = 0u; oi < gpe->op_count; ++oi) {
                    const s6k_plan_op_t* op = &gpe->ops[oi];
                    if (op->kind == S6K_OP_DISPATCH &&
                        op->u.dispatch.kernel_id == S6K_KERNEL_NTC_FUSE_RESIDUAL &&
                        (op->u.dispatch.uniform_u32[3] & 8u) != 0u) {
                        fprintf(stderr, "[FAIL] 16c glTF with metallic ext unexpectedly set bit3\n");
                        ok = 0;
                    }
                }
                s6k_plan_free(gpe);
            }
        }
    }
    if (ok) printf("  [PASS] v7.1.4 Hardening (8B ping-pong fuseTarget, Trap R-1 span0==span1 fallback, 8C2/Trap S-3 bit3 gates)\n");

    /* 17. v7.1.5 Hardening (Item 4 / Trap C-1: Opt-in bc7_color_alpha bit12=4096u routed to ENCODE_BCN_EXT,
     * leaving default ENCODE_BCN_PAIR untouched, + dual-struct_size s6k_encode_rgba8_desc!) */
    {
        /* 17a. pbr-2tex BC7: default bc7_color_alpha=0 -> ENCODE_BCN_PAIR (bit12=0);
         * opt-in bc7_color_alpha=1 -> ENCODE_BCN_EXT (bit12=4096u, bit5=0) + Stage-B VK/DX12 lower cleanly. */
        s6k_bake_material_desc md_ca;
        memset(&md_ca, 0, sizeof(md_ca));
        md_ca.struct_size = (uint32_t)sizeof(md_ca);
        md_ca.size = 256u;
        md_ca.output_profile = S6K_OUTPUT_PBR_2TEX;
        md_ca.compression = S6K_COMPRESS_BC;
        md_ca.generate_mips = 1u;
        md_ca.supports_bc = 1u;

        s6k_plan* p_def = NULL;
        if (s6k_plan_bake_material(pr_bp, &md_ca, alloc, &p_def) != S6K_OK || !p_def) {
            fprintf(stderr, "[FAIL] 17a default pbr-2tex plan failed\n");
            ok = 0;
        } else {
            uint32_t pair_cnt = 0u, ext_cnt = 0u;
            for (uint32_t oi = 0u; oi < p_def->op_count; ++oi) {
                const s6k_plan_op_t* op = &p_def->ops[oi];
                if (op->kind != S6K_OP_DISPATCH) continue;
                if (op->u.dispatch.kernel_id == S6K_KERNEL_ENCODE_BCN_PAIR) {
                    pair_cnt++;
                    if ((op->u.dispatch.uniform_u32[3] & 4096u) != 0u) ok = 0;
                } else if (op->u.dispatch.kernel_id == S6K_KERNEL_ENCODE_BCN_EXT) {
                    ext_cnt++;
                }
            }
            if (pair_cnt != 9u || ext_cnt != 0u) {
                fprintf(stderr, "[FAIL] 17a default expected 9 BCN_PAIR / 0 BCN_EXT, got %u/%u\n", pair_cnt, ext_cnt);
                ok = 0;
            }
            s6k_plan_free(p_def);
        }

        md_ca.bc7_color_alpha = 1u;
        s6k_plan* p_ca = NULL;
        if (s6k_plan_bake_material(pr_bp, &md_ca, alloc, &p_ca) != S6K_OK || !p_ca) {
            fprintf(stderr, "[FAIL] 17a opt-in bc7_color_alpha plan failed\n");
            ok = 0;
        } else {
            uint32_t pair_cnt = 0u, ext_cnt = 0u;
            for (uint32_t oi = 0u; oi < p_ca->op_count; ++oi) {
                const s6k_plan_op_t* op = &p_ca->ops[oi];
                if (op->kind != S6K_OP_DISPATCH) continue;
                if (op->u.dispatch.kernel_id == S6K_KERNEL_ENCODE_BCN_PAIR) {
                    pair_cnt++;
                } else if (op->u.dispatch.kernel_id == S6K_KERNEL_ENCODE_BCN_EXT) {
                    ext_cnt++;
                    uint32_t fl = op->u.dispatch.uniform_u32[3];
                    if ((fl & 4096u) != 4096u || (fl & 32u) != 0u) {
                        fprintf(stderr, "[FAIL] 17a BCN_EXT flags mismatch: 0x%X (exp bit12=1, bit5=0)\n", fl);
                        ok = 0;
                    }
                }
            }
            if (pair_cnt != 0u || ext_cnt != 9u) {
                fprintf(stderr, "[FAIL] 17a opt-in expected 0 BCN_PAIR / 9 BCN_EXT, got %u/%u\n", pair_cnt, ext_cnt);
                ok = 0;
            }
            s6k_physical_plan* pp_vk = NULL;
            s6k_physical_plan* pp_dx = NULL;
            if (s6k_lower_physical_plan(p_ca, &vk_caps, alloc, &pp_vk) != S6K_OK || !pp_vk ||
                s6k_lower_physical_plan(p_ca, &dx_caps, alloc, &pp_dx) != S6K_OK || !pp_dx) {
                fprintf(stderr, "[FAIL] 17a Stage-B lowering failed under bc7_color_alpha\n");
                ok = 0;
            }
            s6k_physical_plan_free(pp_vk);
            s6k_physical_plan_free(pp_dx);
            s6k_plan_free(p_ca);
        }

        /* 17b. s6k_plan_encode_rgba8: dual-struct_size (v7.0 prefix vs v7.1.5 bc7_color_alpha_tex0=1) */
        {
            s6k_encode_rgba8_desc ed;
            memset(&ed, 0, sizeof(ed));
            ed.struct_size = S6K_ENCODE_RGBA8_DESC_SIZE_V70;
            ed.width = 64u;
            ed.height = 64u;
            ed.is_pair = 1u;
            ed.generate_mips = 0u;
            ed.enable_mode5_tex1 = 1u;
            ed.normal_weighted_tex1 = 1u;
            ed.dst_format0 = S6K_TEX_FMT_BC7_RGBA_UNORM;
            ed.dst_format1 = S6K_TEX_FMT_BC7_RGBA_UNORM;
            ed.dst0.resource_key = 101u;
            ed.dst1.resource_key = 102u;
            ed.bc7_color_alpha_tex0 = 1u; /* MUST be ignored when struct_size == V70 prefix! */

            s6k_plan* pv70 = NULL;
            if (s6k_plan_encode_rgba8(&ed, alloc, &pv70) != S6K_OK || !pv70 ||
                pv70->op_count != 3u ||
                pv70->ops[0].u.dispatch.kernel_id != S6K_KERNEL_ENCODE_BCN_PAIR ||
                (pv70->ops[0].u.dispatch.uniform_u32[3] & 4096u) != 0u) {
                fprintf(stderr, "[FAIL] 17b legacy V70 s6k_encode_rgba8_desc did not ignore tail bc7_color_alpha_tex0\n");
                ok = 0;
            }
            s6k_plan_free(pv70);

            ed.struct_size = (uint32_t)sizeof(ed);
            s6k_plan* pv715 = NULL;
            if (s6k_plan_encode_rgba8(&ed, alloc, &pv715) != S6K_OK || !pv715 ||
                pv715->op_count != 3u ||
                pv715->ops[0].u.dispatch.kernel_id != S6K_KERNEL_ENCODE_BCN_EXT ||
                (pv715->ops[0].u.dispatch.uniform_u32[3] & 4096u) != 4096u) {
                fprintf(stderr, "[FAIL] 17b v7.1.5 s6k_encode_rgba8_desc did not route bc7_color_alpha_tex0 to BCN_EXT bit12\n");
                ok = 0;
            }
            s6k_plan_free(pv715);
        }

        /* 17c. glTF PBR: opaque bc7_color_alpha=1 sets bit12 (bit5=0); cutout opacity keeps bit5=32u (bit12=0) */
        {
            s6k_bake_gltf_desc gd_ca;
            memset(&gd_ca, 0, sizeof(gd_ca));
            gd_ca.struct_size = (uint32_t)sizeof(gd_ca);
            gd_ca.size = 128u;
            gd_ca.compression = S6K_COMPRESS_BC;
            gd_ca.supports_bc = 1u;
            gd_ca.generate_mips = 0u;
            gd_ca.bc7_color_alpha = 1u;

            s6k_plan* gp_op = NULL;
            if (s6k_plan_bake_gltf_pbr(pr_bp, &gd_ca, alloc, &gp_op) != S6K_OK || !gp_op) {
                ok = 0;
            } else {
                uint32_t found_b12 = 0u;
                for (uint32_t oi = 0u; oi < gp_op->op_count; ++oi) {
                    const s6k_plan_op_t* op = &gp_op->ops[oi];
                    if (op->kind == S6K_OP_DISPATCH && op->u.dispatch.kernel_id == S6K_KERNEL_ENCODE_BCN_EXT) {
                        uint32_t fl = op->u.dispatch.uniform_u32[3];
                        if ((fl & 4096u) == 4096u && (fl & 32u) == 0u) found_b12++;
                    }
                }
                if (found_b12 == 0u) {
                    fprintf(stderr, "[FAIL] 17c opaque glTF bc7_color_alpha=1 missing BCN_EXT bit12\n");
                    ok = 0;
                }
                s6k_plan_free(gp_op);
            }

            s6k_plan* gp_cut = NULL;
            if (s6k_plan_bake_gltf_pbr(pr_cut, &gd_ca, alloc, &gp_cut) != S6K_OK || !gp_cut) {
                ok = 0;
            } else {
                uint32_t found_b5 = 0u;
                for (uint32_t oi = 0u; oi < gp_cut->op_count; ++oi) {
                    const s6k_plan_op_t* op = &gp_cut->ops[oi];
                    if (op->kind == S6K_OP_DISPATCH && op->u.dispatch.kernel_id == S6K_KERNEL_ENCODE_BCN_EXT) {
                        uint32_t fl = op->u.dispatch.uniform_u32[3];
                        if ((fl & 32u) == 32u && (fl & 4096u) == 0u) found_b5++;
                        if ((fl & 4096u) != 0u) ok = 0;
                    }
                }
                if (found_b5 == 0u) {
                    fprintf(stderr, "[FAIL] 17c cutout glTF did not preserve bit5 tex0_mode5_alpha over bit12\n");
                    ok = 0;
                }
                s6k_plan_free(gp_cut);
            }
        }
    }
    if (ok) printf("  [PASS] v7.1.5 Hardening (Item 4 / Trap C-1: bc7_color_alpha bit12->BCN_EXT, default BCN_PAIR untouched, dual-size encode_rgba8)\n");

    s6k_preset_free(pr_bp);
    s6k_preset_free(pr_cut);
    return ok;
}

int main(int argc, char** argv) {
    const char* traces_dir = "traces";
    const char* repo_root  = "../..";
    int require_traces = 0;
    int pos_arg = 0;

    for (int i = 1; i < argc; ++i) {
        if (strcmp(argv[i], "--require-traces") == 0) {
            require_traces = 1;
        } else if (pos_arg == 0) {
            traces_dir = argv[i];
            pos_arg++;
        } else if (pos_arg == 1) {
            repo_root = argv[i];
            pos_arg++;
        }
    }

    test_alloc_stats stats;
    memset(&stats, 0, sizeof(stats));
    s6k_allocator alloc;
    alloc.struct_size = (uint32_t)sizeof(s6k_allocator);
    alloc.alloc       = tracked_alloc;
    alloc.free        = tracked_free;
    alloc.user        = &stats;

    int traces_ok = 1;
    size_t total_scenarios = 0u;
    uint32_t passed = 0u;
    uint32_t total_ops = 0u;

    char index_path[1024];
    snprintf(index_path, sizeof(index_path), "%s/index.json", traces_dir);
    jval* idx = load_json_file(index_path);
    if (!idx) {
        if (require_traces) {
            fprintf(stderr, "[FATAL] --require-traces set, but failed to open trace index: %s\n", index_path);
            return 1;
        }
        printf("=== Synth-6K v7.0 Step 1.5 Shared Planner Suite (CI Standalone Mode — %s not present) ===\n", index_path);
    } else {
        const jval* scenarios = jobj_get(idx, "scenarios");
        if (!scenarios || scenarios->kind != J_ARR || scenarios->len == 0u) {
            fprintf(stderr, "[FATAL] Trace index has no scenarios!\n");
            jval_free(idx);
            return 1;
        }
        if (require_traces) {
            const jval* env = jobj_get(idx, "environment");
            const jval* jbc = env ? jobj_get(env, "supportsBC") : NULL;
            int env_supports_bc = (jbc && jbc->kind == J_BOOL) ? jbc->b : 1;
            size_t min_scenarios = env_supports_bc ? 26u : 10u;
            if (scenarios->len < min_scenarios) {
                fprintf(stderr, "[FATAL] --require-traces: expected >= %zu scenarios (supportsBC=%d), got %zu!\n",
                    min_scenarios, env_supports_bc, scenarios->len);
                jval_free(idx);
                return 1;
            }
        }
        printf("=== Synth-6K v7.0 Step 1.5 Shared Planner Parity Suite (%zu Dawn Traces) ===\n", scenarios->len);
        total_scenarios = scenarios->len;
        for (size_t i = 0; i < scenarios->len; ++i) {
            const char* fn = jobj_get(scenarios->items[i], "file")->str;
            if (run_one_trace_scenario(traces_dir, repo_root, fn, &alloc, &total_ops)) {
                passed++;
            }
        }
        jval_free(idx);
        printf("\nStage A Trace Parity: %u / %zu scenarios PASS (%u total ops 1:1 matched)\n",
            passed, total_scenarios, total_ops);
        if (passed != total_scenarios) traces_ok = 0;
    }

    int ci_ok   = run_standalone_ci_preset_matrix(repo_root, &alloc);
    int phys_ok = run_physical_lowering_unit_tests(repo_root, &alloc);
    int v71_ok  = run_v71_hardening_regression_tests(repo_root, &alloc);

    printf("\nCustom Allocator Summary: total_allocs=%zu, peak_bytes=%zu, live_bytes=%zu, live_count=%zu\n",
        stats.total_allocs, stats.peak_bytes, stats.live_bytes, stats.live_count);

    if (!traces_ok || !ci_ok || !phys_ok || !v71_ok || stats.live_bytes != 0u || stats.live_count != 0u) {
        fprintf(stderr, "\n[FAILED] s6k_planner_parity failed!\n");
        return 1;
    }

    if (total_scenarios > 0u) {
        printf("\n[ALL PASS] %zu/%zu Dawn Stage-A traces + CI matrix + VK/DX12 Stage-B physical lowering + 0 B leaks!\n",
            total_scenarios, total_scenarios);
    } else {
        printf("\n[ALL PASS] CI Standalone Stage-A/B planner parity + VK/DX12 physical lowering + 0 B leaks!\n");
    }
    return 0;
}
