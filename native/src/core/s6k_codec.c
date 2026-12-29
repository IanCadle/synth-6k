/*
 * Synth-6K v7.1 Native SDK — Core S6K2 Binary Container & Entropy Decoder
 * (native/src/core/s6k_codec.c)
 *
 * Pure C11, zero external dependencies, thread-safe (zero mutable globals).
 * Bit-exact parity with src/s6k-codec.js:
 *   - 64-byte "S6K2" header + Castagnoli CRC32C + strict upfront directory checks
 *   - RAW_F32, F16_DELTA_TRANSPOSE, ABAC32_F16 (CORE, HARM, ATOM, MPDE, OT3P)
 *   - ABAC32_NCAP (v3.1/v4.0 legacy & v5.0 extended, 6-harmonic, 12-ch PBR)
 *   - RANS_NTCB (v6.0 4-way interleaved 2D-MED + M=4096 rANS32, plus v7.1 RAW/LZ4 & parallel decode)
 *   - MESO_TILE (v7.1 optional dual-scale RGBA8 meso tile, RAW or LZ4 block)
 *   - IEEE-754 binary64 (double) intermediates cast once to binary32 (float) on store
 *   - Zero output-sized allocations before preflight passes; zero bytes leaked on any error
 */

#if !defined(_WIN32) && !defined(_POSIX_C_SOURCE)
  #define _POSIX_C_SOURCE 200809L
#endif

#include "synth6k/synth6k.h"

#include <math.h>
#include <stddef.h>
#include <stdlib.h>
#include <string.h>

#if defined(_WIN32)
  #ifndef WIN32_LEAN_AND_MEAN
    #define WIN32_LEAN_AND_MEAN
  #endif
  #include <windows.h>
#else
  #include <pthread.h>
  #include <unistd.h>
#endif

#define S6K_TWO_PI 6.283185307179586476925286766559

/* =========================================================================
 * Allocator Helpers
 * ========================================================================= */
static void* s6k_default_alloc(void* user, size_t size, size_t align) {
    (void)user;
    (void)align;
    return malloc(size);
}

static void s6k_default_free(void* user, void* ptr, size_t size) {
    (void)user;
    (void)size;
    free(ptr);
}

static s6k_status s6k_resolve_allocator(const s6k_allocator* in_alloc, s6k_allocator* out_alloc) {
    if (!in_alloc) {
        out_alloc->struct_size = (uint32_t)sizeof(s6k_allocator);
        out_alloc->alloc = s6k_default_alloc;
        out_alloc->free = s6k_default_free;
        out_alloc->user = NULL;
        return S6K_OK;
    }
    if (in_alloc->struct_size != sizeof(s6k_allocator) || !in_alloc->alloc || !in_alloc->free) {
        return S6K_ERR_INVALID_ARG;
    }
    *out_alloc = *in_alloc;
    return S6K_OK;
}

static void* s6k_mem_alloc(const s6k_allocator* a, size_t size, size_t align) {
    if (size == 0) {
        return NULL;
    }
    return a->alloc(a->user, size, align);
}

static void s6k_mem_free(const s6k_allocator* a, void* ptr, size_t size) {
    if (ptr && size > 0) {
        a->free(a->user, ptr, size);
    }
}

/* =========================================================================
 * Little-Endian & IEEE-754 Binary16 / Binary32 Helpers
 * ========================================================================= */
static uint16_t s6k_rd_u16(const uint8_t* p) {
    return (uint16_t)((uint16_t)p[0] | ((uint16_t)p[1] << 8));
}

static uint32_t s6k_rd_u32(const uint8_t* p) {
    return ((uint32_t)p[0])
         | ((uint32_t)p[1] << 8)
         | ((uint32_t)p[2] << 16)
         | ((uint32_t)p[3] << 24);
}

static float s6k_rd_f32(const uint8_t* p) {
    uint32_t bits = s6k_rd_u32(p);
    float f = 0.0f;
    memcpy(&f, &bits, sizeof(float));
    return f;
}

static float s6k_f16_to_f32(uint16_t h) {
    uint32_t s = ((uint32_t)(h & 0x8000u)) << 16;
    uint32_t e = ((uint32_t)(h >> 10)) & 0x1Fu;
    uint32_t m = (uint32_t)(h & 0x03FFu);
    uint32_t bits = 0u;
    if (e == 0u) {
        if (m == 0u) {
            bits = s;
        } else {
            uint32_t mm = m;
            int32_t ee = -14;
            while ((mm & 0x0400u) == 0u) {
                mm <<= 1;
                ee--;
            }
            bits = s | ((uint32_t)(ee + 127) << 23) | ((mm & 0x03FFu) << 13);
        }
    } else if (e == 31u) {
        bits = s | 0x7F800000u | (m << 13);
    } else {
        bits = s | ((e + 112u) << 23) | (m << 13);
    }
    float f = 0.0f;
    memcpy(&f, &bits, sizeof(float));
    return f;
}

/* Matches JS `val || 0` (converts -0.0f to +0.0f) */
static float s6k_f32_or_zero(float v) {
    return (v == 0.0f) ? 0.0f : v;
}

/* =========================================================================
 * Status Name & JS Error Code Mapping
 * ========================================================================= */
const char* s6k_status_name(s6k_status status) {
    switch (status) {
        case S6K_OK:                                  return "S6K_OK";
        case S6K_ERR_INVALID_ARG:                     return "S6K_ERR_INVALID_ARG";
        case S6K_ERR_UNSUPPORTED_LEGACY_CORE:         return "S6K_ERR_UNSUPPORTED_LEGACY_CORE";
        case S6K_ERR_FEATURE_NOT_ENABLED:             return "S6K_ERR_FEATURE_NOT_ENABLED";
        case S6K_ERR_DESCRIPTOR_HEAP_EXHAUSTED:       return "S6K_ERR_DESCRIPTOR_HEAP_EXHAUSTED";
        case S6K_ERR_OUT_OF_HOST_MEMORY:              return "S6K_ERR_OUT_OF_HOST_MEMORY";
        case S6K_ERR_OUT_OF_DEVICE_MEMORY:            return "S6K_ERR_OUT_OF_DEVICE_MEMORY";
        case S6K_ERR_DEVICE_LOST:                     return "S6K_ERR_DEVICE_LOST";
        case S6K_ERR_API_FAILURE:                     return "S6K_ERR_API_FAILURE";
        case S6K_ERR_ABI_MISMATCH:                    return "S6K_ERR_ABI_MISMATCH";
        case S6K_ERR_TIMEOUT:                         return "S6K_ERR_TIMEOUT";
        case S6K_ERR_FORMAT_BAD_MAGIC:                return "S6K_ERR_FORMAT_BAD_MAGIC";
        case S6K_ERR_FORMAT_CRC_MISMATCH:             return "S6K_ERR_FORMAT_CRC_MISMATCH";
        case S6K_ERR_FORMAT_DUPLICATE_SECTION:        return "S6K_ERR_FORMAT_DUPLICATE_SECTION";
        case S6K_ERR_FORMAT_F16_LENGTH_MISMATCH:      return "S6K_ERR_FORMAT_F16_LENGTH_MISMATCH";
        case S6K_ERR_FORMAT_FILE_TOO_LARGE:           return "S6K_ERR_FORMAT_FILE_TOO_LARGE";
        case S6K_ERR_FORMAT_INVALID_ABAC_LEN:         return "S6K_ERR_FORMAT_INVALID_ABAC_LEN";
        case S6K_ERR_FORMAT_INVALID_ABAC_SEGMENTS:    return "S6K_ERR_FORMAT_INVALID_ABAC_SEGMENTS";
        case S6K_ERR_FORMAT_INVALID_CHANNEL_MASK:     return "S6K_ERR_FORMAT_INVALID_CHANNEL_MASK";
        case S6K_ERR_FORMAT_INVALID_CORE_WORDS:       return "S6K_ERR_FORMAT_INVALID_CORE_WORDS";
        case S6K_ERR_FORMAT_INVALID_HEADER:           return "S6K_ERR_FORMAT_INVALID_HEADER";
        case S6K_ERR_FORMAT_INVALID_INPUT:            return "S6K_ERR_FORMAT_INVALID_INPUT";
        case S6K_ERR_FORMAT_INVALID_NCAP_DIMS:        return "S6K_ERR_FORMAT_INVALID_NCAP_DIMS";
        case S6K_ERR_FORMAT_INVALID_NCAP_FLAGS:       return "S6K_ERR_FORMAT_INVALID_NCAP_FLAGS";
        case S6K_ERR_FORMAT_INVALID_NTCB_BITS:        return "S6K_ERR_FORMAT_INVALID_NTCB_BITS";
        case S6K_ERR_FORMAT_INVALID_NTCB_CONFIG:      return "S6K_ERR_FORMAT_INVALID_NTCB_CONFIG";
        case S6K_ERR_FORMAT_INVALID_NTCB_DIMS:        return "S6K_ERR_FORMAT_INVALID_NTCB_DIMS";
        case S6K_ERR_FORMAT_INVALID_NTCB_FLAGS:       return "S6K_ERR_FORMAT_INVALID_NTCB_FLAGS";
        case S6K_ERR_FORMAT_INVALID_PROFILE:          return "S6K_ERR_FORMAT_INVALID_PROFILE";
        case S6K_ERR_FORMAT_INVALID_RANS_BITS:        return "S6K_ERR_FORMAT_INVALID_RANS_BITS";
        case S6K_ERR_FORMAT_INVALID_RANS_DIMS:        return "S6K_ERR_FORMAT_INVALID_RANS_DIMS";
        case S6K_ERR_FORMAT_INVALID_RANS_DST:         return "S6K_ERR_FORMAT_INVALID_RANS_DST";
        case S6K_ERR_FORMAT_INVALID_RANS_MODE:        return "S6K_ERR_FORMAT_INVALID_RANS_MODE";
        case S6K_ERR_FORMAT_INVALID_RANS_STATE:       return "S6K_ERR_FORMAT_INVALID_RANS_STATE";
        case S6K_ERR_FORMAT_INVALID_RANS_STREAM:      return "S6K_ERR_FORMAT_INVALID_RANS_STREAM";
        case S6K_ERR_FORMAT_INVALID_RANS_SUM:         return "S6K_ERR_FORMAT_INVALID_RANS_SUM";
        case S6K_ERR_FORMAT_INVALID_RANS_SYMBOL:      return "S6K_ERR_FORMAT_INVALID_RANS_SYMBOL";
        case S6K_ERR_FORMAT_INVALID_RANS_TABLE:       return "S6K_ERR_FORMAT_INVALID_RANS_TABLE";
        case S6K_ERR_FORMAT_INVALID_RANS_TERMINAL:    return "S6K_ERR_FORMAT_INVALID_RANS_TERMINAL";
        case S6K_ERR_FORMAT_INVALID_SECTION_CODEC:    return "S6K_ERR_FORMAT_INVALID_SECTION_CODEC";
        case S6K_ERR_FORMAT_INVALID_SECTION_COUNT:    return "S6K_ERR_FORMAT_INVALID_SECTION_COUNT";
        case S6K_ERR_FORMAT_INVALID_SECTION_LENGTH:   return "S6K_ERR_FORMAT_INVALID_SECTION_LENGTH";
        case S6K_ERR_FORMAT_INVALID_SECTION_WORDS:    return "S6K_ERR_FORMAT_INVALID_SECTION_WORDS";
        case S6K_ERR_FORMAT_MISSING_CORE:             return "S6K_ERR_FORMAT_MISSING_CORE";
        case S6K_ERR_FORMAT_NON_FINITE_FLOAT:         return "S6K_ERR_FORMAT_NON_FINITE_FLOAT";
        case S6K_ERR_FORMAT_NTCB_LENGTH_MISMATCH:     return "S6K_ERR_FORMAT_NTCB_LENGTH_MISMATCH";
        case S6K_ERR_FORMAT_RANS_LENGTH_MISMATCH:     return "S6K_ERR_FORMAT_RANS_LENGTH_MISMATCH";
        case S6K_ERR_FORMAT_RAW_F32_LENGTH_MISMATCH:  return "S6K_ERR_FORMAT_RAW_F32_LENGTH_MISMATCH";
        case S6K_ERR_FORMAT_SECTION_OUT_OF_BOUNDS:    return "S6K_ERR_FORMAT_SECTION_OUT_OF_BOUNDS";
        case S6K_ERR_FORMAT_SIZE_MISMATCH:            return "S6K_ERR_FORMAT_SIZE_MISMATCH";
        case S6K_ERR_FORMAT_TRUNCATED_ABAC32:         return "S6K_ERR_FORMAT_TRUNCATED_ABAC32";
        case S6K_ERR_FORMAT_TRUNCATED_DIRECTORY:      return "S6K_ERR_FORMAT_TRUNCATED_DIRECTORY";
        case S6K_ERR_FORMAT_TRUNCATED_HEADER:         return "S6K_ERR_FORMAT_TRUNCATED_HEADER";
        case S6K_ERR_FORMAT_TRUNCATED_NCAP:           return "S6K_ERR_FORMAT_TRUNCATED_NCAP";
        case S6K_ERR_FORMAT_TRUNCATED_NTCB:           return "S6K_ERR_FORMAT_TRUNCATED_NTCB";
        case S6K_ERR_FORMAT_TRUNCATED_RANS_STREAM:    return "S6K_ERR_FORMAT_TRUNCATED_RANS_STREAM";
        case S6K_ERR_FORMAT_TRUNCATED_RANS_TABLE:     return "S6K_ERR_FORMAT_TRUNCATED_RANS_TABLE";
        case S6K_ERR_FORMAT_UNKNOWN_SECTION:          return "S6K_ERR_FORMAT_UNKNOWN_SECTION";
        case S6K_ERR_FORMAT_UNSUPPORTED_CODEC:        return "S6K_ERR_FORMAT_UNSUPPORTED_CODEC";
        case S6K_ERR_FORMAT_UNSUPPORTED_NTCB_VERSION: return "S6K_ERR_FORMAT_UNSUPPORTED_NTCB_VERSION";
        case S6K_ERR_FORMAT_UNSUPPORTED_VERSION:      return "S6K_ERR_FORMAT_UNSUPPORTED_VERSION";
        case S6K_ERR_FORMAT_INVALID_LZ4_STREAM:       return "S6K_ERR_FORMAT_INVALID_LZ4_STREAM";
        case S6K_ERR_FORMAT_TRUNCATED_MESO:           return "S6K_ERR_FORMAT_TRUNCATED_MESO";
        case S6K_ERR_FORMAT_INVALID_MESO_HEADER:      return "S6K_ERR_FORMAT_INVALID_MESO_HEADER";
        case S6K_ERR_FORMAT_INVALID_MESO_DIMS:        return "S6K_ERR_FORMAT_INVALID_MESO_DIMS";
        case S6K_ERR_FORMAT_MESO_LENGTH_MISMATCH:     return "S6K_ERR_FORMAT_MESO_LENGTH_MISMATCH";
        default:                                      return "S6K_ERR_UNKNOWN";
    }
}

