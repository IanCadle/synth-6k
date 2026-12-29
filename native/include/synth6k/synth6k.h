/*
 * Synth-6K v7.1 Native SDK — Core C11 Flat ABI (native/include/synth6k/synth6k.h)
 *
 * - Zero external dependencies, pure C11 header (C and C++20 compatible).
 * - Bit-exact S6K2 container decoder (CORE, HARM, ATOM, MPDE, OT3P, NCAP v3.1-v5, NTCB v6, MESO v7.1).
 * - Castagnoli CRC32C, channel slot resolver, and procedural micro-detail helpers.
 * - Custom allocator hooks for engine arena/memory-ledger integration.
 */

#ifndef SYNTH6K_SYNTH6K_H
#define SYNTH6K_SYNTH6K_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* =========================================================================
 * Symbol Export & Versioning
 * ========================================================================= */
#if defined(_WIN32) || defined(__CYGWIN__)
  #if defined(S6K_BUILD_SHARED)
    #define S6K_API __declspec(dllexport)
  #elif defined(S6K_USE_SHARED)
    #define S6K_API __declspec(dllimport)
  #else
    #define S6K_API
  #endif
#elif defined(__GNUC__) && __GNUC__ >= 4
  #if defined(S6K_BUILD_SHARED)
    #define S6K_API __attribute__((visibility("default")))
  #else
    #define S6K_API
  #endif
#else
  #define S6K_API
#endif

#define S6K_SDK_VERSION_MAJOR 7u
#define S6K_SDK_VERSION_MINOR 1u
#define S6K_SDK_VERSION_PATCH 5u

/** Core struct/ABI contract version (bumped only on breaking binary layout changes). */
#define S6K_CORE_ABI_VERSION  1u

/* =========================================================================
 * Container Format Constants & Hard Security Limits
 * ========================================================================= */
#define S6K_MAGIC               0x324B3653u /* "S6K2" little-endian */
#define S6K_VERSION_MAJOR       2u
#define S6K_VERSION_MINOR       0u

#define S6K_CORE_WORDS          2176u
#define S6K_NCA_HEADER_WORDS    256u
#define S6K_HARMONIC_MAX        6u
#define S6K_NTCB_C0             16u
#define S6K_NTCB_C1             8u
#define S6K_NTCB_H_MLP          64u
#define S6K_NTCB_NUM_HIDDEN     2u
#define S6K_NTCB_GPU_WORDS      8896u
#define S6K_NTCB_RANS_M         4096u
#define S6K_NTCB_RANS_L         0x8000u

#define S6K_LIMIT_HEADER_BYTES          64u
#define S6K_LIMIT_DIR_ENTRY_BYTES       16u
#define S6K_LIMIT_MAX_FILE_BYTES        (16u * 1024u * 1024u)
#define S6K_LIMIT_MAX_SECTIONS          16u
#define S6K_LIMIT_MAX_F32_SECTION_WORDS 4096u
#define S6K_LIMIT_MAX_SECTION_WORDS     32768u
#define S6K_LIMIT_MIN_NCAP_H            8u
#define S6K_LIMIT_MAX_NCAP_H            256u
#define S6K_LIMIT_MIN_NCAP_L            1u
#define S6K_LIMIT_MAX_NCAP_L            8u
#define S6K_LIMIT_MAX_NATIVE_RES_LOG2   16u
#define S6K_LIMIT_MAX_HALO_PX           1024u
#define S6K_LIMIT_MAX_ABAC_RAW_BYTES    (1024u * 1024u)
#define S6K_LIMIT_MAX_RANS_PIXELS       (2048u * 2048u)
#define S6K_LIMIT_MAX_NTCB_RGBA_BYTES   (96u * 1024u * 1024u)
#define S6K_LIMIT_MIN_NTCB_GRID_DIM     16u
#define S6K_LIMIT_MAX_NTCB_GRID_DIM     2048u
#define S6K_LIMIT_MIN_NTCB_BITS         2u
#define S6K_LIMIT_MAX_NTCB_BITS         8u
#define S6K_LIMIT_MESO_HEADER_BYTES     16u
#define S6K_LIMIT_MIN_MESO_DIM          16u
#define S6K_LIMIT_MAX_MESO_DIM          512u
#define S6K_LIMIT_MAX_MESO_RGBA_BYTES   (512u * 512u * 4u)

