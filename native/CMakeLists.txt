cmake_minimum_required(VERSION 3.20)

project(Synth6K VERSION 7.1.1 LANGUAGES C)

include(GNUInstallDirs)
include(CMakePackageConfigHelpers)

# Platform-aware backend defaults:
# - DX12 defaults ON on Windows, OFF on Linux/macOS.
# - Vulkan defaults ON on Windows & Linux (headers-only, zero vulkan-1 link).
if(WIN32)
    set(_s6k_default_dx12 ON)
    set(_s6k_default_vk   ON)
elseif(UNIX AND NOT APPLE)
    set(_s6k_default_dx12 OFF)
    set(_s6k_default_vk   ON)
else()
    set(_s6k_default_dx12 OFF)
    set(_s6k_default_vk   OFF)
endif()

option(S6K_BUILD_TESTS        "Build Synth-6K native unit & parity tests" ON)
option(S6K_BUILD_CLI          "Build standalone s6k-bake-native CLI tool" ON)
option(S6K_ENABLE_SANITIZERS  "Enable ASan + UBSan on Clang/GCC" OFF)
option(S6K_WARNINGS_AS_ERRORS "Treat compiler warnings as errors" ON)
option(S6K_ENABLE_VK          "Include Vulkan 1.2+ backend module if present" ${_s6k_default_vk})
option(S6K_ENABLE_DX12        "Include DirectX 12 backend module if present" ${_s6k_default_dx12})

# =============================================================================
# Strict IEEE-754 double-intermediate precision & C11 warning policy
# =============================================================================
function(s6k_apply_compile_options target_name)
    set_target_properties(${target_name} PROPERTIES
        C_STANDARD 11
        C_STANDARD_REQUIRED ON
        C_EXTENSIONS OFF
    )
    if(MSVC)
        target_compile_options(${target_name} PRIVATE
            /W4
            /fp:precise
            /utf-8
            $<$<BOOL:${S6K_WARNINGS_AS_ERRORS}>:/WX>
        )
        target_compile_definitions(${target_name} PRIVATE _CRT_SECURE_NO_WARNINGS)
    else()
        target_compile_options(${target_name} PRIVATE
            -Wall
            -Wextra
            -Wpedantic
            -Wshadow
            -Wconversion
            -ffp-contract=off
            $<$<BOOL:${S6K_WARNINGS_AS_ERRORS}>:-Werror>
        )
        target_compile_definitions(${target_name} PRIVATE _POSIX_C_SOURCE=200809L)
        if(S6K_ENABLE_SANITIZERS)
            target_compile_options(${target_name} PRIVATE -fsanitize=address,undefined -fno-omit-frame-pointer)
            target_link_options(${target_name} PRIVATE -fsanitize=address,undefined)
        endif()
    endif()
endfunction()

# =============================================================================
# Layer 1: Zero-Dependency Pure C11 CPU Codec (libsynth6k_core -> Synth6K::core)
# =============================================================================
add_library(synth6k_core STATIC
    src/core/s6k_crc32c.c
    src/core/s6k_codec.c
    src/core/s6k_micro_detail.c
)
add_library(Synth6K::core ALIAS synth6k_core)
set_target_properties(synth6k_core PROPERTIES EXPORT_NAME core)

target_include_directories(synth6k_core
    PUBLIC
        $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
        $<INSTALL_INTERFACE:${CMAKE_INSTALL_INCLUDEDIR}>
)

if(UNIX AND NOT APPLE)
    target_link_libraries(synth6k_core PUBLIC m)
endif()

if(NOT WIN32)
    set(THREADS_PREFER_PTHREAD_FLAG ON)
    find_package(Threads REQUIRED)
    target_link_libraries(synth6k_core PUBLIC Threads::Threads)
endif()

s6k_apply_compile_options(synth6k_core)

# =============================================================================
# Layer 1.5: Pure C11 Two-Stage Planner IR (libsynth6k_planner -> Synth6K::planner)
# =============================================================================
add_library(synth6k_planner STATIC
    src/planner/s6k_planner_logical.c
    src/planner/s6k_planner_physical.c
)
add_library(Synth6K::planner ALIAS synth6k_planner)
set_target_properties(synth6k_planner PROPERTIES EXPORT_NAME planner)

target_link_libraries(synth6k_planner PUBLIC Synth6K::core)

target_include_directories(synth6k_planner
    PUBLIC
        $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
        $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/generated>
        $<INSTALL_INTERFACE:${CMAKE_INSTALL_INCLUDEDIR}>
)

s6k_apply_compile_options(synth6k_planner)

# =============================================================================
# Tests (Core + Shared Planner)
# =============================================================================
if(S6K_BUILD_TESTS)
    enable_testing()

    add_executable(test_codec
        tests/test_codec.c
    )
    target_link_libraries(test_codec PRIVATE Synth6K::core)
    s6k_apply_compile_options(test_codec)

    add_test(NAME s6k_core_codec_parity COMMAND test_codec "${CMAKE_CURRENT_BINARY_DIR}/fixtures" --require-golden-v71 --golden-v71 "${CMAKE_CURRENT_SOURCE_DIR}/../test/fixtures/golden_v71.json")

    add_executable(test_planner
        tests/test_planner.c
    )
    target_link_libraries(test_planner PRIVATE Synth6K::planner)
    s6k_apply_compile_options(test_planner)

    add_test(NAME s6k_planner_parity COMMAND test_planner "${CMAKE_CURRENT_BINARY_DIR}/traces" "${CMAKE_CURRENT_SOURCE_DIR}/..")