const char* s6k_status_js_code(s6k_status status) {
    switch (status) {
        case S6K_OK:                                  return "OK";
        case S6K_ERR_FORMAT_BAD_MAGIC:                return "BAD_MAGIC";
        case S6K_ERR_FORMAT_CRC_MISMATCH:             return "CRC_MISMATCH";
        case S6K_ERR_FORMAT_DUPLICATE_SECTION:        return "DUPLICATE_SECTION";
        case S6K_ERR_FORMAT_F16_LENGTH_MISMATCH:      return "F16_LENGTH_MISMATCH";
        case S6K_ERR_FORMAT_FILE_TOO_LARGE:           return "FILE_TOO_LARGE";
        case S6K_ERR_FORMAT_INVALID_ABAC_LEN:         return "INVALID_ABAC_LEN";
        case S6K_ERR_FORMAT_INVALID_ABAC_SEGMENTS:    return "INVALID_ABAC_SEGMENTS";
        case S6K_ERR_FORMAT_INVALID_CHANNEL_MASK:     return "INVALID_CHANNEL_MASK";
        case S6K_ERR_FORMAT_INVALID_CORE_WORDS:       return "INVALID_CORE_WORDS";
        case S6K_ERR_FORMAT_INVALID_HEADER:           return "INVALID_HEADER";
        case S6K_ERR_FORMAT_INVALID_INPUT:            return "INVALID_INPUT";
        case S6K_ERR_FORMAT_INVALID_NCAP_DIMS:        return "INVALID_NCAP_DIMS";
        case S6K_ERR_FORMAT_INVALID_NCAP_FLAGS:       return "INVALID_NCAP_FLAGS";
        case S6K_ERR_FORMAT_INVALID_NTCB_BITS:        return "INVALID_NTCB_BITS";
        case S6K_ERR_FORMAT_INVALID_NTCB_CONFIG:      return "INVALID_NTCB_CONFIG";
        case S6K_ERR_FORMAT_INVALID_NTCB_DIMS:        return "INVALID_NTCB_DIMS";
        case S6K_ERR_FORMAT_INVALID_NTCB_FLAGS:       return "INVALID_NTCB_FLAGS";
        case S6K_ERR_FORMAT_INVALID_PROFILE:          return "INVALID_PROFILE";
        case S6K_ERR_FORMAT_INVALID_RANS_BITS:        return "INVALID_RANS_BITS";
        case S6K_ERR_FORMAT_INVALID_RANS_DIMS:        return "INVALID_RANS_DIMS";
        case S6K_ERR_FORMAT_INVALID_RANS_DST:         return "INVALID_RANS_DST";
        case S6K_ERR_FORMAT_INVALID_RANS_MODE:        return "INVALID_RANS_MODE";
        case S6K_ERR_FORMAT_INVALID_RANS_STATE:       return "INVALID_RANS_STATE";
        case S6K_ERR_FORMAT_INVALID_RANS_STREAM:      return "INVALID_RANS_STREAM";
        case S6K_ERR_FORMAT_INVALID_RANS_SUM:         return "INVALID_RANS_SUM";
        case S6K_ERR_FORMAT_INVALID_RANS_SYMBOL:      return "INVALID_RANS_SYMBOL";
        case S6K_ERR_FORMAT_INVALID_RANS_TABLE:       return "INVALID_RANS_TABLE";
        case S6K_ERR_FORMAT_INVALID_RANS_TERMINAL:    return "INVALID_RANS_TERMINAL";
        case S6K_ERR_FORMAT_INVALID_SECTION_CODEC:    return "INVALID_SECTION_CODEC";
        case S6K_ERR_FORMAT_INVALID_SECTION_COUNT:    return "INVALID_SECTION_COUNT";
        case S6K_ERR_FORMAT_INVALID_SECTION_LENGTH:   return "INVALID_SECTION_LENGTH";
        case S6K_ERR_FORMAT_INVALID_SECTION_WORDS:    return "INVALID_SECTION_WORDS";
        case S6K_ERR_FORMAT_MISSING_CORE:             return "MISSING_CORE";
        case S6K_ERR_FORMAT_NON_FINITE_FLOAT:         return "NON_FINITE_FLOAT";
        case S6K_ERR_FORMAT_NTCB_LENGTH_MISMATCH:     return "NTCB_LENGTH_MISMATCH";
        case S6K_ERR_FORMAT_RANS_LENGTH_MISMATCH:     return "RANS_LENGTH_MISMATCH";
        case S6K_ERR_FORMAT_RAW_F32_LENGTH_MISMATCH:  return "RAW_F32_LENGTH_MISMATCH";
        case S6K_ERR_FORMAT_SECTION_OUT_OF_BOUNDS:    return "SECTION_OUT_OF_BOUNDS";
        case S6K_ERR_FORMAT_SIZE_MISMATCH:            return "SIZE_MISMATCH";
        case S6K_ERR_FORMAT_TRUNCATED_ABAC32:         return "TRUNCATED_ABAC32";
        case S6K_ERR_FORMAT_TRUNCATED_DIRECTORY:      return "TRUNCATED_DIRECTORY";
        case S6K_ERR_FORMAT_TRUNCATED_HEADER:         return "TRUNCATED_HEADER";
        case S6K_ERR_FORMAT_TRUNCATED_NCAP:           return "TRUNCATED_NCAP";
        case S6K_ERR_FORMAT_TRUNCATED_NTCB:           return "TRUNCATED_NTCB";
        case S6K_ERR_FORMAT_TRUNCATED_RANS_STREAM:    return "TRUNCATED_RANS_STREAM";
        case S6K_ERR_FORMAT_TRUNCATED_RANS_TABLE:     return "TRUNCATED_RANS_TABLE";
        case S6K_ERR_FORMAT_UNKNOWN_SECTION:          return "UNKNOWN_SECTION";
        case S6K_ERR_FORMAT_UNSUPPORTED_CODEC:        return "UNSUPPORTED_CODEC";
        case S6K_ERR_FORMAT_UNSUPPORTED_NTCB_VERSION: return "UNSUPPORTED_NTCB_VERSION";
        case S6K_ERR_FORMAT_UNSUPPORTED_VERSION:      return "UNSUPPORTED_VERSION";
        case S6K_ERR_FORMAT_INVALID_LZ4_STREAM:       return "INVALID_LZ4_STREAM";
        case S6K_ERR_FORMAT_TRUNCATED_MESO:           return "TRUNCATED_MESO";
        case S6K_ERR_FORMAT_INVALID_MESO_HEADER:      return "INVALID_MESO_HEADER";
        case S6K_ERR_FORMAT_INVALID_MESO_DIMS:        return "INVALID_MESO_DIMS";
        case S6K_ERR_FORMAT_MESO_LENGTH_MISMATCH:     return "MESO_LENGTH_MISMATCH";
        default:                                      return s6k_status_name(status);
    }
}

/* =========================================================================
 * Extended Channel Mask & g2 Slot Resolver
 * ========================================================================= */
s6k_status s6k_resolve_channel_slots(uint32_t channel_mask, s6k_channel_slots* out_slots) {
    if (!out_slots) {
        return S6K_ERR_INVALID_ARG;
    }
    if ((channel_mask & ~0x3Fu) != 0u) {
        return S6K_ERR_FORMAT_INVALID_CHANNEL_MASK;
    }
    if ((channel_mask & S6K_CHANNEL_EMISSIVE_RAMP) && (channel_mask & S6K_CHANNEL_EMISSIVE_RGB)) {
        return S6K_ERR_FORMAT_INVALID_CHANNEL_MASK;
    }

    int8_t next = 0;
    s6k_channel_slots s;
    s.channel_mask = (uint8_t)channel_mask;
    s.metallic_slot  = (channel_mask & S6K_CHANNEL_METALLIC)  ? next++ : (int8_t)-1;
    s.thickness_slot = (channel_mask & S6K_CHANNEL_THICKNESS) ? next++ : (int8_t)-1;
    s.opacity_slot   = (channel_mask & S6K_CHANNEL_OPACITY)   ? next++ : (int8_t)-1;

    s.emissive_slot = (int8_t)-1;
    s.emissive_mode = (uint8_t)S6K_EMISSIVE_NONE;
    if (channel_mask & S6K_CHANNEL_EMISSIVE_RAMP) {
        s.emissive_slot = next;
        next = (int8_t)(next + 1);
        s.emissive_mode = (uint8_t)S6K_EMISSIVE_RAMP4;
    } else if (channel_mask & S6K_CHANNEL_EMISSIVE_RGB) {
        s.emissive_slot = next;
        next = (int8_t)(next + 3);
        s.emissive_mode = (uint8_t)S6K_EMISSIVE_RGB_YCOCG;
    }

    s.aniso_slot = (int8_t)-1;
    if (channel_mask & S6K_CHANNEL_ANISOTROPY) {
        s.aniso_slot = next;
        next = (int8_t)(next + 2);
    }

    if (next > 4) {
        return S6K_ERR_FORMAT_INVALID_CHANNEL_MASK;
    }
    s.ext_count = (uint8_t)next;
    *out_slots = s;
    return S6K_OK;
}

/* =========================================================================
 * ABAC32 Byte-Plane Decoder (Codec 2) & F16 Delta-Transpose (Codec 1)
 * ========================================================================= */
typedef struct s6k_abac_state {
    const uint8_t* packed;
    size_t         plen;
    size_t         at;
    uint32_t       pad_bytes;
    uint32_t       lo;
    uint32_t       hi;
    uint32_t       x;
} s6k_abac_state;

static s6k_status s6k_abac_init(s6k_abac_state* st, const uint8_t* packed, size_t plen) {
    if (plen < 4u) {
        return S6K_ERR_FORMAT_TRUNCATED_ABAC32;
    }
    st->packed = packed;
    st->plen = plen;
    st->at = 4u;
    st->pad_bytes = 0u;
    st->lo = 0u;
    st->hi = 0xFFFFFFFFu;
    st->x = ((uint32_t)packed[0] << 24)
          | ((uint32_t)packed[1] << 16)
          | ((uint32_t)packed[2] << 8)
          | ((uint32_t)packed[3]);
    return S6K_OK;
}

static s6k_status s6k_abac_dec_bit(s6k_abac_state* st, uint32_t* prob, uint32_t* cnt, uint32_t* out_bit) {
    uint32_t p = *prob;
    uint32_t c = *cnt;
    uint32_t r = st->hi - st->lo;
    uint32_t mid = st->lo + ((r >> 16) * p) + (((r & 0xFFFFu) * p) >> 16);
    uint32_t b = (st->x <= mid) ? 1u : 0u;
    if (b) {
        st->hi = mid;
    } else {
        st->lo = mid + 1u;
    }
    while (((st->lo ^ st->hi) >> 24) == 0u) {
        uint8_t nb = 0u;
        if (st->at < st->plen) {
            nb = st->packed[st->at++];
        } else if (++st->pad_bytes > 4u) {
            return S6K_ERR_FORMAT_TRUNCATED_ABAC32;
        }
        st->x = (st->x << 8) | (uint32_t)nb;
        st->lo <<= 8;
        st->hi = (st->hi << 8) | 0xFFu;
    }

    /* Arithmetic floor division without left-shifting negative signed integers */
    int32_t diff = ((int32_t)(65535u * b) - (int32_t)p) * 2;
    int32_t den  = (int32_t)c * 2 + 3;
    int32_t step = (diff >= 0) ? (diff / den) : ((diff - den + 1) / den);
    int32_t np   = (int32_t)p + step;
    if (np > 65000) np = 65000;
    else if (np < 536) np = 536;
    *prob = (uint32_t)np;
    if (c < 48u) {
        *cnt = c + 1u;
    }
    *out_bit = b;
    return S6K_OK;
}

static s6k_status s6k_abac32_decode_bytes(const uint8_t* packed, size_t plen, uint8_t* out, size_t raw_len) {
    if (raw_len > S6K_LIMIT_MAX_ABAC_RAW_BYTES) {
        return S6K_ERR_FORMAT_INVALID_ABAC_LEN;
    }
    s6k_abac_state st;
    s6k_status rc = s6k_abac_init(&st, packed, plen);
    if (rc != S6K_OK) {
        return rc;
    }
    if (raw_len == 0u) {
        return S6K_OK;
    }

    uint32_t prob_z[16];
    uint32_t cnt_z[16];
    uint32_t prob_hi[256];
    uint32_t cnt_hi[256];
    uint32_t prob_lo[256];
    uint32_t cnt_lo[256];

    for (size_t i = 0; i < 16; ++i) {
        prob_z[i] = 32768u;
        cnt_z[i] = 0u;
    }
    for (size_t i = 0; i < 256; ++i) {
        prob_hi[i] = 32768u;
        cnt_hi[i] = 0u;
        prob_lo[i] = 32768u;
        cnt_lo[i] = 0u;
    }

    size_t half = raw_len >> 1;
    uint32_t z_run = 0u;
    for (size_t i = 0; i < raw_len; ++i) {
        uint32_t plane = (i < half) ? 0u : 1u;
        uint32_t z_idx = (plane << 3) | (z_run < 7u ? z_run : 7u);
        uint32_t is_zero = 0u;
        rc = s6k_abac_dec_bit(&st, &prob_z[z_idx], &cnt_z[z_idx], &is_zero);
        if (rc != S6K_OK) {
            return rc;
        }
        if (is_zero) {
            out[i] = 0u;
            z_run++;
            continue;
        }
        z_run = 0u;
        uint32_t* p_tree = (plane == 0u) ? prob_hi : prob_lo;
        uint32_t* c_tree = (plane == 0u) ? cnt_hi : cnt_lo;
        uint32_t node = 1u;
        for (int bit = 7; bit >= 0; --bit) {
            uint32_t b = 0u;
            rc = s6k_abac_dec_bit(&st, &p_tree[node], &c_tree[node], &b);
            if (rc != S6K_OK) {
                return rc;
            }
            node = (node << 1) | b;
        }
        out[i] = (uint8_t)(node & 0xFFu);
    }
    return S6K_OK;
}

static s6k_status s6k_decode_f16_plane(const uint8_t* plane, size_t plane_len, uint32_t words, int is_core, float* out_f32) {
    if (words > S6K_LIMIT_MAX_F32_SECTION_WORDS || plane_len != (size_t)words * 2u) {
        return S6K_ERR_FORMAT_F16_LENGTH_MISMATCH;
    }
    uint16_t u16[S6K_LIMIT_MAX_F32_SECTION_WORDS];
    for (uint32_t i = 0; i < words; ++i) {
        u16[i] = (uint16_t)(((uint16_t)plane[i] << 8) | (uint16_t)plane[words + i]);
    }
    /* Inverse monotone OT-knot delta on CORE (14 curves x 48 knots starting at 1456) */
    if (is_core && words >= 1792u + 336u) {
        for (uint32_t t = 0; t < 14u; ++t) {
            uint32_t base = 1456u + t * 48u;
            for (uint32_t k = 1u; k < 48u; ++k) {
                u16[base + k] = (uint16_t)((u16[base + k] + u16[base + k - 1u]) & 0xFFFFu);
            }
        }
    }
    for (uint32_t i = 0; i < words; ++i) {
        float v = s6k_f16_to_f32(u16[i]);
        if (!isfinite(v)) {
            return S6K_ERR_FORMAT_NON_FINITE_FLOAT;
        }
        out_f32[i] = v;
    }
    if (is_core && words == S6K_CORE_WORDS && fabs((double)out_f32[0] - 6002.0) <= 16.0) {
        out_f32[0] = 6002.0f;
    }
    return S6K_OK;
}

/* =========================================================================
 * Sign-Magnitude ABAC32 Symbol Decoder (NCAP 5-seg & NTCB MLP 3-seg)
 * ========================================================================= */
typedef struct s6k_abac_seg {
    uint32_t len;
    uint32_t bits;
    uint8_t  is_unsigned;
    void*    out; /* int8_t* if signed, uint8_t* if unsigned */
} s6k_abac_seg;