/* FourCC Section Identifiers (little-endian uint32) */
#define S6K_FOURCC_CORE 0x45524F43u /* "CORE" */
#define S6K_FOURCC_HARM 0x4D524148u /* "HARM" */
#define S6K_FOURCC_ATOM 0x4D4F5441u /* "ATOM" */
#define S6K_FOURCC_MPDE 0x4544504Du /* "MPDE" */
#define S6K_FOURCC_OT3P 0x5033544Fu /* "OT3P" */
#define S6K_FOURCC_NCAP 0x5041434Eu /* "NCAP" */
#define S6K_FOURCC_NTCB 0x4243544Eu /* "NTCB" */
#define S6K_FOURCC_MESO 0x4F53454Du /* "MESO" */

/* Profiles */
typedef enum s6k_profile {
    S6K_PROFILE_CLASSIC_6K     = 0,
    S6K_PROFILE_ULTRA_16K      = 1,
    S6K_PROFILE_BLUEPRINT_160K = 2,
    S6K_PROFILE_NTC_1536K      = 3
} s6k_profile;

/* Section Codecs */
typedef enum s6k_section_codec {
    S6K_CODEC_RAW_F32             = 0,
    S6K_CODEC_F16_DELTA_TRANSPOSE = 1,
    S6K_CODEC_ABAC32_F16          = 2,
    S6K_CODEC_ABAC32_NCAP         = 3,
    S6K_CODEC_RANS_NTCB           = 4,
    S6K_CODEC_MESO_TILE           = 5
} s6k_section_codec;

/* Legacy Aux Types */
typedef enum s6k_aux_type {
    S6K_AUX_NONE         = 0,
    S6K_AUX_METALLIC     = 1,
    S6K_AUX_TRANSLUCENCY = 2
} s6k_aux_type;

/* Extended PBR Channel Bitflags (g2 sequential slots, <= 4 channels total) */
typedef enum s6k_channel_mask_bits {
    S6K_CHANNEL_NONE          = 0x00,
    S6K_CHANNEL_METALLIC      = 0x01,
    S6K_CHANNEL_THICKNESS     = 0x02,
    S6K_CHANNEL_OPACITY       = 0x04,
    S6K_CHANNEL_EMISSIVE_RAMP = 0x08,
    S6K_CHANNEL_EMISSIVE_RGB  = 0x10,
    S6K_CHANNEL_ANISOTROPY    = 0x20
} s6k_channel_mask_bits;

/* Emissive Modes */
typedef enum s6k_emissive_mode {
    S6K_EMISSIVE_NONE      = 0,
    S6K_EMISSIVE_RAMP4     = 1,
    S6K_EMISSIVE_RGB_YCOCG = 2
} s6k_emissive_mode;

/* NCAP Section Flags */
#define S6K_NCAP_FLAG_WBITS_MASK     0x03u
#define S6K_NCAP_FLAG_MULTI_HARMONIC 0x04u
#define S6K_NCAP_FLAG_ALPHA_META     0x08u
#define S6K_NCAP_FLAG_EMISSIVE_HDR   0x10u
#define S6K_NCAP_FLAG_V5             0x80u

/* NTCB Section Flags */
#define S6K_NTCB_FLAG_BORDER_CLAMP   0x01u
#define S6K_NTCB_FLAG_HAS_FINE_NCA   0x02u
#define S6K_NTCB_FLAG_ALPHA_META     0x04u
#define S6K_NTCB_FLAG_EMISSIVE_HDR   0x08u
#define S6K_NTCB_FLAG_RAW_GRIDS      0x10u /* Uncompressed RGBA8 grids (mutually exclusive with LZ4_GRIDS) */
#define S6K_NTCB_FLAG_LZ4_GRIDS      0x20u /* LZ4-block compressed RGBA8 grids (mutually exclusive with RAW_GRIDS) */