endif()

# =============================================================================
# Optional GPU Backend Modules (Disjoint CMake Includes for VK & DX12)
# =============================================================================
if(S6K_ENABLE_VK AND EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/cmake/s6k_vk.cmake")
    include("${CMAKE_CURRENT_SOURCE_DIR}/cmake/s6k_vk.cmake")
endif()

if(S6K_ENABLE_DX12 AND EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/cmake/s6k_dx12.cmake")
    include("${CMAKE_CURRENT_SOURCE_DIR}/cmake/s6k_dx12.cmake")
endif()

# =============================================================================
# Standalone Multi-Backend CLI Tool (s6k-bake-native)
# =============================================================================
if(S6K_BUILD_CLI AND (TARGET synth6k_vk OR TARGET synth6k_dx12) AND EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/tools/s6k_bake_native.c")
    add_executable(s6k-bake-native
        tools/s6k_bake_native.c
    )
    target_link_libraries(s6k-bake-native PRIVATE Synth6K::core Synth6K::planner)
    if(TARGET synth6k_vk)
        target_link_libraries(s6k-bake-native PRIVATE Synth6K::vk)
        target_compile_definitions(s6k-bake-native PRIVATE S6K_CLI_HAS_VK=1)
    endif()
    if(TARGET synth6k_dx12)
        target_link_libraries(s6k-bake-native PRIVATE Synth6K::dx12)
        target_compile_definitions(s6k-bake-native PRIVATE S6K_CLI_HAS_DX12=1)
    endif()
    s6k_apply_compile_options(s6k-bake-native)
endif()

# =============================================================================
# CMake Install & find_package(Synth6K) Export Packaging
# =============================================================================
set(_s6k_install_targets synth6k_core synth6k_planner)

if(TARGET synth6k_vk)
    set_target_properties(synth6k_vk PROPERTIES EXPORT_NAME vk)
    list(APPEND _s6k_install_targets synth6k_vk)
endif()

if(TARGET synth6k_dx12)
    set_target_properties(synth6k_dx12 PROPERTIES EXPORT_NAME dx12)
    list(APPEND _s6k_install_targets synth6k_dx12)
endif()

install(TARGETS ${_s6k_install_targets}
    EXPORT Synth6KTargets
    ARCHIVE DESTINATION "${CMAKE_INSTALL_LIBDIR}"
    LIBRARY DESTINATION "${CMAKE_INSTALL_LIBDIR}"
    RUNTIME DESTINATION "${CMAKE_INSTALL_BINDIR}"
)

if(TARGET s6k-bake-native)
    install(TARGETS s6k-bake-native
        RUNTIME DESTINATION "${CMAKE_INSTALL_BINDIR}"
    )
endif()

install(FILES
    "${CMAKE_CURRENT_SOURCE_DIR}/include/synth6k/synth6k.h"
    "${CMAKE_CURRENT_SOURCE_DIR}/include/synth6k/s6k_planner.h"
    DESTINATION "${CMAKE_INSTALL_INCLUDEDIR}/synth6k"
)

install(FILES
    "${CMAKE_CURRENT_SOURCE_DIR}/generated/s6k_shader_abi.h"
    DESTINATION "${CMAKE_INSTALL_INCLUDEDIR}"
)

if(TARGET synth6k_vk AND EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/include/synth6k/synth6k_vk.h")
    install(FILES "${CMAKE_CURRENT_SOURCE_DIR}/include/synth6k/synth6k_vk.h"
        DESTINATION "${CMAKE_INSTALL_INCLUDEDIR}/synth6k"
    )
endif()

if(TARGET synth6k_dx12 AND EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/include/synth6k/synth6k_dx12.h")
    install(FILES "${CMAKE_CURRENT_SOURCE_DIR}/include/synth6k/synth6k_dx12.h"
        DESTINATION "${CMAKE_INSTALL_INCLUDEDIR}/synth6k"
    )
endif()

install(EXPORT Synth6KTargets
    FILE Synth6KTargets.cmake
    NAMESPACE Synth6K::
    DESTINATION "${CMAKE_INSTALL_LIBDIR}/cmake/Synth6K"
)

configure_package_config_file(
    "${CMAKE_CURRENT_SOURCE_DIR}/cmake/Synth6KConfig.cmake.in"
    "${CMAKE_CURRENT_BINARY_DIR}/Synth6KConfig.cmake"
    INSTALL_DESTINATION "${CMAKE_INSTALL_LIBDIR}/cmake/Synth6K"
)

write_basic_package_version_file(
    "${CMAKE_CURRENT_BINARY_DIR}/Synth6KConfigVersion.cmake"
    VERSION "${PROJECT_VERSION}"
    COMPATIBILITY SameMajorVersion
)

install(FILES
    "${CMAKE_CURRENT_BINARY_DIR}/Synth6KConfig.cmake"
    "${CMAKE_CURRENT_BINARY_DIR}/Synth6KConfigVersion.cmake"
    DESTINATION "${CMAKE_INSTALL_LIBDIR}/cmake/Synth6K"
)