static s6k_status s6k_abac32_decode_symbols(
    const uint8_t*      packed,
    size_t              plen,
    const s6k_abac_seg* segs,
    uint32_t            seg_count
) {
    s6k_abac_state st;
    s6k_status rc = s6k_abac_init(&st, packed, plen);
    if (rc != S6K_OK) {
        return rc;
    }
    if (!segs || seg_count == 0u || seg_count > 5u) {
        return S6K_ERR_FORMAT_INVALID_ABAC_SEGMENTS;
    }

    uint32_t prob_z[5];
    uint32_t cnt_z[5];
    uint32_t prob_s[5];
    uint32_t cnt_s[5];
    for (uint32_t s = 0; s < 5u; ++s) {
        prob_z[s] = 32768u;
        cnt_z[s] = 0u;
        prob_s[s] = 32768u;
        cnt_s[s] = 0u;
    }

    uint32_t prob_t[256];
    uint32_t cnt_t[256];

    for (uint32_t seg_idx = 0; seg_idx < seg_count; ++seg_idx) {
        uint32_t len = segs[seg_idx].len;
        uint32_t bits = segs[seg_idx].bits;
        uint8_t is_u = segs[seg_idx].is_unsigned;
        if (len > 65536u || bits < 2u || bits > 8u) {
            return S6K_ERR_FORMAT_INVALID_ABAC_SEGMENTS;
        }
        uint32_t mag_bits = is_u ? bits : (bits - 1u);
        uint32_t tree_len = 1u << mag_bits;
        uint32_t mag_mask = tree_len - 1u;
        for (uint32_t i = 0; i < tree_len; ++i) {
            prob_t[i] = 32768u;
            cnt_t[i] = 0u;
        }

        uint8_t* out_u = is_u ? (uint8_t*)segs[seg_idx].out : NULL;
        int8_t*  out_s = is_u ? NULL : (int8_t*)segs[seg_idx].out;

        for (uint32_t i = 0; i < len; ++i) {
            uint32_t is_zero = 0u;
            rc = s6k_abac_dec_bit(&st, &prob_z[seg_idx], &cnt_z[seg_idx], &is_zero);
            if (rc != S6K_OK) {
                return rc;
            }
            if (is_zero) {
                if (is_u) out_u[i] = 0u;
                else      out_s[i] = 0;
                continue;
            }

            uint32_t neg = 0u;
            if (!is_u) {
                rc = s6k_abac_dec_bit(&st, &prob_s[seg_idx], &cnt_s[seg_idx], &neg);
                if (rc != S6K_OK) {
                    return rc;
                }
            }

            uint32_t node = 1u;
            for (int bit = (int)mag_bits - 1; bit >= 0; --bit) {
                uint32_t b = 0u;
                rc = s6k_abac_dec_bit(&st, &prob_t[node], &cnt_t[node], &b);
                if (rc != S6K_OK) {
                    return rc;
                }
                node = (node << 1) | b;
            }
            uint32_t mag = (node & mag_mask) + 1u;
            if (is_u) {
                out_u[i] = (uint8_t)mag;
            } else {
                out_s[i] = neg ? (int8_t)(-(int32_t)mag) : (int8_t)mag;
            }
        }
    }
    return S6K_OK;
}

/* =========================================================================
 * NCAP Section Decoder (v3.1/v4.0 Legacy + v5.0 Extended)
 * ========================================================================= */
static s6k_status s6k_read_f16_checked(const uint8_t* slice, size_t* pos, float* out) {
    float v = s6k_f16_to_f32(s6k_rd_u16(slice + *pos));
    *pos += 2u;
    if (!isfinite(v)) {
        return S6K_ERR_FORMAT_NON_FINITE_FLOAT;
    }
    *out = v;
    return S6K_OK;
}

static s6k_status s6k_read_f16_arr(const uint8_t* slice, size_t* pos, float* out, uint32_t count) {
    for (uint32_t i = 0; i < count; ++i) {
        s6k_status rc = s6k_read_f16_checked(slice, pos, &out[i]);
        if (rc != S6K_OK) {
            return rc;
        }
    }
    return S6K_OK;
}

static s6k_status s6k_decode_ncap(
    const uint8_t*       slice,
    size_t               slice_len,
    const s6k_allocator* alloc,
    s6k_ncap_section*    out
) {
    memset(out, 0, sizeof(*out));
    if (slice_len < 20u) {
        return S6K_ERR_FORMAT_TRUNCATED_NCAP;
    }

    uint16_t H = s6k_rd_u16(slice + 0);
    uint8_t  L = slice[2];
    uint8_t  flags = slice[3];
    if (H < S6K_LIMIT_MIN_NCAP_H || H > S6K_LIMIT_MAX_NCAP_H || (H & 3u) != 0u) {
        return S6K_ERR_FORMAT_INVALID_NCAP_DIMS;
    }
    if (L < S6K_LIMIT_MIN_NCAP_L || L > S6K_LIMIT_MAX_NCAP_L) {
        return S6K_ERR_FORMAT_INVALID_NCAP_DIMS;
    }

    uint8_t is_v5 = ((flags & S6K_NCAP_FLAG_V5) != 0u) ? 1u : 0u;
    for (uint32_t i = 0; i < 8u; ++i) {
        out->level_steps[i] = slice[4u + i];
    }

    float tb_s = s6k_f16_to_f32(s6k_rd_u16(slice + 12));
    float ns_s = s6k_f16_to_f32(s6k_rd_u16(slice + 14));
    if (!isfinite(tb_s) || !isfinite(ns_s)) {
        return S6K_ERR_FORMAT_NON_FINITE_FLOAT;
    }

    out->is_v5 = is_v5;
    out->hidden_h = H;
    out->num_levels = L;
    out->flags = flags;
    out->alpha_cutoff = 0.5f;
    out->alpha_slope = 2.5f;
    out->alpha_coverage0 = 1.0f;
    out->emissive_intensity = 1.0f;

    float w1_s[S6K_LIMIT_MAX_NCAP_H];
    float w2_s[16];
    float e_s[S6K_LIMIT_MAX_NCAP_L];
    size_t pos = 0u;
    s6k_status rc = S6K_OK;

    if (!is_v5) {
        out->weight_bits = (flags & 1u) ? 7u : 6u;
        uint8_t aux_type = (uint8_t)((flags >> 1) & 3u);
        if (aux_type > S6K_AUX_TRANSLUCENCY) {
            return S6K_ERR_FORMAT_INVALID_NCAP_FLAGS;
        }
        size_t expected_head = 20u + (size_t)(16u + 8u + H + 16u + L + (aux_type > 0u ? 2u : 0u)) * 2u;
        if (slice_len < expected_head + 4u) {
            return S6K_ERR_FORMAT_TRUNCATED_NCAP;
        }
        out->aux_type = aux_type;
        out->channel_mask = (aux_type == 1u)
            ? (uint8_t)S6K_CHANNEL_METALLIC
            : ((aux_type == 2u) ? (uint8_t)S6K_CHANNEL_THICKNESS : (uint8_t)0u);
        rc = s6k_resolve_channel_slots(out->channel_mask, &out->slots);
        if (rc != S6K_OK) {
            return rc;
        }

        for (uint32_t i = 0; i < 4u; ++i) {
            out->phase_freq[i] = (int8_t)slice[16u + i];
        }
        if (out->phase_freq[0] != 0 || out->phase_freq[1] != 0) {
            out->harmonics[0].kx = out->phase_freq[0];
            out->harmonics[0].ky = out->phase_freq[1];
            out->harmonics[0].amp_u8 = 255u;
            out->harmonics[0].phi_u8 = 0u;
            out->harmonics[0].amp = 1.0;
            out->harmonics[0].phi = 0.0;
        }
        if (out->phase_freq[2] != 0 || out->phase_freq[3] != 0) {
            out->harmonics[3].kx = out->phase_freq[2];
            out->harmonics[3].ky = out->phase_freq[3];
            out->harmonics[3].amp_u8 = 255u;
            out->harmonics[3].phi_u8 = 0u;
            out->harmonics[3].amp = 1.0;
            out->harmonics[3].phi = 0.0;
        }

        pos = 20u;
        if ((rc = s6k_read_f16_arr(slice, &pos, out->out_mean, 8u)) != S6K_OK) return rc;
        if ((rc = s6k_read_f16_arr(slice, &pos, out->out_std, 8u)) != S6K_OK) return rc;
        if ((rc = s6k_read_f16_arr(slice, &pos, out->anchor_gain, 8u)) != S6K_OK) return rc;
        if ((rc = s6k_read_f16_arr(slice, &pos, w1_s, H)) != S6K_OK) return rc;
        if ((rc = s6k_read_f16_arr(slice, &pos, w2_s, 16u)) != S6K_OK) return rc;
        if ((rc = s6k_read_f16_arr(slice, &pos, e_s, L)) != S6K_OK) return rc;
        if (aux_type > 0u) {
            if ((rc = s6k_read_f16_checked(slice, &pos, &out->ext_mean[0])) != S6K_OK) return rc;
            if ((rc = s6k_read_f16_checked(slice, &pos, &out->ext_std[0])) != S6K_OK) return rc;
        }
    } else {
        uint8_t valid_v5 = (uint8_t)(S6K_NCAP_FLAG_V5 | S6K_NCAP_FLAG_WBITS_MASK
            | S6K_NCAP_FLAG_MULTI_HARMONIC | S6K_NCAP_FLAG_ALPHA_META | S6K_NCAP_FLAG_EMISSIVE_HDR);
        if ((flags & (uint8_t)(~valid_v5)) != 0u) {
            return S6K_ERR_FORMAT_INVALID_NCAP_FLAGS;
        }
        uint8_t wbits_code = (uint8_t)(flags & S6K_NCAP_FLAG_WBITS_MASK);
        if (wbits_code > 2u) {
            return S6K_ERR_FORMAT_INVALID_NCAP_FLAGS;
        }
        out->weight_bits = (wbits_code == 2u) ? 8u : ((wbits_code == 1u) ? 7u : 6u);
        int has_multi_h  = (flags & S6K_NCAP_FLAG_MULTI_HARMONIC) != 0u;
        int has_alpha    = (flags & S6K_NCAP_FLAG_ALPHA_META) != 0u;
        int has_emissive = (flags & S6K_NCAP_FLAG_EMISSIVE_HDR) != 0u;

        out->channel_mask = slice[16];
        if (slice[17] != 0u) {
            return S6K_ERR_FORMAT_INVALID_NCAP_FLAGS;
        }
        rc = s6k_resolve_channel_slots(out->channel_mask, &out->slots);
        if (rc != S6K_OK) {
            return rc;
        }
        uint32_t k_ext = out->slots.ext_count;
        int has_ramp = has_emissive && ((out->channel_mask & S6K_CHANNEL_EMISSIVE_RAMP) != 0u);
        size_t expected_head = 18u
            + (has_multi_h ? 40u : 0u)
            + (size_t)(16u + k_ext * 2u) * 2u
            + (has_alpha ? 6u : 0u)
            + (has_emissive ? (2u + (has_ramp ? 18u : 0u)) : 0u)
            + (size_t)(H + 16u + L) * 2u;
        if (slice_len < expected_head + 4u) {
            return S6K_ERR_FORMAT_TRUNCATED_NCAP;
        }

        out->aux_type = (out->channel_mask & S6K_CHANNEL_METALLIC)
            ? (uint8_t)S6K_AUX_METALLIC
            : ((out->channel_mask & S6K_CHANNEL_THICKNESS) ? (uint8_t)S6K_AUX_TRANSLUCENCY : (uint8_t)S6K_AUX_NONE);

        pos = 18u;
        if (has_multi_h) {
            int8_t  k_arr[S6K_HARMONIC_MAX * 2];
            uint8_t a_arr[S6K_HARMONIC_MAX];
            uint8_t p_arr[S6K_HARMONIC_MAX];
            for (uint32_t i = 0; i < S6K_HARMONIC_MAX * 2u; ++i) k_arr[i] = (int8_t)slice[pos++];
            for (uint32_t i = 0; i < S6K_HARMONIC_MAX; ++i)      a_arr[i] = slice[pos++];
            for (uint32_t i = 0; i < S6K_HARMONIC_MAX; ++i)      p_arr[i] = slice[pos++];
            if ((rc = s6k_read_f16_arr(slice, &pos, out->anchor_gain, 8u)) != S6K_OK) return rc;
            for (uint32_t i = 0; i < S6K_HARMONIC_MAX; ++i) {
                out->harmonics[i].kx = k_arr[i * 2u];
                out->harmonics[i].ky = k_arr[i * 2u + 1u];
                out->harmonics[i].amp_u8 = a_arr[i];
                out->harmonics[i].phi_u8 = p_arr[i];
                out->harmonics[i].amp = (double)a_arr[i] / 255.0;
                out->harmonics[i].phi = ((double)p_arr[i] / 256.0) * S6K_TWO_PI;
            }
            out->phase_freq[0] = out->harmonics[0].kx;
            out->phase_freq[1] = out->harmonics[0].ky;
            out->phase_freq[2] = out->harmonics[3].kx;
            out->phase_freq[3] = out->harmonics[3].ky;
        }

        if ((rc = s6k_read_f16_arr(slice, &pos, out->out_mean, 8u)) != S6K_OK) return rc;
        if ((rc = s6k_read_f16_arr(slice, &pos, out->out_std, 8u)) != S6K_OK) return rc;
        if (k_ext > 0u) {
            if ((rc = s6k_read_f16_arr(slice, &pos, out->ext_mean, k_ext)) != S6K_OK) return rc;
            if ((rc = s6k_read_f16_arr(slice, &pos, out->ext_std, k_ext)) != S6K_OK) return rc;
        }
        if (has_alpha) {
            if ((rc = s6k_read_f16_checked(slice, &pos, &out->alpha_cutoff)) != S6K_OK) return rc;
            if ((rc = s6k_read_f16_checked(slice, &pos, &out->alpha_slope)) != S6K_OK) return rc;
            if ((rc = s6k_read_f16_checked(slice, &pos, &out->alpha_coverage0)) != S6K_OK) return rc;
        }
        if (has_emissive) {
            if ((rc = s6k_read_f16_checked(slice, &pos, &out->emissive_intensity)) != S6K_OK) return rc;
            if (has_ramp) {
                if ((rc = s6k_read_f16_arr(slice, &pos, out->emissive_ramp, 9u)) != S6K_OK) return rc;
            }
        }
        if ((rc = s6k_read_f16_arr(slice, &pos, w1_s, H)) != S6K_OK) return rc;
        if ((rc = s6k_read_f16_arr(slice, &pos, w2_s, 16u)) != S6K_OK) return rc;
        if ((rc = s6k_read_f16_arr(slice, &pos, e_s, L)) != S6K_OK) return rc;
    }

    /* Decode 5-segment ABAC32 symbol tables into stack scratch (max 22,912 B -> 0 heap allocs before validation!) */
    int8_t  w1_q[S6K_LIMIT_MAX_NCAP_H * 64];
    int8_t  w2_q[16 * S6K_LIMIT_MAX_NCAP_H];
    int8_t  e_q[S6K_LIMIT_MAX_NCAP_L * S6K_LIMIT_MAX_NCAP_H];
    int8_t  tb_q[S6K_LIMIT_MAX_NCAP_H];
    uint8_t ns_q[S6K_LIMIT_MAX_NCAP_L * 16];

    s6k_abac_seg segs[5];
    segs[0].len = (uint32_t)H * 64u; segs[0].bits = out->weight_bits; segs[0].is_unsigned = 0u; segs[0].out = w1_q;
    segs[1].len = 16u * (uint32_t)H; segs[1].bits = out->weight_bits; segs[1].is_unsigned = 0u; segs[1].out = w2_q;
    segs[2].len = (uint32_t)L * H;   segs[2].bits = 8u;               segs[2].is_unsigned = 0u; segs[2].out = e_q;
    segs[3].len = (uint32_t)H;       segs[3].bits = 8u;               segs[3].is_unsigned = 0u; segs[3].out = tb_q;
    segs[4].len = (uint32_t)L * 16u; segs[4].bits = 7u;               segs[4].is_unsigned = 1u; segs[4].out = ns_q;

    rc = s6k_abac32_decode_symbols(slice + pos, slice_len - pos, segs, 5u);
    if (rc != S6K_OK) {
        return rc;
    }

    /* Build unified GPU weight buffer using exact IEEE-754 double intermediates */
    uint32_t gpu_words = S6K_NCA_HEADER_WORDS + (uint32_t)H * (80u + (uint32_t)L + 1u);
    float* w = (float*)s6k_mem_alloc(alloc, (size_t)gpu_words * sizeof(float), 16u);
    if (!w) {
        return S6K_ERR_OUT_OF_HOST_MEMORY;
    }
    memset(w, 0, (size_t)gpu_words * sizeof(float));

    for (uint32_t i = 0; i < 8u; ++i) {
        w[i]      = out->out_mean[i];
        w[8u + i] = out->out_std[i];
    }
    for (uint32_t i = 0; i < (uint32_t)L * 16u; ++i) {
        w[16u + i] = (float)((double)ns_q[i] * (double)ns_s);
    }
    for (uint32_t i = 0; i < 8u; ++i) {
        w[144u + i] = s6k_f32_or_zero(out->anchor_gain[i]);
    }
    for (uint32_t i = 0; i < S6K_HARMONIC_MAX; ++i) {
        uint32_t off = 152u + i * 4u;
        w[off + 0u] = (float)out->harmonics[i].kx;
        w[off + 1u] = (float)out->harmonics[i].ky;
        w[off + 2u] = (float)out->harmonics[i].amp;
        w[off + 3u] = (float)out->harmonics[i].phi;
    }
    for (uint32_t i = 0; i < 4u; ++i) {
        w[176u + i] = s6k_f32_or_zero(out->ext_mean[i]);
        w[180u + i] = s6k_f32_or_zero(out->ext_std[i]);
    }
    w[184] = (float)out->slots.metallic_slot;
    w[185] = (float)out->slots.thickness_slot;
    w[186] = (float)out->slots.opacity_slot;
    w[187] = (float)out->slots.emissive_slot;
    w[188] = (float)out->slots.aniso_slot;
    w[189] = (float)out->slots.emissive_mode;
    w[190] = out->emissive_intensity;
    w[191] = (float)out->slots.channel_mask;
    for (uint32_t s = 0; s < 3u; ++s) {
        w[192u + s * 4u + 0u] = s6k_f32_or_zero(out->emissive_ramp[s * 3u + 0u]);
        w[192u + s * 4u + 1u] = s6k_f32_or_zero(out->emissive_ramp[s * 3u + 1u]);
        w[192u + s * 4u + 2u] = s6k_f32_or_zero(out->emissive_ramp[s * 3u + 2u]);
        w[192u + s * 4u + 3u] = 0.0f;
    }
    w[204] = out->alpha_cutoff;
    w[205] = out->alpha_slope;
    w[206] = out->alpha_coverage0;
    w[207] = 0.0f;

    uint32_t w1_base = S6K_NCA_HEADER_WORDS;
    for (uint32_t h = 0; h < H; ++h) {
        double sc = (double)w1_s[h];
        uint32_t row = h * 64u;
        for (uint32_t p = 0; p < 64u; ++p) {
            w[w1_base + row + p] = (float)((double)w1_q[row + p] * sc);
        }
    }
    uint32_t w2_base = S6K_NCA_HEADER_WORDS + (uint32_t)H * 64u;
    for (uint32_t c = 0; c < 16u; ++c) {
        double sc = (double)w2_s[c];
        uint32_t src_row = c * (uint32_t)H;
        for (uint32_t h = 0; h < H; ++h) {
            w[w2_base + h * 16u + c] = (float)((double)w2_q[src_row + h] * sc);
        }
    }
    uint32_t e_base = S6K_NCA_HEADER_WORDS + (uint32_t)H * 80u;
    for (uint32_t lv = 0; lv < L; ++lv) {
        double sc = (double)e_s[lv];
        uint32_t row = lv * (uint32_t)H;
        for (uint32_t h = 0; h < H; ++h) {
            w[e_base + row + h] = (float)((double)e_q[row + h] * sc);
        }
    }
    uint32_t t_base = e_base + (uint32_t)L * (uint32_t)H;
    for (uint32_t h = 0; h < H; ++h) {
        w[t_base + h] = (float)((double)tb_q[h] * (double)tb_s);
    }

    int active_aux_slot = (out->slots.metallic_slot >= 0)
        ? out->slots.metallic_slot
        : ((out->slots.thickness_slot >= 0) ? out->slots.thickness_slot : 0);
    out->aux_mean = (out->aux_type > 0u) ? out->ext_mean[active_aux_slot] : 0.0f;
    out->aux_std  = (out->aux_type > 0u) ? out->ext_std[active_aux_slot]  : 0.0f;
    out->gpu_weights_count = gpu_words;
    out->gpu_weights_f32 = w;
    return S6K_OK;
}