/* Optional MESO Tile Payload Codecs */
#define S6K_MESO_CODEC_RAW           0u
#define S6K_MESO_CODEC_LZ4           1u

/* Procedural Micro-Detail Modes */
typedef enum s6k_micro_detail_mode {
    S6K_MICRO_DETAIL_OFF      = 0,
    S6K_MICRO_DETAIL_GRANULAR = 1,
    S6K_MICRO_DETAIL_FIBROUS  = 2,
    S6K_MICRO_DETAIL_GLAZE    = 3,
    S6K_MICRO_DETAIL_AUTO     = -1
} s6k_micro_detail_mode;

/* =========================================================================
 * Status & Error Codes (1-to-1 Parity with JS S6kFormatError + GPU Runtime)
 * ========================================================================= */
typedef enum s6k_status {
    S6K_OK = 0,

    /* General / Runtime / GPU Backend Errors (1..99) */
    S6K_ERR_INVALID_ARG               = 1,
    S6K_ERR_UNSUPPORTED_LEGACY_CORE   = 2,
    S6K_ERR_FEATURE_NOT_ENABLED       = 3,
    S6K_ERR_DESCRIPTOR_HEAP_EXHAUSTED = 4,
    S6K_ERR_OUT_OF_HOST_MEMORY        = 5,
    S6K_ERR_OUT_OF_DEVICE_MEMORY      = 6,
    S6K_ERR_DEVICE_LOST               = 7,
    S6K_ERR_API_FAILURE               = 8,
    S6K_ERR_ABI_MISMATCH              = 9,
    S6K_ERR_TIMEOUT                   = 10,

    /* Format / Codec Validation Errors (100.., 1-to-1 with JS S6kFormatError.code) */
    S6K_ERR_FORMAT_BAD_MAGIC               = 100,
    S6K_ERR_FORMAT_CRC_MISMATCH            = 101,
    S6K_ERR_FORMAT_DUPLICATE_SECTION       = 102,
    S6K_ERR_FORMAT_F16_LENGTH_MISMATCH     = 103,
    S6K_ERR_FORMAT_FILE_TOO_LARGE          = 104,
    S6K_ERR_FORMAT_INVALID_ABAC_LEN        = 105,
    S6K_ERR_FORMAT_INVALID_ABAC_SEGMENTS   = 106,
    S6K_ERR_FORMAT_INVALID_CHANNEL_MASK    = 107,
    S6K_ERR_FORMAT_INVALID_CORE_WORDS      = 108,
    S6K_ERR_FORMAT_INVALID_HEADER          = 109,
    S6K_ERR_FORMAT_INVALID_INPUT           = 110,
    S6K_ERR_FORMAT_INVALID_NCAP_DIMS       = 111,
    S6K_ERR_FORMAT_INVALID_NCAP_FLAGS      = 112,
    S6K_ERR_FORMAT_INVALID_NTCB_BITS       = 113,
    S6K_ERR_FORMAT_INVALID_NTCB_CONFIG     = 114,
    S6K_ERR_FORMAT_INVALID_NTCB_DIMS       = 115,
    S6K_ERR_FORMAT_INVALID_NTCB_FLAGS      = 116,
    S6K_ERR_FORMAT_INVALID_PROFILE         = 117,
    S6K_ERR_FORMAT_INVALID_RANS_BITS       = 118,
    S6K_ERR_FORMAT_INVALID_RANS_DIMS       = 119,
    S6K_ERR_FORMAT_INVALID_RANS_DST        = 120,
    S6K_ERR_FORMAT_INVALID_RANS_MODE       = 121,
    S6K_ERR_FORMAT_INVALID_RANS_STATE      = 122,
    S6K_ERR_FORMAT_INVALID_RANS_STREAM     = 123,
    S6K_ERR_FORMAT_INVALID_RANS_SUM        = 124,
    S6K_ERR_FORMAT_INVALID_RANS_SYMBOL     = 125,
    S6K_ERR_FORMAT_INVALID_RANS_TABLE      = 126,
    S6K_ERR_FORMAT_INVALID_RANS_TERMINAL   = 127,
    S6K_ERR_FORMAT_INVALID_SECTION_CODEC   = 128,
    S6K_ERR_FORMAT_INVALID_SECTION_COUNT   = 129,
    S6K_ERR_FORMAT_INVALID_SECTION_LENGTH  = 130,
    S6K_ERR_FORMAT_INVALID_SECTION_WORDS   = 131,
    S6K_ERR_FORMAT_MISSING_CORE            = 132,
    S6K_ERR_FORMAT_NON_FINITE_FLOAT        = 133,
    S6K_ERR_FORMAT_NTCB_LENGTH_MISMATCH    = 134,
    S6K_ERR_FORMAT_RANS_LENGTH_MISMATCH    = 135,
    S6K_ERR_FORMAT_RAW_F32_LENGTH_MISMATCH = 136,
    S6K_ERR_FORMAT_SECTION_OUT_OF_BOUNDS   = 137,
    S6K_ERR_FORMAT_SIZE_MISMATCH           = 138,
    S6K_ERR_FORMAT_TRUNCATED_ABAC32        = 139,
    S6K_ERR_FORMAT_TRUNCATED_DIRECTORY     = 140,
    S6K_ERR_FORMAT_TRUNCATED_HEADER        = 141,
    S6K_ERR_FORMAT_TRUNCATED_NCAP          = 142,
    S6K_ERR_FORMAT_TRUNCATED_NTCB          = 143,
    S6K_ERR_FORMAT_TRUNCATED_RANS_STREAM   = 144,
    S6K_ERR_FORMAT_TRUNCATED_RANS_TABLE    = 145,
    S6K_ERR_FORMAT_UNKNOWN_SECTION         = 146,
    S6K_ERR_FORMAT_UNSUPPORTED_CODEC       = 147,
    S6K_ERR_FORMAT_UNSUPPORTED_NTCB_VERSION = 148,
    S6K_ERR_FORMAT_UNSUPPORTED_VERSION     = 149,
    S6K_ERR_FORMAT_INVALID_LZ4_STREAM      = 150,
    S6K_ERR_FORMAT_TRUNCATED_MESO          = 151,
    S6K_ERR_FORMAT_INVALID_MESO_HEADER     = 152,
    S6K_ERR_FORMAT_INVALID_MESO_DIMS       = 153,
    S6K_ERR_FORMAT_MESO_LENGTH_MISMATCH    = 154
} s6k_status;

