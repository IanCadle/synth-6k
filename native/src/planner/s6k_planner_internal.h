/*
 * Synth-6K v7.0 Native SDK — Planner Internal Utilities (native/src/planner/s6k_planner_internal.h)
 * Private header shared between s6k_planner_logical.c and s6k_planner_physical.c.
 */

#ifndef S6K_PLANNER_INTERNAL_H
#define S6K_PLANNER_INTERNAL_H

#include "synth6k/s6k_planner.h"
#include <math.h>
#include <stdlib.h>
#include <string.h>

static inline void* s6k_default_alloc(void* user, size_t size, size_t align) {
    (void)user;
    (void)align;
    return malloc(size > 0u ? size : 1u);
}

static inline void s6k_default_free(void* user, void* ptr, size_t size) {
    (void)user;
    (void)size;
    free(ptr);
}

static inline s6k_status s6k_resolve_allocator(
    const s6k_allocator* in_alloc,
    s6k_allocator*       out_alloc
) {
    if (!in_alloc) {
        out_alloc->struct_size = (uint32_t)sizeof(s6k_allocator);
        out_alloc->alloc       = s6k_default_alloc;
        out_alloc->free        = s6k_default_free;
        out_alloc->user        = NULL;
        return S6K_OK;
    }
    if (in_alloc->struct_size != (uint32_t)sizeof(s6k_allocator) ||
        !in_alloc->alloc || !in_alloc->free) {
        return S6K_ERR_INVALID_ARG;
    }
    *out_alloc = *in_alloc;
    return S6K_OK;
}

static inline void* s6k_mem_alloc(const s6k_allocator* a, size_t size, size_t align) {
    if (size == 0u) return NULL;
    return a->alloc(a->user, size, align);
}

static inline void* s6k_mem_calloc(const s6k_allocator* a, size_t count, size_t elem_size, size_t align) {
    if (count == 0u || elem_size == 0u) return NULL;
    if (count > ((size_t)-1) / elem_size) return NULL;
    size_t total = count * elem_size;
    void* p = a->alloc(a->user, total, align);
    if (p) memset(p, 0, total);
    return p;
}

static inline void s6k_mem_free(const s6k_allocator* a, void* ptr, size_t size) {
    if (ptr) a->free(a->user, ptr, size);
}

static inline uint32_t s6k_is_pow2_u32(uint32_t v) {
    return (v != 0u) && ((v & (v - 1u)) == 0u);
}

static inline uint32_t s6k_log2_u32(uint32_t v) {
    uint32_t r = 0u;
    while (v > 1u) {
        v >>= 1u;
        r++;
    }
    return r;
}

static inline uint32_t s6k_ceil_div_u32(uint32_t a, uint32_t b) {
    return (a + b - 1u) / b;
}

static inline uint32_t s6k_align_up_u32(uint32_t v, uint32_t align) {
    if (align <= 1u) return v;
    return ((v + align - 1u) / align) * align;
}

static inline uint64_t s6k_align_up_u64(uint64_t v, uint64_t align) {
    if (align <= 1u) return v;
    return ((v + align - 1u) / align) * align;
}

static inline uint32_t s6k_max_u32(uint32_t a, uint32_t b) {
    return a > b ? a : b;
}

static inline uint32_t s6k_min_u32(uint32_t a, uint32_t b) {
    return a < b ? a : b;
}

static inline int32_t s6k_max_i32(int32_t a, int32_t b) {
    return a > b ? a : b;
}

static inline int32_t s6k_min_i32(int32_t a, int32_t b) {
    return a < b ? a : b;
}

static inline uint32_t s6k_f32_to_u32(float f) {
    uint32_t u = 0u;
    if (f == 0.0f) f = 0.0f; /* Canonicalize -0.0f to +0.0f */
    memcpy(&u, &f, sizeof(uint32_t));
    return u;
}

static inline uint32_t s6k_i32_to_u32(int32_t v) {
    uint32_t u = 0u;
    memcpy(&u, &v, sizeof(uint32_t));
    return u;
}

static inline int s6k_fmt_is_bc(s6k_tex_format_t f) {
    return f == S6K_TEX_FMT_BC5_RG_UNORM ||
           f == S6K_TEX_FMT_BC7_RGBA_UNORM ||
           f == S6K_TEX_FMT_BC7_RGBA_SRGB;
}

static inline int s6k_fmt_is_astc(s6k_tex_format_t f) {
    return f == S6K_TEX_FMT_ASTC_4X4_UNORM ||
           f == S6K_TEX_FMT_ASTC_4X4_SRGB;
}

static inline int s6k_fmt_is_compressed(s6k_tex_format_t f) {
    return s6k_fmt_is_bc(f) || s6k_fmt_is_astc(f);
}

#endif /* S6K_PLANNER_INTERNAL_H */