/* =========================================================================
 * 4-Way Interleaved 2D-MED + M=4096 rANS32 Decoder (NTCB Section)
 * ========================================================================= */
typedef struct s6k_rans_tbl_scan {
    uint8_t  is_const;
    uint16_t max_freq;
} s6k_rans_tbl_scan;

typedef struct s6k_rans_tbl {
    uint32_t* lut; /* NULL if constant context */
    uint8_t   const_sym;
    uint16_t  max_freq;
} s6k_rans_tbl;

static uint32_t s6k_unorm8_expand_mul(uint32_t bits) {
    return (bits >= 1u && bits <= 7u) ? (255u / ((1u << bits) - 1u)) : 1u;
}

static s6k_status s6k_scan_freq_table(
    const uint8_t*     slice,
    size_t             end,
    size_t*            pos,
    uint32_t           Q,
    s6k_rans_tbl_scan* out
) {
    if (*pos >= end) {
        return S6K_ERR_FORMAT_TRUNCATED_RANS_TABLE;
    }
    uint8_t mode = slice[(*pos)++];
    if (mode == 1u) {
        if (*pos >= end) {
            return S6K_ERR_FORMAT_TRUNCATED_RANS_TABLE;
        }
        uint8_t sym = slice[(*pos)++];
        if ((uint32_t)sym >= Q) {
            return S6K_ERR_FORMAT_INVALID_RANS_SYMBOL;
        }
        out->is_const = 1u;
        out->max_freq = S6K_NTCB_RANS_M;
        return S6K_OK;
    }

    uint32_t acc = 0u;
    uint32_t max_f = 0u;
    if (mode == 2u) {
        if (*pos >= end) {
            return S6K_ERR_FORMAT_TRUNCATED_RANS_TABLE;
        }
        uint32_t n = slice[(*pos)++];
        if (n < 2u || n > Q) {
            return S6K_ERR_FORMAT_INVALID_RANS_TABLE;
        }
        if (*pos + (size_t)n * 3u > end) {
            return S6K_ERR_FORMAT_TRUNCATED_RANS_TABLE;
        }
        uint32_t seen[8] = { 0, 0, 0, 0, 0, 0, 0, 0 };
        for (uint32_t k = 0; k < n; ++k) {
            uint32_t sym = slice[(*pos)++];
            uint32_t f = (uint32_t)s6k_rd_u16(slice + *pos);
            *pos += 2u;
            if (sym >= Q) {
                return S6K_ERR_FORMAT_INVALID_RANS_SYMBOL;
            }
            uint32_t w_idx = sym >> 5;
            uint32_t w_bit = 1u << (sym & 31u);
            if ((seen[w_idx] & w_bit) != 0u) {
                return S6K_ERR_FORMAT_INVALID_RANS_TABLE;
            }
            seen[w_idx] |= w_bit;
            if (f < 1u || f >= S6K_NTCB_RANS_M || acc + f > S6K_NTCB_RANS_M) {
                return S6K_ERR_FORMAT_INVALID_RANS_SUM;
            }
            if (f > max_f) max_f = f;
            acc += f;
        }
    } else if (mode == 3u) {
        if (*pos + (size_t)Q * 2u > end) {
            return S6K_ERR_FORMAT_TRUNCATED_RANS_TABLE;
        }
        for (uint32_t sym = 0; sym < Q; ++sym) {
            uint32_t f = (uint32_t)s6k_rd_u16(slice + *pos);
            *pos += 2u;
            if (f > 0u) {
                if (f >= S6K_NTCB_RANS_M || acc + f > S6K_NTCB_RANS_M) {
                    return S6K_ERR_FORMAT_INVALID_RANS_SUM;
                }
                if (f > max_f) max_f = f;
                acc += f;
            }
        }
    } else {
        return S6K_ERR_FORMAT_INVALID_RANS_MODE;
    }

    if (acc != S6K_NTCB_RANS_M) {
        return S6K_ERR_FORMAT_INVALID_RANS_SUM;
    }
    out->is_const = 0u;
    out->max_freq = (uint16_t)max_f;
    return S6K_OK;
}

static s6k_status s6k_preflight_rans4_group(
    const uint8_t* slice,
    size_t         slice_len,
    uint32_t       W,
    uint32_t       H,
    uint32_t       bits
) {
    uint32_t Q = 1u << bits;
    size_t pos = 0u;
    double min_bits_per_px = 0.0;
    int any_active = 0;

    for (uint32_t ch = 0; ch < 4u; ++ch) {
        s6k_rans_tbl_scan tf, te;
        s6k_status rc = s6k_scan_freq_table(slice, slice_len, &pos, Q, &tf);
        if (rc != S6K_OK) return rc;
        rc = s6k_scan_freq_table(slice, slice_len, &pos, Q, &te);
        if (rc != S6K_OK) return rc;
        if (!tf.is_const || !te.is_const) {
            any_active = 1;
        }
        if (!tf.is_const && !te.is_const) {
            uint32_t mf = (tf.max_freq >= te.max_freq) ? tf.max_freq : te.max_freq;
            if (mf > 0u && mf < S6K_NTCB_RANS_M) {
                min_bits_per_px += -log2((double)mf / (double)S6K_NTCB_RANS_M);
            }
        }
    }

    if (pos + 16u > slice_len) {
        return S6K_ERR_FORMAT_TRUNCATED_RANS_STREAM;
    }
    size_t stream_bytes = slice_len - (pos + 16u);
    if ((stream_bytes & 1u) != 0u) {
        return S6K_ERR_FORMAT_INVALID_RANS_STREAM;
    }

    uint32_t u0 = s6k_rd_u32(slice + pos + 0u);
    uint32_t u1 = s6k_rd_u32(slice + pos + 4u);
    uint32_t u2 = s6k_rd_u32(slice + pos + 8u);
    uint32_t u3 = s6k_rd_u32(slice + pos + 12u);
    if (u0 < S6K_NTCB_RANS_L || u0 > 0x7FFFFFFFu
     || u1 < S6K_NTCB_RANS_L || u1 > 0x7FFFFFFFu
     || u2 < S6K_NTCB_RANS_L || u2 > 0x7FFFFFFFu
     || u3 < S6K_NTCB_RANS_L || u3 > 0x7FFFFFFFu) {
        return S6K_ERR_FORMAT_INVALID_RANS_STATE;
    }

    if (!any_active) {
        if (stream_bytes != 0u || u0 != S6K_NTCB_RANS_L || u1 != S6K_NTCB_RANS_L
         || u2 != S6K_NTCB_RANS_L || u3 != S6K_NTCB_RANS_L) {
            return S6K_ERR_FORMAT_INVALID_RANS_STREAM;
        }
        return S6K_OK;
    }

    double min_expected = floor((0.85 * (double)W * (double)H * min_bits_per_px) / 8.0) - 32.0;
    if (min_expected > 0.0 && (double)stream_bytes < min_expected) {
        return S6K_ERR_FORMAT_TRUNCATED_RANS_STREAM;
    }
    return S6K_OK;
}

static s6k_status s6k_build_freq_table_lut(
    const uint8_t* slice,
    size_t         end,
    size_t*        pos,
    uint32_t       Q,
    uint32_t*      lut_slot,
    s6k_rans_tbl*  out
) {
    if (*pos >= end) {
        return S6K_ERR_FORMAT_TRUNCATED_RANS_TABLE;
    }
    uint8_t mode = slice[(*pos)++];
    if (mode == 1u) {
        if (*pos >= end) {
            return S6K_ERR_FORMAT_TRUNCATED_RANS_TABLE;
        }
        uint8_t sym = slice[(*pos)++];
        if ((uint32_t)sym >= Q) {
            return S6K_ERR_FORMAT_INVALID_RANS_SYMBOL;
        }
        out->lut = NULL;
        out->const_sym = sym;
        out->max_freq = S6K_NTCB_RANS_M;
        return S6K_OK;
    }

    uint32_t acc = 0u;
    uint32_t max_f = 0u;
    if (mode == 2u) {
        if (*pos >= end) {
            return S6K_ERR_FORMAT_TRUNCATED_RANS_TABLE;
        }
        uint32_t n = slice[(*pos)++];
        if (n < 2u || n > Q) {
            return S6K_ERR_FORMAT_INVALID_RANS_TABLE;
        }
        if (*pos + (size_t)n * 3u > end) {
            return S6K_ERR_FORMAT_TRUNCATED_RANS_TABLE;
        }
        uint32_t seen[8] = { 0, 0, 0, 0, 0, 0, 0, 0 };
        for (uint32_t k = 0; k < n; ++k) {
            uint32_t sym = slice[(*pos)++];
            uint32_t f = (uint32_t)s6k_rd_u16(slice + *pos);
            *pos += 2u;
            if (sym >= Q) {
                return S6K_ERR_FORMAT_INVALID_RANS_SYMBOL;
            }
            uint32_t w_idx = sym >> 5;
            uint32_t w_bit = 1u << (sym & 31u);
            if ((seen[w_idx] & w_bit) != 0u) {
                return S6K_ERR_FORMAT_INVALID_RANS_TABLE;
            }
            seen[w_idx] |= w_bit;
            if (f < 1u || f >= S6K_NTCB_RANS_M || acc + f > S6K_NTCB_RANS_M) {
                return S6K_ERR_FORMAT_INVALID_RANS_SUM;
            }
            if (f > max_f) max_f = f;
            uint32_t base = (sym & 0xFFu) | ((f & 0xFFFu) << 8);
            for (uint32_t d = 0; d < f; ++d) {
                lut_slot[acc + d] = base | (d << 20);
            }
            acc += f;
        }
    } else if (mode == 3u) {
        if (*pos + (size_t)Q * 2u > end) {
            return S6K_ERR_FORMAT_TRUNCATED_RANS_TABLE;
        }
        for (uint32_t sym = 0; sym < Q; ++sym) {
            uint32_t f = (uint32_t)s6k_rd_u16(slice + *pos);
            *pos += 2u;
            if (f > 0u) {
                if (f >= S6K_NTCB_RANS_M || acc + f > S6K_NTCB_RANS_M) {
                    return S6K_ERR_FORMAT_INVALID_RANS_SUM;
                }
                if (f > max_f) max_f = f;
                uint32_t base = (sym & 0xFFu) | ((f & 0xFFFu) << 8);
                for (uint32_t d = 0; d < f; ++d) {
                    lut_slot[acc + d] = base | (d << 20);
                }
                acc += f;
            }
        }
    } else {
        return S6K_ERR_FORMAT_INVALID_RANS_MODE;
    }

    if (acc != S6K_NTCB_RANS_M) {
        return S6K_ERR_FORMAT_INVALID_RANS_SUM;
    }
    out->lut = lut_slot;
    out->const_sym = 0u;
    out->max_freq = (uint16_t)max_f;
    return S6K_OK;
}

static uint32_t s6k_med_predict(uint32_t a, uint32_t b, uint32_t c, uint32_t q_mask) {
    uint32_t mx = (a >= b) ? a : b;
    uint32_t mn = (a <= b) ? a : b;
    int32_t pred;
    if (c >= mx) {
        pred = (int32_t)mn;
    } else if (c <= mn) {
        pred = (int32_t)mx;
    } else {
        pred = (int32_t)a + (int32_t)b - (int32_t)c;
    }
    if (pred < 0) pred = 0;
    else if (pred > (int32_t)q_mask) pred = (int32_t)q_mask;
    return (uint32_t)pred;
}