/* =========================================================================
 * Custom Host Allocator Hook
 * ========================================================================= */
typedef struct s6k_allocator {
    uint32_t struct_size; /* Must equal sizeof(s6k_allocator) */
    void* (*alloc)(void* user, size_t size, size_t align);
    void  (*free)(void* user, void* ptr, size_t size);
    void* user;
} s6k_allocator;

/* =========================================================================
 * Decoded Container & Section Structures
 * ========================================================================= */
typedef struct s6k_channel_slots {
    uint8_t channel_mask;
    uint8_t ext_count;
    int8_t  metallic_slot;
    int8_t  thickness_slot;
    int8_t  opacity_slot;
    int8_t  emissive_slot;
    uint8_t emissive_mode; /* s6k_emissive_mode */
    int8_t  aniso_slot;
} s6k_channel_slots;

typedef struct s6k_harmonic {
    int8_t  kx;
    int8_t  ky;
    uint8_t amp_u8;
    uint8_t phi_u8;
    double  amp; /* Exact IEEE-754 binary64 (amp_u8 / 255.0) */
    double  phi; /* Exact IEEE-754 binary64 ((phi_u8 / 256.0) * 2*pi) */
} s6k_harmonic;

typedef struct s6k_ncap_section {
    uint8_t           is_v5;
    uint16_t          hidden_h;
    uint8_t           num_levels;
    uint8_t           flags;
    uint8_t           weight_bits;
    uint8_t           channel_mask;
    uint8_t           aux_type;
    s6k_channel_slots slots;
    float             aux_mean;
    float             aux_std;
    float             ext_mean[4];
    float             ext_std[4];
    uint8_t           level_steps[8];
    int8_t            phase_freq[4];
    s6k_harmonic      harmonics[S6K_HARMONIC_MAX];
    float             anchor_gain[8];
    float             out_mean[8];
    float             out_std[8];
    float             alpha_cutoff;
    float             alpha_slope;
    float             alpha_coverage0;
    float             emissive_intensity;
    float             emissive_ramp[9];
    uint32_t          gpu_weights_count;
    float*            gpu_weights_f32;
} s6k_ncap_section;

typedef struct s6k_ntcb_section {
    uint8_t           version;
    uint8_t           flags;
    uint8_t           border_clamp;
    uint8_t           has_fine_nca;
    uint8_t           channel_mask;
    uint8_t           aux_type;
    s6k_channel_slots slots;
    float             aux_mean;
    float             aux_std;
    uint16_t          w0;
    uint16_t          h0;
    uint8_t           c0;
    uint8_t           bits0;
    uint16_t          w1;
    uint16_t          h1;
    uint8_t           c1;
    uint8_t           bits1;
    uint8_t           h_mlp;
    uint8_t           num_hidden;
    float             max_residual;
    float             out_mean[8];
    float             out_std[8];
    float             ext_mean[4];
    float             ext_std[4];
    float             alpha_cutoff;
    float             alpha_slope;
    float             alpha_coverage0;
    float             emissive_intensity;
    float             emissive_ramp[9];
    float             g0_min[16];
    float             g0_scale[16];
    float             g1_min[8];
    float             g1_scale[8];
    uint32_t          g0_rgba_bytes;
    uint8_t*          g0_rgba;        /* 4 * w0 * h0 * 4 bytes (UNORM8-expanded) */
    uint32_t          g1_rgba_bytes;
    uint8_t*          g1_rgba;        /* 2 * w1 * h1 * 4 bytes (UNORM8-expanded) */
    uint32_t          u_ntc_count;    /* Always S6K_NTCB_GPU_WORDS (8896) */
    float*            u_ntc_f32;      /* 8,896 floats = 35,584 B */
    uint32_t          pbr_weights_count; /* Always S6K_NCA_HEADER_WORDS (256) */
    float*            pbr_weights_f32;   /* 256 floats = 1,024 B */
    uint32_t          mlp_encoded_bytes;
    uint32_t          g0_encoded_bytes;
    uint32_t          g1_encoded_bytes;
    uint32_t          total_encoded_bytes;
} s6k_ntcb_section;

typedef struct s6k_meso_section {
    float    meso_tile_mm;
    float    meso_normal_range;
    uint16_t width;
    uint16_t height;
    uint32_t payload_codec; /* S6K_MESO_CODEC_RAW (0) or S6K_MESO_CODEC_LZ4 (1) */
    uint32_t rgba_bytes;    /* width * height * 4 */
    uint8_t* rgba;          /* RGBA8: MesoLuma, MesoRoughVar, MesoNx, MesoNy */
    uint32_t encoded_bytes;
} s6k_meso_section;

typedef struct s6k_float_section {
    uint32_t fourcc;
    uint16_t codec;
    uint16_t words;
    uint32_t encoded_bytes;
    float*   data;
} s6k_float_section;

typedef struct s6k_section_stat {
    uint32_t fourcc;
    uint16_t codec;
    uint16_t words;
    uint32_t encoded_bytes;
} s6k_section_stat;