#define S6K_RANS_STEP(state, tbl, sym_out)                                              \
    do {                                                                                \
        if ((tbl).lut != NULL) {                                                        \
            uint32_t p_ent = (tbl).lut[(state) & 0xFFFu];                               \
            (sym_out) = p_ent & 0xFFu;                                                  \
            (state) = ((p_ent >> 8) & 0xFFFu) * ((state) >> 12) + (p_ent >> 20);        \
            if ((state) < S6K_NTCB_RANS_L) {                                            \
                if (ptr + 2u > slice_len) {                                             \
                    return S6K_ERR_FORMAT_TRUNCATED_RANS_STREAM;                        \
                }                                                                       \
                uint32_t w16 = (uint32_t)slice[ptr] | ((uint32_t)slice[ptr + 1u] << 8); \
                ptr += 2u;                                                              \
                (state) = ((state) << 16) | w16;                                        \
            }                                                                           \
        } else {                                                                        \
            (sym_out) = (tbl).const_sym;                                                \
        }                                                                               \
    } while (0)

static s6k_status s6k_rans4_decode_rgba_group(
    const uint8_t* slice,
    size_t         slice_len,
    uint32_t       W,
    uint32_t       H,
    uint32_t       bits,
    uint32_t       mul,
    uint32_t*      lut_pool, /* 8 * 4096 uint32_t scratch */
    uint8_t*       dst_rgba  /* W * H * 4 bytes */
) {
    uint32_t Q = 1u << bits;
    uint32_t q_mask = Q - 1u;
    size_t pos = 0u;
    s6k_rans_tbl tbls[8];

    for (uint32_t t = 0; t < 8u; ++t) {
        s6k_status rc = s6k_build_freq_table_lut(slice, slice_len, &pos, Q, lut_pool + (size_t)t * S6K_NTCB_RANS_M, &tbls[t]);
        if (rc != S6K_OK) {
            return rc;
        }
    }

    if (pos + 16u > slice_len) {
        return S6K_ERR_FORMAT_TRUNCATED_RANS_STREAM;
    }
    size_t stream_bytes = slice_len - (pos + 16u);
    if ((stream_bytes & 1u) != 0u) {
        return S6K_ERR_FORMAT_INVALID_RANS_STREAM;
    }

    uint32_t s0 = s6k_rd_u32(slice + pos + 0u);
    uint32_t s1 = s6k_rd_u32(slice + pos + 4u);
    uint32_t s2 = s6k_rd_u32(slice + pos + 8u);
    uint32_t s3 = s6k_rd_u32(slice + pos + 12u);
    if (s0 < S6K_NTCB_RANS_L || s0 > 0x7FFFFFFFu
     || s1 < S6K_NTCB_RANS_L || s1 > 0x7FFFFFFFu
     || s2 < S6K_NTCB_RANS_L || s2 > 0x7FFFFFFFu
     || s3 < S6K_NTCB_RANS_L || s3 > 0x7FFFFFFFu) {
        return S6K_ERR_FORMAT_INVALID_RANS_STATE;
    }
    size_t ptr = pos + 16u;

    /* Row 0 (b = 0, c = 0 -> pred = a, flat iff a == 0) */
    {
        uint32_t a0 = 0u, a1 = 0u, a2 = 0u, a3 = 0u;
        for (uint32_t x = 0; x < W; ++x) {
            uint32_t sym = 0u;
            S6K_RANS_STEP(s0, (a0 == 0u ? tbls[0] : tbls[1]), sym);
            a0 = (a0 + sym) & q_mask;
            S6K_RANS_STEP(s1, (a1 == 0u ? tbls[2] : tbls[3]), sym);
            a1 = (a1 + sym) & q_mask;
            S6K_RANS_STEP(s2, (a2 == 0u ? tbls[4] : tbls[5]), sym);
            a2 = (a2 + sym) & q_mask;
            S6K_RANS_STEP(s3, (a3 == 0u ? tbls[6] : tbls[7]), sym);
            a3 = (a3 + sym) & q_mask;

            size_t o = (size_t)x * 4u;
            dst_rgba[o + 0u] = (uint8_t)a0;
            dst_rgba[o + 1u] = (uint8_t)a1;
            dst_rgba[o + 2u] = (uint8_t)a2;
            dst_rgba[o + 3u] = (uint8_t)a3;
        }
    }

    /* Rows 1 .. H - 1 */
    size_t row_bytes = (size_t)W * 4u;
    for (uint32_t y = 1u; y < H; ++y) {
        uint8_t*       cur_row = dst_rgba + (size_t)y * row_bytes;
        const uint8_t* top_row = cur_row - row_bytes;

        /* x == 0: a = 0, c = 0, b = top[0] -> pred = b, flat iff b == 0 */
        uint32_t c0 = top_row[0], c1 = top_row[1], c2 = top_row[2], c3 = top_row[3];
        uint32_t sym = 0u;
        S6K_RANS_STEP(s0, (c0 == 0u ? tbls[0] : tbls[1]), sym);
        uint32_t a0 = (c0 + sym) & q_mask;
        S6K_RANS_STEP(s1, (c1 == 0u ? tbls[2] : tbls[3]), sym);
        uint32_t a1 = (c1 + sym) & q_mask;
        S6K_RANS_STEP(s2, (c2 == 0u ? tbls[4] : tbls[5]), sym);
        uint32_t a2 = (c2 + sym) & q_mask;
        S6K_RANS_STEP(s3, (c3 == 0u ? tbls[6] : tbls[7]), sym);
        uint32_t a3 = (c3 + sym) & q_mask;

        cur_row[0] = (uint8_t)a0;
        cur_row[1] = (uint8_t)a1;
        cur_row[2] = (uint8_t)a2;
        cur_row[3] = (uint8_t)a3;

        for (uint32_t x = 1u; x < W; ++x) {
            size_t o = (size_t)x * 4u;
            uint32_t b0 = top_row[o + 0u];
            if (a0 == c0 && b0 == c0) {
                S6K_RANS_STEP(s0, tbls[0], sym);
                a0 = (a0 + sym) & q_mask;
            } else {
                S6K_RANS_STEP(s0, tbls[1], sym);
                a0 = (s6k_med_predict(a0, b0, c0, q_mask) + sym) & q_mask;
            }
            c0 = b0;

            uint32_t b1 = top_row[o + 1u];
            if (a1 == c1 && b1 == c1) {
                S6K_RANS_STEP(s1, tbls[2], sym);
                a1 = (a1 + sym) & q_mask;
            } else {
                S6K_RANS_STEP(s1, tbls[3], sym);
                a1 = (s6k_med_predict(a1, b1, c1, q_mask) + sym) & q_mask;
            }
            c1 = b1;

            uint32_t b2 = top_row[o + 2u];
            if (a2 == c2 && b2 == c2) {
                S6K_RANS_STEP(s2, tbls[4], sym);
                a2 = (a2 + sym) & q_mask;
            } else {
                S6K_RANS_STEP(s2, tbls[5], sym);
                a2 = (s6k_med_predict(a2, b2, c2, q_mask) + sym) & q_mask;
            }
            c2 = b2;

            uint32_t b3 = top_row[o + 3u];
            if (a3 == c3 && b3 == c3) {
                S6K_RANS_STEP(s3, tbls[6], sym);
                a3 = (a3 + sym) & q_mask;
            } else {
                S6K_RANS_STEP(s3, tbls[7], sym);
                a3 = (s6k_med_predict(a3, b3, c3, q_mask) + sym) & q_mask;
            }
            c3 = b3;

            cur_row[o + 0u] = (uint8_t)a0;
            cur_row[o + 1u] = (uint8_t)a1;
            cur_row[o + 2u] = (uint8_t)a2;
            cur_row[o + 3u] = (uint8_t)a3;
        }
    }

    if (ptr != slice_len) {
        return S6K_ERR_FORMAT_RANS_LENGTH_MISMATCH;
    }
    if (s0 != S6K_NTCB_RANS_L || s1 != S6K_NTCB_RANS_L
     || s2 != S6K_NTCB_RANS_L || s3 != S6K_NTCB_RANS_L) {
        return S6K_ERR_FORMAT_INVALID_RANS_TERMINAL;
    }

    /* Post-2D-MED v6.4.1 UNORM8 dynamic-range expansion (zero lane carry: qMask * mul <= 255) */
    if (mul > 1u) {
        size_t total_bytes = (size_t)W * (size_t)H * 4u;
        for (size_t i = 0; i < total_bytes; ++i) {
            dst_rgba[i] = (uint8_t)((uint32_t)dst_rgba[i] * mul);
        }
    }
    return S6K_OK;
}

#undef S6K_RANS_STEP

/* =========================================================================
 * Bounds-Checked Raw LZ4 Block Decoder (Wave 7 2.1/2.2, Bit-Exact with JS)
 * ========================================================================= */
static s6k_status s6k_lz4_decode_block(
    const uint8_t* src,
    size_t         src_len,
    uint8_t*       dst,
    size_t         dst_len
) {
    if (dst_len == 0u) {
        return (src_len == 0u) ? S6K_OK : S6K_ERR_FORMAT_INVALID_LZ4_STREAM;
    }
    if (src_len == 0u) {
        return S6K_ERR_FORMAT_INVALID_LZ4_STREAM;
    }
    if ((uint64_t)dst_len > (uint64_t)src_len * 255u + 19u) {
        return S6K_ERR_FORMAT_INVALID_LZ4_STREAM;
    }

    size_t ip = 0u;
    size_t op = 0u;

    while (ip < src_len) {
        uint8_t token = src[ip++];
        size_t lit_len = (size_t)(token >> 4);
        if (lit_len == 15u) {
            uint8_t add = 255u;
            while (add == 255u) {
                if (ip >= src_len) {
                    return S6K_ERR_FORMAT_INVALID_LZ4_STREAM;
                }
                add = src[ip++];
                if (lit_len > dst_len - op || (size_t)add > (dst_len - op) - lit_len) {
                    return S6K_ERR_FORMAT_INVALID_LZ4_STREAM;
                }
                lit_len += (size_t)add;
            }
        }
        if (lit_len > src_len - ip || lit_len > dst_len - op) {
            return S6K_ERR_FORMAT_INVALID_LZ4_STREAM;
        }
        if (lit_len > 0u) {
            memcpy(dst + op, src + ip, lit_len);
            ip += lit_len;
            op += lit_len;
        }

        if (ip == src_len) {
            break; /* Final sequence has no match */
        }

        if (src_len - ip < 2u) {
            return S6K_ERR_FORMAT_INVALID_LZ4_STREAM;
        }
        size_t offset = (size_t)src[ip] | ((size_t)src[ip + 1u] << 8);
        ip += 2u;
        if (offset == 0u || offset > op) {
            return S6K_ERR_FORMAT_INVALID_LZ4_STREAM;
        }

        size_t match_len = (size_t)(token & 0x0Fu) + 4u;
        if ((token & 0x0Fu) == 15u) {
            uint8_t add = 255u;
            while (add == 255u) {
                if (ip >= src_len) {
                    return S6K_ERR_FORMAT_INVALID_LZ4_STREAM;
                }
                add = src[ip++];
                if (match_len > dst_len - op || (size_t)add > (dst_len - op) - match_len) {
                    return S6K_ERR_FORMAT_INVALID_LZ4_STREAM;
                }
                match_len += (size_t)add;
            }
        }
        if (match_len > dst_len - op) {
            return S6K_ERR_FORMAT_INVALID_LZ4_STREAM;
        }
        size_t m_pos = op - offset;
        for (size_t k = 0u; k < match_len; ++k) {
            dst[op++] = dst[m_pos++];
        }
    }

    if (ip != src_len || op != dst_len) {
        return S6K_ERR_FORMAT_INVALID_LZ4_STREAM;
    }
    return S6K_OK;
}

/* =========================================================================
 * NTCB Section Decoder (v6.0 Latent Pyramid + 2-Hidden MLP + v7.1 Fast/Parallel)
 * ========================================================================= */
static uint32_t s6k_detect_cpu_threads(void) {
#if defined(_WIN32)
    SYSTEM_INFO si;
    GetSystemInfo(&si);
    return (si.dwNumberOfProcessors > 0u) ? (uint32_t)si.dwNumberOfProcessors : 1u;
#elif defined(_SC_NPROCESSORS_ONLN)
    long n = sysconf(_SC_NPROCESSORS_ONLN);
    return (n > 0L) ? (uint32_t)n : 1u;
#else
    return 6u;
#endif
}

typedef struct s6k_ntcb_group_task {
    const uint8_t* src;
    size_t         src_len;
    uint8_t*       dst;
    uint32_t       dst_bytes;
    uint32_t       width;
    uint32_t       height;
    uint32_t       bits;
    uint32_t       mul;
    uint8_t        mode; /* 0 = rANS32, 1 = RAW, 2 = LZ4 */
    s6k_status     rc;
} s6k_ntcb_group_task;

typedef struct s6k_ntcb_worker_ctx {
    s6k_ntcb_group_task* tasks;
    uint32_t*            lut_pool;
    uint8_t              indices[6];
    uint8_t              count;
} s6k_ntcb_worker_ctx;

static void s6k_run_ntcb_worker(s6k_ntcb_worker_ctx* ctx) {
    for (uint8_t i = 0u; i < ctx->count; ++i) {
        s6k_ntcb_group_task* t = &ctx->tasks[ctx->indices[i]];
        if (t->mode == 1u) {
            memcpy(t->dst, t->src, t->dst_bytes);
            t->rc = S6K_OK;
        } else if (t->mode == 2u) {
            t->rc = s6k_lz4_decode_block(t->src, t->src_len, t->dst, t->dst_bytes);
        } else {
            t->rc = s6k_rans4_decode_rgba_group(
                t->src, t->src_len, t->width, t->height, t->bits, t->mul, ctx->lut_pool, t->dst
            );
        }
    }
}

#if defined(_WIN32)
static DWORD WINAPI s6k_ntcb_worker_win32(LPVOID arg) {
    s6k_run_ntcb_worker((s6k_ntcb_worker_ctx*)arg);
    return 0u;
}
#else
static void* s6k_ntcb_worker_posix(void* arg) {
    s6k_run_ntcb_worker((s6k_ntcb_worker_ctx*)arg);
    return NULL;
}
#endif

static void s6k_free_ntcb_buffers(const s6k_allocator* alloc, s6k_ntcb_section* ntcb) {
    if (ntcb->g0_rgba) {
        s6k_mem_free(alloc, ntcb->g0_rgba, ntcb->g0_rgba_bytes);
        ntcb->g0_rgba = NULL;
    }
    if (ntcb->g1_rgba) {
        s6k_mem_free(alloc, ntcb->g1_rgba, ntcb->g1_rgba_bytes);
        ntcb->g1_rgba = NULL;
    }
    if (ntcb->u_ntc_f32) {
        s6k_mem_free(alloc, ntcb->u_ntc_f32, (size_t)ntcb->u_ntc_count * sizeof(float));
        ntcb->u_ntc_f32 = NULL;
    }
    if (ntcb->pbr_weights_f32) {
        s6k_mem_free(alloc, ntcb->pbr_weights_f32, (size_t)ntcb->pbr_weights_count * sizeof(float));
        ntcb->pbr_weights_f32 = NULL;
    }
}