typedef struct s6k_preset {
    uint32_t          magic;
    uint16_t          version_major;
    uint16_t          version_minor;
    uint16_t          profile;
    uint16_t          flags;
    uint32_t          total_bytes;
    uint32_t          crc32c;
    uint32_t          seed;
    uint16_t          native_res_log2;
    uint16_t          halo_px;
    uint16_t          core_words;
    float             phys_size_m;
    float             height_scale_m;
    uint8_t           slug_len;
    char              slug[25]; /* Up to 24 bytes from header [0x28..0x3F], guaranteed NUL-terminated */

    float             core_f32[S6K_CORE_WORDS];

    uint8_t           has_ncap;
    s6k_ncap_section  ncap;

    uint8_t           has_ntcb;
    s6k_ntcb_section  ntcb;

    /* Optional float sections (HARM, ATOM, MPDE, OT3P, or future float sections) */
    uint32_t          float_section_count;
    s6k_float_section float_sections[S6K_LIMIT_MAX_SECTIONS];

    uint32_t          section_stat_count;
    s6k_section_stat  section_stats[S6K_LIMIT_MAX_SECTIONS];

    /* Allocator snapshot used when creating this preset (used by s6k_preset_free).
     * ABI RULE: All v7.0.0 fields above stay at fixed byte offsets; newer fields
     * MUST be appended strictly after allocator so SameMajorVersion stays binary-safe. */
    s6k_allocator     allocator;

    /* v7.1+ tail extension: optional dual-scale MESO tile section */
    uint8_t           has_meso;
    s6k_meso_section  meso;
} s6k_preset;

/* =========================================================================
 * Procedural Micro-Detail Parameters & Options
 * ========================================================================= */
typedef struct s6k_micro_detail_params {
    uint32_t struct_size;    /* Must equal sizeof(s6k_micro_detail_params) */
    uint32_t mode;           /* 0=OFF, 1=GRANULAR, 2=FIBROUS, 3=GLAZE */
    float    strength;       /* [0.0, 2.0] */
    float    normal_scale;   /* >= 0.0 */
    float    rough_scale;    /* >= 0.0 */
    float    albedo_scale;   /* Always locked to 0.0f */
    float    aniso_ratio;    /* Snapped to {1, 2, 4, 8} */
    float    aniso_angle_rad;/* Snapped to {0, pi/2} */
    float    fade_start_mag; /* >= 4.0 */
} s6k_micro_detail_params;

typedef struct s6k_micro_detail_options {
    uint32_t struct_size;       /* Must equal sizeof(s6k_micro_detail_options) */
    int32_t  mode;              /* S6K_MICRO_DETAIL_AUTO (-1) or 0..3 */
    uint32_t override_mask;     /* Bitmask of S6K_MD_OVR_* below */
    float    strength;
    float    normal_scale;
    float    rough_scale;
    float    aniso_ratio;
    float    aniso_angle_rad;
    float    fade_start_mag;
} s6k_micro_detail_options;

#define S6K_MD_OVR_STRENGTH       (1u << 0)
#define S6K_MD_OVR_NORMAL_SCALE   (1u << 1)
#define S6K_MD_OVR_ROUGH_SCALE    (1u << 2)
#define S6K_MD_OVR_ANISO_RATIO    (1u << 3)
#define S6K_MD_OVR_ANISO_ANGLE    (1u << 4)
#define S6K_MD_OVR_FADE_START_MAG (1u << 5)

/* =========================================================================
 * Core C11 API Functions
 * ========================================================================= */

/** Packed SDK version: (MAJOR << 16) | (MINOR << 8) | PATCH. */
S6K_API uint32_t s6k_sdk_version_packed(void);

/** Compiled sizeof(s6k_preset) in the linked Synth6K::core library. */
S6K_API uint32_t s6k_preset_struct_size(void);

/**
 * Returns 1 if a caller compiled against (header_abi_version, header_preset_size)
 * matches an exact supported Synth-6K v7.x core layout (v7.0 prefix or current
 * sizeof(s6k_preset)), or 0 on ABI mismatch.
 */
S6K_API int s6k_abi_compatible(uint32_t header_abi_version, size_t header_preset_size);

/** Castagnoli CRC32C (poly 0x82F63B78, init/final XOR 0xFFFFFFFF). */
S6K_API uint32_t s6k_crc32c(const uint8_t* data, size_t len);