static s6k_status s6k_decode_ntcb(
    const uint8_t*       slice,
    size_t               slice_len,
    const s6k_allocator* alloc,
    uint32_t             max_threads,
    s6k_ntcb_section*    out
) {
    memset(out, 0, sizeof(*out));
    if (slice_len < 20u) {
        return S6K_ERR_FORMAT_TRUNCATED_NTCB;
    }

    uint8_t version = slice[0];
    if (version != 6u) {
        return S6K_ERR_FORMAT_UNSUPPORTED_NTCB_VERSION;
    }
    uint8_t flags = slice[1];
    uint8_t valid_flags = (uint8_t)(S6K_NTCB_FLAG_BORDER_CLAMP | S6K_NTCB_FLAG_HAS_FINE_NCA
        | S6K_NTCB_FLAG_ALPHA_META | S6K_NTCB_FLAG_EMISSIVE_HDR
        | S6K_NTCB_FLAG_RAW_GRIDS | S6K_NTCB_FLAG_LZ4_GRIDS);
    if ((flags & (uint8_t)(~valid_flags)) != 0u) {
        return S6K_ERR_FORMAT_INVALID_NTCB_FLAGS;
    }
    int is_raw_grids = (flags & S6K_NTCB_FLAG_RAW_GRIDS) != 0u;
    int is_lz4_grids = (flags & S6K_NTCB_FLAG_LZ4_GRIDS) != 0u;
    if (is_raw_grids && is_lz4_grids) {
        return S6K_ERR_FORMAT_INVALID_NTCB_FLAGS;
    }

    uint8_t  channel_mask = slice[2];
    uint8_t  bits_packed  = slice[3];
    uint8_t  bits0        = (uint8_t)(bits_packed & 0x0Fu);
    uint8_t  bits1        = (uint8_t)((bits_packed >> 4) & 0x0Fu);
    uint16_t W0           = s6k_rd_u16(slice + 4);
    uint16_t H0           = s6k_rd_u16(slice + 6);
    uint16_t W1           = s6k_rd_u16(slice + 8);
    uint16_t H1           = s6k_rd_u16(slice + 10);
    uint8_t  C0           = slice[12];
    uint8_t  C1           = slice[13];
    uint8_t  H_mlp        = slice[14];
    uint8_t  num_hidden   = slice[15];
    float    max_residual = s6k_f16_to_f32(s6k_rd_u16(slice + 16));
    uint16_t reserved18   = s6k_rd_u16(slice + 18);

    if (reserved18 != 0u) {
        return S6K_ERR_FORMAT_INVALID_NTCB_FLAGS;
    }
    if (!isfinite(max_residual) || max_residual < 0.0f) {
        return S6K_ERR_FORMAT_NON_FINITE_FLOAT;
    }
    if (C0 != S6K_NTCB_C0 || C1 != S6K_NTCB_C1 || H_mlp != S6K_NTCB_H_MLP || num_hidden != S6K_NTCB_NUM_HIDDEN) {
        return S6K_ERR_FORMAT_INVALID_NTCB_CONFIG;
    }
    if (bits0 < S6K_LIMIT_MIN_NTCB_BITS || bits0 > S6K_LIMIT_MAX_NTCB_BITS
     || bits1 < S6K_LIMIT_MIN_NTCB_BITS || bits1 > S6K_LIMIT_MAX_NTCB_BITS) {
        return S6K_ERR_FORMAT_INVALID_NTCB_BITS;
    }
    if (W0 < S6K_LIMIT_MIN_NTCB_GRID_DIM || H0 < S6K_LIMIT_MIN_NTCB_GRID_DIM
     || W1 < S6K_LIMIT_MIN_NTCB_GRID_DIM || H1 < S6K_LIMIT_MIN_NTCB_GRID_DIM
     || W0 > S6K_LIMIT_MAX_NTCB_GRID_DIM || H0 > S6K_LIMIT_MAX_NTCB_GRID_DIM
     || W1 > S6K_LIMIT_MAX_NTCB_GRID_DIM || H1 > S6K_LIMIT_MAX_NTCB_GRID_DIM) {
        return S6K_ERR_FORMAT_INVALID_NTCB_DIMS;
    }

    uint64_t g0_layer_bytes64 = (uint64_t)W0 * (uint64_t)H0 * 4u;
    uint64_t g1_layer_bytes64 = (uint64_t)W1 * (uint64_t)H1 * 4u;
    if (4u * g0_layer_bytes64 + 2u * g1_layer_bytes64 > (uint64_t)S6K_LIMIT_MAX_NTCB_RGBA_BYTES) {
        return S6K_ERR_FORMAT_INVALID_NTCB_DIMS;
    }

    s6k_status rc = s6k_resolve_channel_slots(channel_mask, &out->slots);
    if (rc != S6K_OK) {
        return rc;
    }
    uint32_t k_ext = out->slots.ext_count;
    int border_clamp = (flags & S6K_NTCB_FLAG_BORDER_CLAMP) != 0u;
    int has_fine_nca = (flags & S6K_NTCB_FLAG_HAS_FINE_NCA) != 0u;
    int has_alpha    = (flags & S6K_NTCB_FLAG_ALPHA_META) != 0u;
    int has_emissive = (flags & S6K_NTCB_FLAG_EMISSIVE_HDR) != 0u;
    int has_ramp     = has_emissive && ((channel_mask & S6K_CHANNEL_EMISSIVE_RAMP) != 0u);

    size_t header_bytes = 20u
        + (size_t)(16u + k_ext * 2u) * 2u
        + (has_alpha ? 6u : 0u)
        + (has_emissive ? (2u + (has_ramp ? 18u : 0u)) : 0u)
        + (size_t)(16u * 2u + 8u * 2u) * 2u
        + (size_t)(64u * 4u + 16u * 2u) * 2u;
    if (slice_len < header_bytes + 4u) {
        return S6K_ERR_FORMAT_TRUNCATED_NTCB;
    }

    /* Structural framing scan BEFORE any heap allocation */
    size_t scan = header_bytes;
    uint32_t mlp_len = s6k_rd_u32(slice + scan);
    scan += 4u;
    if (mlp_len < 4u || (uint64_t)scan + (uint64_t)mlp_len > (uint64_t)slice_len) {
        return S6K_ERR_FORMAT_TRUNCATED_NTCB;
    }
    size_t mlp_off = scan;
    scan += mlp_len;

    size_t   g0_off[4];
    uint32_t g0_len[4];
    uint32_t g0_encoded_bytes = 0u;
    for (uint32_t grp = 0; grp < 4u; ++grp) {
        if (scan + 4u > slice_len) {
            return S6K_ERR_FORMAT_TRUNCATED_NTCB;
        }
        uint32_t gl = s6k_rd_u32(slice + scan);
        scan += 4u;
        if (is_raw_grids) {
            if ((uint64_t)gl != g0_layer_bytes64) {
                return S6K_ERR_FORMAT_NTCB_LENGTH_MISMATCH;
            }
            if ((uint64_t)scan + (uint64_t)gl > (uint64_t)slice_len) {
                return S6K_ERR_FORMAT_TRUNCATED_NTCB;
            }
        } else if (is_lz4_grids) {
            if (gl < 1u || (uint64_t)scan + (uint64_t)gl > (uint64_t)slice_len) {
                return S6K_ERR_FORMAT_TRUNCATED_NTCB;
            }
            if (g0_layer_bytes64 > (uint64_t)gl * 255u + 19u) {
                return S6K_ERR_FORMAT_INVALID_LZ4_STREAM;
            }
        } else if (gl < 32u || (uint64_t)scan + (uint64_t)gl > (uint64_t)slice_len) {
            return S6K_ERR_FORMAT_TRUNCATED_NTCB;
        }
        g0_off[grp] = scan;
        g0_len[grp] = gl;
        scan += gl;
        g0_encoded_bytes += 4u + gl;
    }

    size_t   g1_off[2];
    uint32_t g1_len[2];
    uint32_t g1_encoded_bytes = 0u;
    for (uint32_t grp = 0; grp < 2u; ++grp) {
        if (scan + 4u > slice_len) {
            return S6K_ERR_FORMAT_TRUNCATED_NTCB;
        }
        uint32_t gl = s6k_rd_u32(slice + scan);
        scan += 4u;
        if (is_raw_grids) {
            if ((uint64_t)gl != g1_layer_bytes64) {
                return S6K_ERR_FORMAT_NTCB_LENGTH_MISMATCH;
            }
            if ((uint64_t)scan + (uint64_t)gl > (uint64_t)slice_len) {
                return S6K_ERR_FORMAT_TRUNCATED_NTCB;
            }
        } else if (is_lz4_grids) {
            if (gl < 1u || (uint64_t)scan + (uint64_t)gl > (uint64_t)slice_len) {
                return S6K_ERR_FORMAT_TRUNCATED_NTCB;
            }
            if (g1_layer_bytes64 > (uint64_t)gl * 255u + 19u) {
                return S6K_ERR_FORMAT_INVALID_LZ4_STREAM;
            }
        } else if (gl < 32u || (uint64_t)scan + (uint64_t)gl > (uint64_t)slice_len) {
            return S6K_ERR_FORMAT_TRUNCATED_NTCB;
        }
        g1_off[grp] = scan;
        g1_len[grp] = gl;
        scan += gl;
        g1_encoded_bytes += 4u + gl;
    }

    if (scan != slice_len) {
        return S6K_ERR_FORMAT_NTCB_LENGTH_MISMATCH;
    }

    /* Preflight all 6 rANS32 group headers + Shannon lower bounds BEFORE allocating multi-MB grids! */
    if (!is_raw_grids && !is_lz4_grids) {
        for (uint32_t grp = 0; grp < 4u; ++grp) {
            rc = s6k_preflight_rans4_group(slice + g0_off[grp], g0_len[grp], W0, H0, bits0);
            if (rc != S6K_OK) return rc;
        }
        for (uint32_t grp = 0; grp < 2u; ++grp) {
            rc = s6k_preflight_rans4_group(slice + g1_off[grp], g1_len[grp], W1, H1, bits1);
            if (rc != S6K_OK) return rc;
        }
    }

    /* Parse all header f16 arrays (zero heap allocations!) */
    out->version = version;
    out->flags = flags;
    out->border_clamp = (uint8_t)(border_clamp ? 1u : 0u);
    out->has_fine_nca = (uint8_t)(has_fine_nca ? 1u : 0u);
    out->channel_mask = channel_mask;
    out->aux_type = (channel_mask & S6K_CHANNEL_METALLIC)
        ? (uint8_t)S6K_AUX_METALLIC
        : ((channel_mask & S6K_CHANNEL_THICKNESS) ? (uint8_t)S6K_AUX_TRANSLUCENCY : (uint8_t)S6K_AUX_NONE);
    out->w0 = W0; out->h0 = H0; out->c0 = C0; out->bits0 = bits0;
    out->w1 = W1; out->h1 = H1; out->c1 = C1; out->bits1 = bits1;
    out->h_mlp = H_mlp; out->num_hidden = num_hidden;
    out->max_residual = max_residual;
    out->alpha_cutoff = 0.5f;
    out->alpha_slope = 2.5f;
    out->alpha_coverage0 = 1.0f;
    out->emissive_intensity = 1.0f;

    float w0_s[64], b0[64], w1_s[64], b1[64], w2_s[16], b2[16];
    size_t pos = 20u;
    if ((rc = s6k_read_f16_arr(slice, &pos, out->out_mean, 8u)) != S6K_OK) return rc;
    if ((rc = s6k_read_f16_arr(slice, &pos, out->out_std, 8u)) != S6K_OK) return rc;
    if (k_ext > 0u) {
        if ((rc = s6k_read_f16_arr(slice, &pos, out->ext_mean, k_ext)) != S6K_OK) return rc;
        if ((rc = s6k_read_f16_arr(slice, &pos, out->ext_std, k_ext)) != S6K_OK) return rc;
    }
    if (has_alpha) {
        if ((rc = s6k_read_f16_checked(slice, &pos, &out->alpha_cutoff)) != S6K_OK) return rc;
        if ((rc = s6k_read_f16_checked(slice, &pos, &out->alpha_slope)) != S6K_OK) return rc;
        if ((rc = s6k_read_f16_checked(slice, &pos, &out->alpha_coverage0)) != S6K_OK) return rc;
    }
    if (has_emissive) {
        if ((rc = s6k_read_f16_checked(slice, &pos, &out->emissive_intensity)) != S6K_OK) return rc;
        if (has_ramp) {
            if ((rc = s6k_read_f16_arr(slice, &pos, out->emissive_ramp, 9u)) != S6K_OK) return rc;
        }
    }
    if ((rc = s6k_read_f16_arr(slice, &pos, out->g0_min, 16u)) != S6K_OK) return rc;
    if ((rc = s6k_read_f16_arr(slice, &pos, out->g0_scale, 16u)) != S6K_OK) return rc;
    if ((rc = s6k_read_f16_arr(slice, &pos, out->g1_min, 8u)) != S6K_OK) return rc;
    if ((rc = s6k_read_f16_arr(slice, &pos, out->g1_scale, 8u)) != S6K_OK) return rc;
    if ((rc = s6k_read_f16_arr(slice, &pos, w0_s, 64u)) != S6K_OK) return rc;
    if ((rc = s6k_read_f16_arr(slice, &pos, b0, 64u)) != S6K_OK) return rc;
    if ((rc = s6k_read_f16_arr(slice, &pos, w1_s, 64u)) != S6K_OK) return rc;
    if ((rc = s6k_read_f16_arr(slice, &pos, b1, 64u)) != S6K_OK) return rc;
    if ((rc = s6k_read_f16_arr(slice, &pos, w2_s, 16u)) != S6K_OK) return rc;
    if ((rc = s6k_read_f16_arr(slice, &pos, b2, 16u)) != S6K_OK) return rc;

    /* Decode MLP Q8 weights into stack buffers (8,704 B total -> still 0 heap allocations!) */
    int8_t w0_q[64 * 56];
    int8_t w1_q[64 * 64];
    int8_t w2_q[16 * 64];
    s6k_abac_seg mlp_segs[3];
    mlp_segs[0].len = 64u * 56u; mlp_segs[0].bits = 8u; mlp_segs[0].is_unsigned = 0u; mlp_segs[0].out = w0_q;
    mlp_segs[1].len = 64u * 64u; mlp_segs[1].bits = 8u; mlp_segs[1].is_unsigned = 0u; mlp_segs[1].out = w1_q;
    mlp_segs[2].len = 16u * 64u; mlp_segs[2].bits = 8u; mlp_segs[2].is_unsigned = 0u; mlp_segs[2].out = w2_q;

    rc = s6k_abac32_decode_symbols(slice + mlp_off, mlp_len, mlp_segs, 3u);
    if (rc != S6K_OK) {
        return rc;
    }

    /* Determine worker concurrency for the 6 independent RGBA groups */
    uint32_t num_workers = (max_threads == 0u) ? s6k_detect_cpu_threads() : max_threads;
    if (num_workers < 1u) {
        num_workers = 1u;
    } else if (num_workers > 6u) {
        num_workers = 6u;
    }
    if (is_raw_grids) {
        /* Plain memcpy is memory-bandwidth bound; keep single-threaded to avoid thread-spawn overhead */
        num_workers = 1u;
    }

    /* All preflights & MLP passed -> allocate output grids + optional rANS LUT pools on calling thread */
    uint32_t g0_layer_bytes = (uint32_t)g0_layer_bytes64;
    uint32_t g1_layer_bytes = (uint32_t)g1_layer_bytes64;
    out->g0_rgba_bytes = 4u * g0_layer_bytes;
    out->g1_rgba_bytes = 2u * g1_layer_bytes;
    out->u_ntc_count = S6K_NTCB_GPU_WORDS;
    out->pbr_weights_count = S6K_NCA_HEADER_WORDS;

    size_t lut_stride_u32 = 8u * S6K_NTCB_RANS_M;
    size_t lut_bytes = (!is_raw_grids && !is_lz4_grids)
        ? ((size_t)num_workers * lut_stride_u32 * sizeof(uint32_t))
        : 0u;
    uint32_t* lut_pool = (lut_bytes > 0u) ? (uint32_t*)s6k_mem_alloc(alloc, lut_bytes, 16u) : NULL;
    out->g0_rgba = (uint8_t*)s6k_mem_alloc(alloc, out->g0_rgba_bytes, 16u);
    out->g1_rgba = (uint8_t*)s6k_mem_alloc(alloc, out->g1_rgba_bytes, 16u);
    out->u_ntc_f32 = (float*)s6k_mem_alloc(alloc, (size_t)out->u_ntc_count * sizeof(float), 16u);
    out->pbr_weights_f32 = (float*)s6k_mem_alloc(alloc, (size_t)out->pbr_weights_count * sizeof(float), 16u);
    if ((lut_bytes > 0u && !lut_pool) || !out->g0_rgba || !out->g1_rgba || !out->u_ntc_f32 || !out->pbr_weights_f32) {
        s6k_mem_free(alloc, lut_pool, lut_bytes);
        s6k_free_ntcb_buffers(alloc, out);
        return S6K_ERR_OUT_OF_HOST_MEMORY;
    }

    uint32_t mul0 = s6k_unorm8_expand_mul(bits0);
    uint32_t mul1 = s6k_unorm8_expand_mul(bits1);
    uint8_t group_mode = is_raw_grids ? 1u : (is_lz4_grids ? 2u : 0u);

    s6k_ntcb_group_task tasks[6];
    for (uint32_t grp = 0u; grp < 4u; ++grp) {
        tasks[grp].src       = slice + g0_off[grp];
        tasks[grp].src_len   = g0_len[grp];
        tasks[grp].dst       = out->g0_rgba + (size_t)grp * g0_layer_bytes;
        tasks[grp].dst_bytes = g0_layer_bytes;
        tasks[grp].width     = W0;
        tasks[grp].height    = H0;
        tasks[grp].bits      = bits0;
        tasks[grp].mul       = mul0;
        tasks[grp].mode      = group_mode;
        tasks[grp].rc        = S6K_OK;
    }
    for (uint32_t grp = 0u; grp < 2u; ++grp) {
        tasks[4u + grp].src       = slice + g1_off[grp];
        tasks[4u + grp].src_len   = g1_len[grp];
        tasks[4u + grp].dst       = out->g1_rgba + (size_t)grp * g1_layer_bytes;
        tasks[4u + grp].dst_bytes = g1_layer_bytes;
        tasks[4u + grp].width     = W1;
        tasks[4u + grp].height    = H1;
        tasks[4u + grp].bits      = bits1;
        tasks[4u + grp].mul       = mul1;
        tasks[4u + grp].mode      = group_mode;
        tasks[4u + grp].rc        = S6K_OK;
    }

    if (num_workers == 1u) {
        s6k_ntcb_worker_ctx wctx;
        wctx.tasks    = tasks;
        wctx.lut_pool = lut_pool;
        wctx.count    = 6u;
        for (uint8_t i = 0u; i < 6u; ++i) {
            wctx.indices[i] = i;
        }
        s6k_run_ntcb_worker(&wctx);
    } else {
        s6k_ntcb_worker_ctx wctxs[6];
        uint64_t worker_load[6];
        for (uint32_t w = 0u; w < num_workers; ++w) {
            wctxs[w].tasks    = tasks;
            wctxs[w].lut_pool = (lut_pool != NULL) ? (lut_pool + (size_t)w * lut_stride_u32) : NULL;
            wctxs[w].count    = 0u;
            worker_load[w]    = 0u;
        }
        /* True greedy longest-processing-time-first static assignment:
         * sort groups descending by dst_bytes (tie-break src_len, then canonical idx)
         * so large G1 layers schedule ahead of smaller G0 layers. */
        uint8_t order[6] = { 0u, 1u, 2u, 3u, 4u, 5u };
        for (uint32_t si = 1u; si < 6u; ++si) {
            uint8_t key = order[si];
            uint32_t sj = si;
            while (sj > 0u) {
                uint8_t prev = order[sj - 1u];
                int heavier = (tasks[key].dst_bytes > tasks[prev].dst_bytes)
                    || (tasks[key].dst_bytes == tasks[prev].dst_bytes && tasks[key].src_len > tasks[prev].src_len);
                if (!heavier) {
                    break;
                }
                order[sj] = prev;
                sj--;
            }
            order[sj] = key;
        }
        for (uint32_t oi = 0u; oi < 6u; ++oi) {
            uint8_t idx = order[oi];
            uint32_t best_w = 0u;
            for (uint32_t w = 1u; w < num_workers; ++w) {
                if (worker_load[w] < worker_load[best_w]) {
                    best_w = w;
                }
            }
            wctxs[best_w].indices[wctxs[best_w].count++] = idx;
            worker_load[best_w] += (uint64_t)tasks[idx].dst_bytes;
        }

        /* Spawn num_workers - 1 OS threads and run worker 0 inline on the calling thread */
#if defined(_WIN32)
        HANDLE threads[5];
        uint32_t spawned_count = 0u;
        uint8_t spawned_flag[6] = { 0u, 0u, 0u, 0u, 0u, 0u };
        for (uint32_t w = 1u; w < num_workers; ++w) {
            if (wctxs[w].count == 0u) continue;
            HANDLE h = CreateThread(NULL, 0, s6k_ntcb_worker_win32, &wctxs[w], 0, NULL);
            if (h != NULL) {
                threads[spawned_count++] = h;
                spawned_flag[w] = 1u;
            }
        }
        s6k_run_ntcb_worker(&wctxs[0]);
        for (uint32_t w = 1u; w < num_workers; ++w) {
            if (wctxs[w].count > 0u && !spawned_flag[w]) {
                s6k_run_ntcb_worker(&wctxs[w]);
            }
        }
        if (spawned_count > 0u) {
            WaitForMultipleObjects((DWORD)spawned_count, threads, TRUE, INFINITE);
            for (uint32_t t = 0u; t < spawned_count; ++t) {
                CloseHandle(threads[t]);
            }
        }
#else
        pthread_t threads[5];
        uint32_t spawned_count = 0u;
        uint8_t spawned_flag[6] = { 0u, 0u, 0u, 0u, 0u, 0u };
        for (uint32_t w = 1u; w < num_workers; ++w) {
            if (wctxs[w].count == 0u) continue;
            if (pthread_create(&threads[spawned_count], NULL, s6k_ntcb_worker_posix, &wctxs[w]) == 0) {
                spawned_count++;
                spawned_flag[w] = 1u;
            }
        }
        s6k_run_ntcb_worker(&wctxs[0]);
        for (uint32_t w = 1u; w < num_workers; ++w) {
            if (wctxs[w].count > 0u && !spawned_flag[w]) {
                s6k_run_ntcb_worker(&wctxs[w]);
            }
        }
        for (uint32_t t = 0u; t < spawned_count; ++t) {
            pthread_join(threads[t], NULL);
        }
#endif
    }

    s6k_mem_free(alloc, lut_pool, lut_bytes);

    /* Check group errors in deterministic order (G0[0..3], G1[0..1]) */
    for (uint32_t idx = 0u; idx < 6u; ++idx) {
        if (tasks[idx].rc != S6K_OK) {
            s6k_free_ntcb_buffers(alloc, out);
            return tasks[idx].rc;
        }
    }

    /* Build uNtcF32 (8,896 floats) using exact IEEE-754 double intermediates */
    float* u = out->u_ntc_f32;
    double scale0_factor = 255.0 / (double)mul0;
    for (uint32_t i = 0; i < 16u; ++i) {
        u[i]       = (float)((double)out->g0_scale[i] * scale0_factor);
        u[16u + i] = out->g0_min[i];
    }
    double scale1_factor = 255.0 / (double)mul1;
    for (uint32_t i = 0; i < 8u; ++i) {
        u[32u + i] = (float)((double)out->g1_scale[i] * scale1_factor);
        u[40u + i] = out->g1_min[i];
    }
    for (uint32_t i = 0; i < 16u; ++i) {
        u[48u + i] = b2[i];
    }
    for (uint32_t h = 0; h < 64u; ++h) {
        double sc = (double)w0_s[h];
        uint32_t row = h * 56u;
        for (uint32_t i = 0; i < 56u; ++i) {
            u[64u + row + i] = (float)((double)w0_q[row + i] * sc);
        }
    }
    for (uint32_t h = 0; h < 64u; ++h) {
        u[3648u + h] = b0[h];
    }
    for (uint32_t j = 0; j < 64u; ++j) {
        double sc = (double)w1_s[j];
        uint32_t row = j * 64u;
        for (uint32_t k = 0; k < 64u; ++k) {
            u[3712u + row + k] = (float)((double)w1_q[row + k] * sc);
        }
    }
    for (uint32_t j = 0; j < 64u; ++j) {
        u[7808u + j] = b1[j];
    }
    for (uint32_t c = 0; c < 16u; ++c) {
        double sc = (double)w2_s[c];
        uint32_t src_row = c * 64u;
        for (uint32_t j = 0; j < 64u; ++j) {
            u[7872u + j * 16u + c] = (float)((double)w2_q[src_row + j] * sc);
        }
    }

    /* Build pbrWeightsF32 (256 floats) */
    float* pw = out->pbr_weights_f32;
    memset(pw, 0, (size_t)S6K_NCA_HEADER_WORDS * sizeof(float));
    for (uint32_t i = 0; i < 8u; ++i) {
        pw[i]      = out->out_mean[i];
        pw[8u + i] = out->out_std[i];
    }
    for (uint32_t i = 0; i < 4u; ++i) {
        pw[176u + i] = s6k_f32_or_zero(out->ext_mean[i]);
        pw[180u + i] = s6k_f32_or_zero(out->ext_std[i]);
    }
    pw[184] = (float)out->slots.metallic_slot;
    pw[185] = (float)out->slots.thickness_slot;
    pw[186] = (float)out->slots.opacity_slot;
    pw[187] = (float)out->slots.emissive_slot;
    pw[188] = (float)out->slots.aniso_slot;
    pw[189] = (float)out->slots.emissive_mode;
    pw[190] = out->emissive_intensity;
    pw[191] = (float)out->slots.channel_mask;
    for (uint32_t s = 0; s < 3u; ++s) {
        pw[192u + s * 4u + 0u] = s6k_f32_or_zero(out->emissive_ramp[s * 3u + 0u]);
        pw[192u + s * 4u + 1u] = s6k_f32_or_zero(out->emissive_ramp[s * 3u + 1u]);
        pw[192u + s * 4u + 2u] = s6k_f32_or_zero(out->emissive_ramp[s * 3u + 2u]);
        pw[192u + s * 4u + 3u] = 0.0f;
    }
    pw[204] = out->alpha_cutoff;
    pw[205] = out->alpha_slope;
    pw[206] = out->alpha_coverage0;
    pw[207] = 0.0f;

    int active_aux_slot = (out->slots.metallic_slot >= 0)
        ? out->slots.metallic_slot
        : ((out->slots.thickness_slot >= 0) ? out->slots.thickness_slot : 0);
    out->aux_mean = (out->aux_type > 0u) ? out->ext_mean[active_aux_slot] : 0.0f;
    out->aux_std  = (out->aux_type > 0u) ? out->ext_std[active_aux_slot]  : 0.0f;
    out->mlp_encoded_bytes = mlp_len;
    out->g0_encoded_bytes = g0_encoded_bytes;
    out->g1_encoded_bytes = g1_encoded_bytes;
    out->total_encoded_bytes = (uint32_t)slice_len;
    return S6K_OK;
}

/* =========================================================================
 * Optional Dual-Scale Meso Detail Tile Decoder ("MESO", codec = 5, Wave 7 2.2)
 * ========================================================================= */
static int s6k_is_pow2_in_range(uint32_t n, uint32_t lo, uint32_t hi) {
    return n >= lo && n <= hi && (n & (n - 1u)) == 0u;
}

static s6k_status s6k_decode_meso(
    const uint8_t*       slice,
    size_t               slice_len,
    const s6k_allocator* alloc,
    s6k_meso_section*    out
) {
    memset(out, 0, sizeof(*out));
    if (slice_len < S6K_LIMIT_MESO_HEADER_BYTES) {
        return S6K_ERR_FORMAT_TRUNCATED_MESO;
    }

    float    tile_mm      = s6k_rd_f32(slice + 0u);
    float    normal_range = s6k_rd_f32(slice + 4u);
    uint16_t width        = s6k_rd_u16(slice + 8u);
    uint16_t height       = s6k_rd_u16(slice + 10u);
    uint32_t codec        = s6k_rd_u32(slice + 12u);

    if (!isfinite(tile_mm) || !isfinite(normal_range)) {
        return S6K_ERR_FORMAT_NON_FINITE_FLOAT;
    }
    if (tile_mm <= 0.0f || normal_range <= 0.0f || normal_range > 1.0f) {
        return S6K_ERR_FORMAT_INVALID_MESO_HEADER;
    }
    if (!s6k_is_pow2_in_range(width, S6K_LIMIT_MIN_MESO_DIM, S6K_LIMIT_MAX_MESO_DIM)
     || !s6k_is_pow2_in_range(height, S6K_LIMIT_MIN_MESO_DIM, S6K_LIMIT_MAX_MESO_DIM)) {
        return S6K_ERR_FORMAT_INVALID_MESO_DIMS;
    }
    if (codec != S6K_MESO_CODEC_RAW && codec != S6K_MESO_CODEC_LZ4) {
        return S6K_ERR_FORMAT_INVALID_MESO_HEADER;
    }

    uint32_t expected_bytes = (uint32_t)width * (uint32_t)height * 4u;
    const uint8_t* payload  = slice + S6K_LIMIT_MESO_HEADER_BYTES;
    size_t payload_len      = slice_len - S6K_LIMIT_MESO_HEADER_BYTES;

    if (codec == S6K_MESO_CODEC_RAW) {
        if (payload_len != (size_t)expected_bytes) {
            return S6K_ERR_FORMAT_MESO_LENGTH_MISMATCH;
        }
    } else {
        if (payload_len < 1u || (uint64_t)expected_bytes > (uint64_t)payload_len * 255u + 19u) {
            return S6K_ERR_FORMAT_INVALID_LZ4_STREAM;
        }
    }

    uint8_t* rgba = (uint8_t*)s6k_mem_alloc(alloc, expected_bytes, 16u);
    if (!rgba) {
        return S6K_ERR_OUT_OF_HOST_MEMORY;
    }

    if (codec == S6K_MESO_CODEC_RAW) {
        memcpy(rgba, payload, expected_bytes);
    } else {
        s6k_status rc = s6k_lz4_decode_block(payload, payload_len, rgba, expected_bytes);
        if (rc != S6K_OK) {
            s6k_mem_free(alloc, rgba, expected_bytes);
            return rc;
        }
    }

    out->meso_tile_mm      = tile_mm;
    out->meso_normal_range = normal_range;
    out->width             = width;
    out->height            = height;
    out->payload_codec     = codec;
    out->rgba_bytes        = expected_bytes;
    out->rgba              = rgba;
    out->encoded_bytes     = (uint32_t)slice_len;
    return S6K_OK;
}

/* =========================================================================
 * Full .s6k Container Decoder & Destructor
 * ========================================================================= */
typedef struct s6k_dir_entry {
    uint32_t fourcc;
    uint16_t codec;
    uint16_t words;
    uint32_t offset;
    uint32_t length;
    int      is_core;
} s6k_dir_entry;

void s6k_preset_free(s6k_preset* preset) {
    if (!preset) {
        return;
    }
    s6k_allocator alloc = preset->allocator;
    if (preset->has_ncap && preset->ncap.gpu_weights_f32) {
        s6k_mem_free(&alloc, preset->ncap.gpu_weights_f32, (size_t)preset->ncap.gpu_weights_count * sizeof(float));
        preset->ncap.gpu_weights_f32 = NULL;
    }
    if (preset->has_ntcb) {
        s6k_free_ntcb_buffers(&alloc, &preset->ntcb);
    }
    if (preset->has_meso && preset->meso.rgba) {
        s6k_mem_free(&alloc, preset->meso.rgba, preset->meso.rgba_bytes);
        preset->meso.rgba = NULL;
    }
    for (uint32_t i = 0; i < preset->float_section_count; ++i) {
        if (preset->float_sections[i].data) {
            s6k_mem_free(&alloc, preset->float_sections[i].data, (size_t)preset->float_sections[i].words * sizeof(float));
            preset->float_sections[i].data = NULL;
        }
    }
    s6k_mem_free(&alloc, preset, sizeof(s6k_preset));
}

const s6k_float_section* s6k_preset_find_float_section(const s6k_preset* preset, uint32_t fourcc) {
    if (!preset) {
        return NULL;
    }
    for (uint32_t i = 0; i < preset->float_section_count; ++i) {
        if (preset->float_sections[i].fourcc == fourcc) {
            return &preset->float_sections[i];
        }
    }
    return NULL;
}