/** Resolve extended PBR channelMask (0x00..0x3F) into deterministic g2 slots (<= 4 ch). */
S6K_API s6k_status s6k_resolve_channel_slots(uint32_t channel_mask, s6k_channel_slots* out_slots);

/**
 * Decode and validate a complete .s6k ("S6K2") binary container.
 * - All header, CRC32C, directory, NCAP, and NTCB preflight checks run before
 *   allocating multi-megabyte latent grids or GPU weight buffers.
 * - On any error, *out_preset is set to NULL and zero bytes remain allocated.
 * - Pass allocator == NULL to use standard C malloc/free.
 */
S6K_API s6k_status s6k_decode(
    const uint8_t*       data,
    size_t               size,
    const s6k_allocator* allocator,
    s6k_preset**         out_preset
);

/**
 * ABI-checked variant of s6k_decode(): fails fast with S6K_ERR_ABI_MISMATCH
 * (and sets *out_preset = NULL) if s6k_abi_compatible() returns 0.
 */
S6K_API s6k_status s6k_decode_checked(
    const uint8_t*       data,
    size_t               size,
    const s6k_allocator* allocator,
    uint32_t             header_abi_version,
    size_t               header_preset_size,
    s6k_preset**         out_preset
);

/** Convenience macro passing the caller's compiled ABI version and sizeof(s6k_preset). */
#define S6K_DECODE_CHECKED(data, size, allocator, out_preset) \
    s6k_decode_checked((data), (size), (allocator), S6K_CORE_ABI_VERSION, sizeof(s6k_preset), (out_preset))

/**
 * Parallel variant of s6k_decode(): decodes the 6 independent NTCB latent RGBA
 * groups (G0[0..3], G1[0..1]) across up to min(max_threads, 6) worker threads.
 * - Pass max_threads == 0 to auto-detect hardware concurrency (clamped to [1, 6]).
 * - Pass max_threads == 1 for exact single-threaded execution (identical to s6k_decode).
 * - All host allocator calls occur on the calling thread before thread spawn / after join,
 *   so non-thread-safe custom s6k_allocator hooks are 100% supported.
 * - Output is guaranteed bit-exact (memcmp == 0) with s6k_decode() on all inputs.
 */
S6K_API s6k_status s6k_decode_parallel(
    const uint8_t*       data,
    size_t               size,
    const s6k_allocator* allocator,
    uint32_t             max_threads,
    s6k_preset**         out_preset
);

/** Free a decoded preset and all owned buffers using the allocator it was created with. */
S6K_API void s6k_preset_free(s6k_preset* preset);

/** Find an optional decoded float section (e.g. S6K_FOURCC_HARM/ATOM/MPDE/OT3P), or NULL. */
S6K_API const s6k_float_section* s6k_preset_find_float_section(
    const s6k_preset* preset,
    uint32_t          fourcc
);

/**
 * Infer deterministic procedural micro-detail parameters for a preset (or NULL for defaults).
 * AUTO policy: meanRoughness < 0.25 -> GLAZE, else GRANULAR; albedo_scale always 0.0f.
 */
S6K_API s6k_status s6k_infer_micro_detail_params(
    const s6k_preset*               preset,
    const s6k_micro_detail_options* opts,
    s6k_micro_detail_params*        out_params
);

/** Pack procedural micro-detail parameters into the 8-float (32-byte) shader uniform ABI. */
S6K_API s6k_status s6k_pack_micro_detail_uniform(
    const s6k_micro_detail_params* params,
    float                          out_f32[8]
);

/** Human-readable C enum name for s6k_status (never NULL). */
S6K_API const char* s6k_status_name(s6k_status status);

/** Exact JS S6kFormatError.code string for format errors (or enum name for runtime errors). */
S6K_API const char* s6k_status_js_code(s6k_status status);

#ifdef __cplusplus
}
#endif

#endif /* SYNTH6K_SYNTH6K_H */