static s6k_status s6k_decode_impl(
    const uint8_t*       data,
    size_t               size,
    const s6k_allocator* allocator,
    uint32_t             max_threads,
    s6k_preset**         out_preset
) {
    if (!out_preset) {
        return S6K_ERR_INVALID_ARG;
    }
    *out_preset = NULL;

    s6k_allocator alloc;
    s6k_status rc = s6k_resolve_allocator(allocator, &alloc);
    if (rc != S6K_OK) {
        return rc;
    }
    if (!data) {
        return S6K_ERR_FORMAT_INVALID_INPUT;
    }
    if (size < S6K_LIMIT_HEADER_BYTES) {
        return S6K_ERR_FORMAT_TRUNCATED_HEADER;
    }
    if (size > S6K_LIMIT_MAX_FILE_BYTES) {
        return S6K_ERR_FORMAT_FILE_TOO_LARGE;
    }

    uint32_t magic = s6k_rd_u32(data + 0x00);
    if (magic != S6K_MAGIC) {
        return S6K_ERR_FORMAT_BAD_MAGIC;
    }
    uint16_t major = s6k_rd_u16(data + 0x04);
    uint16_t minor = s6k_rd_u16(data + 0x06);
    if (major != S6K_VERSION_MAJOR) {
        return S6K_ERR_FORMAT_UNSUPPORTED_VERSION;
    }

    uint16_t profile = s6k_rd_u16(data + 0x08);
    if (profile > S6K_PROFILE_NTC_1536K) {
        return S6K_ERR_FORMAT_INVALID_PROFILE;
    }
    uint16_t flags       = s6k_rd_u16(data + 0x0A);
    uint32_t total_bytes = s6k_rd_u32(data + 0x0C);
    if ((size_t)total_bytes != size) {
        return S6K_ERR_FORMAT_SIZE_MISMATCH;
    }

    uint32_t expected_crc = s6k_rd_u32(data + 0x10);
    uint32_t actual_crc   = s6k_crc32c(data + 0x14, size - 0x14u);
    if (expected_crc != actual_crc) {
        return S6K_ERR_FORMAT_CRC_MISMATCH;
    }

    uint32_t seed            = s6k_rd_u32(data + 0x14);
    uint16_t native_res_log2 = s6k_rd_u16(data + 0x18);
    uint16_t halo_px         = s6k_rd_u16(data + 0x1A);
    uint16_t section_count   = s6k_rd_u16(data + 0x1C);
    uint16_t core_words      = s6k_rd_u16(data + 0x1E);
    float    phys_size_m     = s6k_rd_f32(data + 0x20);
    float    height_scale_m  = s6k_rd_f32(data + 0x24);

    if (native_res_log2 > S6K_LIMIT_MAX_NATIVE_RES_LOG2) {
        return S6K_ERR_FORMAT_INVALID_HEADER;
    }
    if (halo_px > S6K_LIMIT_MAX_HALO_PX) {
        return S6K_ERR_FORMAT_INVALID_HEADER;
    }
    if (core_words != S6K_CORE_WORDS) {
        return S6K_ERR_FORMAT_INVALID_CORE_WORDS;
    }
    if (!isfinite(phys_size_m) || !isfinite(height_scale_m)) {
        return S6K_ERR_FORMAT_NON_FINITE_FLOAT;
    }
    if (section_count < 1u || section_count > S6K_LIMIT_MAX_SECTIONS) {
        return S6K_ERR_FORMAT_INVALID_SECTION_COUNT;
    }

    uint32_t dir_end = S6K_LIMIT_HEADER_BYTES + (uint32_t)section_count * S6K_LIMIT_DIR_ENTRY_BYTES;
    if (dir_end > total_bytes) {
        return S6K_ERR_FORMAT_TRUNCATED_DIRECTORY;
    }

    /* Upfront directory validation (0 heap allocations) */
    s6k_dir_entry dir[S6K_LIMIT_MAX_SECTIONS];
    int has_core = 0;

    for (uint32_t i = 0; i < section_count; ++i) {
        size_t off_dir = S6K_LIMIT_HEADER_BYTES + (size_t)i * S6K_LIMIT_DIR_ENTRY_BYTES;
        uint32_t fourcc = s6k_rd_u32(data + off_dir + 0u);
        uint16_t codec  = s6k_rd_u16(data + off_dir + 4u);
        uint16_t words  = s6k_rd_u16(data + off_dir + 6u);
        uint32_t offset = s6k_rd_u32(data + off_dir + 8u);
        uint32_t length = s6k_rd_u32(data + off_dir + 12u);
        int is_core = (fourcc == S6K_FOURCC_CORE);

        for (uint32_t prev = 0; prev < i; ++prev) {
            if (dir[prev].fourcc == fourcc) {
                return S6K_ERR_FORMAT_DUPLICATE_SECTION;
            }
        }
        if (codec > S6K_CODEC_MESO_TILE) {
            return S6K_ERR_FORMAT_UNSUPPORTED_CODEC;
        }
        if (offset < dir_end || offset > total_bytes || length == 0u
         || (uint64_t)offset + (uint64_t)length > (uint64_t)total_bytes) {
            return S6K_ERR_FORMAT_SECTION_OUT_OF_BOUNDS;
        }

        if (is_core) {
            has_core = 1;
            if (codec != S6K_CODEC_RAW_F32 && codec != S6K_CODEC_F16_DELTA_TRANSPOSE && codec != S6K_CODEC_ABAC32_F16) {
                return S6K_ERR_FORMAT_INVALID_SECTION_CODEC;
            }
            if (words != S6K_CORE_WORDS) {
                return S6K_ERR_FORMAT_INVALID_CORE_WORDS;
            }
        }

        if (codec == S6K_CODEC_ABAC32_NCAP) {
            if (fourcc != S6K_FOURCC_NCAP) {
                return S6K_ERR_FORMAT_INVALID_SECTION_CODEC;
            }
            if (words > S6K_LIMIT_MAX_SECTION_WORDS) {
                return S6K_ERR_FORMAT_INVALID_SECTION_WORDS;
            }
        } else if (codec == S6K_CODEC_RANS_NTCB) {
            if (fourcc != S6K_FOURCC_NTCB) {
                return S6K_ERR_FORMAT_INVALID_SECTION_CODEC;
            }
            if (words != 0u) {
                return S6K_ERR_FORMAT_INVALID_SECTION_WORDS;
            }
        } else if (codec == S6K_CODEC_MESO_TILE) {
            if (fourcc != S6K_FOURCC_MESO) {
                return S6K_ERR_FORMAT_INVALID_SECTION_CODEC;
            }
            if (words != 0u) {
                return S6K_ERR_FORMAT_INVALID_SECTION_WORDS;
            }
        } else if (codec == S6K_CODEC_RAW_F32) {
            if (words < 1u || words > S6K_LIMIT_MAX_F32_SECTION_WORDS) {
                return S6K_ERR_FORMAT_INVALID_SECTION_WORDS;
            }
            if (length != (uint32_t)words * 4u) {
                return S6K_ERR_FORMAT_RAW_F32_LENGTH_MISMATCH;
            }
        } else if (codec == S6K_CODEC_F16_DELTA_TRANSPOSE) {
            if (words < 1u || words > S6K_LIMIT_MAX_F32_SECTION_WORDS) {
                return S6K_ERR_FORMAT_INVALID_SECTION_WORDS;
            }
            if (length != (uint32_t)words * 2u) {
                return S6K_ERR_FORMAT_F16_LENGTH_MISMATCH;
            }
        } else if (codec == S6K_CODEC_ABAC32_F16) {
            if (words < 1u || words > S6K_LIMIT_MAX_F32_SECTION_WORDS) {
                return S6K_ERR_FORMAT_INVALID_SECTION_WORDS;
            }
            if (length < 4u) {
                return S6K_ERR_FORMAT_TRUNCATED_ABAC32;
            }
        }

        dir[i].fourcc = fourcc;
        dir[i].codec = codec;
        dir[i].words = words;
        dir[i].offset = offset;
        dir[i].length = length;
        dir[i].is_core = is_core;
    }

    if (!has_core) {
        return S6K_ERR_FORMAT_MISSING_CORE;
    }

    /* Decode sections in exact directory order into local staging, keeping heap allocs 0 until section preflight passes */
    s6k_preset tmp;
    memset(&tmp, 0, sizeof(tmp));
    tmp.allocator = alloc;
    tmp.magic = magic;
    tmp.version_major = major;
    tmp.version_minor = minor;
    tmp.profile = profile;
    tmp.flags = flags;
    tmp.total_bytes = total_bytes;
    tmp.crc32c = actual_crc;
    tmp.seed = seed;
    tmp.native_res_log2 = native_res_log2;
    tmp.halo_px = halo_px;
    tmp.core_words = core_words;
    tmp.phys_size_m = phys_size_m;
    tmp.height_scale_m = height_scale_m;

    uint8_t slen = 0u;
    while (slen < 24u && data[0x28u + slen] != 0u) {
        tmp.slug[slen] = (char)data[0x28u + slen];
        slen++;
    }
    tmp.slug[slen] = '\0';
    tmp.slug_len = slen;

    uint8_t abac_plane_buf[S6K_LIMIT_MAX_F32_SECTION_WORDS * 2];
    float   f32_scratch[S6K_LIMIT_MAX_F32_SECTION_WORDS];

    for (uint32_t i = 0; i < section_count; ++i) {
        const s6k_dir_entry* e = &dir[i];
        const uint8_t* slice = data + e->offset;

        if (e->codec == S6K_CODEC_ABAC32_NCAP) {
            rc = s6k_decode_ncap(slice, e->length, &alloc, &tmp.ncap);
            if (rc != S6K_OK) {
                goto fail_cleanup;
            }
            tmp.has_ncap = 1u;
            uint32_t expected_v5 = tmp.ncap.gpu_weights_count;
            uint32_t body_words = (uint32_t)tmp.ncap.hidden_h * (80u + (uint32_t)tmp.ncap.num_levels + 1u);
            int valid_legacy = !tmp.ncap.is_v5 && (e->words == 160u + body_words || e->words == 144u + body_words);
            if (e->words != 0u && e->words != expected_v5 && !valid_legacy) {
                rc = S6K_ERR_FORMAT_INVALID_SECTION_WORDS;
                goto fail_cleanup;
            }
        } else if (e->codec == S6K_CODEC_RANS_NTCB) {
            rc = s6k_decode_ntcb(slice, e->length, &alloc, max_threads, &tmp.ntcb);
            if (rc != S6K_OK) {
                goto fail_cleanup;
            }
            tmp.has_ntcb = 1u;
        } else if (e->codec == S6K_CODEC_MESO_TILE) {
            rc = s6k_decode_meso(slice, e->length, &alloc, &tmp.meso);
            if (rc != S6K_OK) {
                goto fail_cleanup;
            }
            tmp.has_meso = 1u;
        } else {
            float* dst = e->is_core ? tmp.core_f32 : f32_scratch;
            if (e->codec == S6K_CODEC_RAW_F32) {
                for (uint32_t k = 0; k < e->words; ++k) {
                    float v = s6k_rd_f32(slice + (size_t)k * 4u);
                    if (!isfinite(v)) {
                        rc = S6K_ERR_FORMAT_NON_FINITE_FLOAT;
                        goto fail_cleanup;
                    }
                    dst[k] = v;
                }
            } else if (e->codec == S6K_CODEC_F16_DELTA_TRANSPOSE) {
                rc = s6k_decode_f16_plane(slice, e->length, e->words, e->is_core, dst);
                if (rc != S6K_OK) {
                    goto fail_cleanup;
                }
            } else { /* S6K_CODEC_ABAC32_F16 */
                size_t plane_len = (size_t)e->words * 2u;
                rc = s6k_abac32_decode_bytes(slice, e->length, abac_plane_buf, plane_len);
                if (rc != S6K_OK) {
                    goto fail_cleanup;
                }
                rc = s6k_decode_f16_plane(abac_plane_buf, plane_len, e->words, e->is_core, dst);
                if (rc != S6K_OK) {
                    goto fail_cleanup;
                }
            }

            if (!e->is_core) {
                float* sec_buf = (float*)s6k_mem_alloc(&alloc, (size_t)e->words * sizeof(float), 16u);
                if (!sec_buf) {
                    rc = S6K_ERR_OUT_OF_HOST_MEMORY;
                    goto fail_cleanup;
                }
                memcpy(sec_buf, f32_scratch, (size_t)e->words * sizeof(float));
                s6k_float_section* fs = &tmp.float_sections[tmp.float_section_count++];
                fs->fourcc = e->fourcc;
                fs->codec = e->codec;
                fs->words = e->words;
                fs->encoded_bytes = e->length;
                fs->data = sec_buf;
            }
        }

        s6k_section_stat* st = &tmp.section_stats[tmp.section_stat_count++];
        st->fourcc = e->fourcc;
        st->codec = e->codec;
        st->words = e->words;
        st->encoded_bytes = e->length;
    }

    s6k_preset* out = (s6k_preset*)s6k_mem_alloc(&alloc, sizeof(s6k_preset), 16u);
    if (!out) {
        rc = S6K_ERR_OUT_OF_HOST_MEMORY;
        goto fail_cleanup;
    }
    *out = tmp;
    *out_preset = out;
    return S6K_OK;

fail_cleanup:
    if (tmp.has_ncap && tmp.ncap.gpu_weights_f32) {
        s6k_mem_free(&alloc, tmp.ncap.gpu_weights_f32, (size_t)tmp.ncap.gpu_weights_count * sizeof(float));
    }
    if (tmp.has_ntcb) {
        s6k_free_ntcb_buffers(&alloc, &tmp.ntcb);
    }
    if (tmp.has_meso && tmp.meso.rgba) {
        s6k_mem_free(&alloc, tmp.meso.rgba, tmp.meso.rgba_bytes);
    }
    for (uint32_t j = 0; j < tmp.float_section_count; ++j) {
        if (tmp.float_sections[j].data) {
            s6k_mem_free(&alloc, tmp.float_sections[j].data, (size_t)tmp.float_sections[j].words * sizeof(float));
        }
    }
    return rc;
}

uint32_t s6k_sdk_version_packed(void) {
    return (S6K_SDK_VERSION_MAJOR << 16)
         | (S6K_SDK_VERSION_MINOR << 8)
         | S6K_SDK_VERSION_PATCH;
}

uint32_t s6k_preset_struct_size(void) {
    return (uint32_t)sizeof(s6k_preset);
}

int s6k_abi_compatible(uint32_t header_abi_version, size_t header_preset_size) {
    const size_t min_v70_size = offsetof(s6k_preset, allocator) + sizeof(((const s6k_preset*)0)->allocator);
    return (header_abi_version == S6K_CORE_ABI_VERSION
            && (header_preset_size == min_v70_size
                || header_preset_size == sizeof(s6k_preset))) ? 1 : 0;
}

s6k_status s6k_decode(
    const uint8_t*       data,
    size_t               size,
    const s6k_allocator* allocator,
    s6k_preset**         out_preset
) {
    return s6k_decode_impl(data, size, allocator, 1u, out_preset);
}

s6k_status s6k_decode_checked(
    const uint8_t*       data,
    size_t               size,
    const s6k_allocator* allocator,
    uint32_t             header_abi_version,
    size_t               header_preset_size,
    s6k_preset**         out_preset
) {
    if (!out_preset) {
        return S6K_ERR_INVALID_ARG;
    }
    *out_preset = NULL;
    if (!s6k_abi_compatible(header_abi_version, header_preset_size)) {
        return S6K_ERR_ABI_MISMATCH;
    }
    return s6k_decode_impl(data, size, allocator, 1u, out_preset);
}

s6k_status s6k_decode_parallel(
    const uint8_t*       data,
    size_t               size,
    const s6k_allocator* allocator,
    uint32_t             max_threads,
    s6k_preset**         out_preset
) {
    return s6k_decode_impl(data, size, allocator, max_threads, out_preset);
}
