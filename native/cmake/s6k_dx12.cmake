# Synth-6K v7.0 DirectX 12 Native Backend (native/cmake/s6k_dx12.cmake)
# Auto-included by native/CMakeLists.txt when present on Windows.
# Reuses native/cmake/EmbedShaders.cmake (KIND DXIL) -> 29 embedded signed DXIL blobs -> 33 DX12 PSOs.

if(NOT WIN32)
    message(STATUS "[Synth6K] Skipping libsynth6k_dx12 on non-Windows host")
    return()
endif()

option(S6K_BUILD_DX12 "Build DirectX 12 native backend (libsynth6k_dx12)" ON)
if(NOT S6K_BUILD_DX12)
    return()
endif()

enable_language(CXX)

include("${CMAKE_CURRENT_SOURCE_DIR}/cmake/EmbedShaders.cmake")

set(_s6k_dx12_gen_dir "${CMAKE_CURRENT_BINARY_DIR}/generated")
set(_s6k_dx12_inc_file "${_s6k_dx12_gen_dir}/s6k_embedded_dxil.inc")

s6k_embed_shaders(
    KIND DXIL
    OUTPUT_FILE "${_s6k_dx12_inc_file}"
    TARGET_NAME s6k_embed_dxil
)

function(s6k_apply_dx12_cxx_options target_name)
    set_target_properties(${target_name} PROPERTIES
        CXX_STANDARD 20
        CXX_STANDARD_REQUIRED ON
        CXX_EXTENSIONS OFF
    )
    if(MSVC)
        target_compile_options(${target_name} PRIVATE
            /W4
            /fp:precise
            /utf-8
            /EHsc
            $<$<BOOL:${S6K_WARNINGS_AS_ERRORS}>:/WX>
        )
        target_compile_definitions(${target_name} PRIVATE
            _CRT_SECURE_NO_WARNINGS
            WIN32_LEAN_AND_MEAN
            NOMINMAX
        )
    else()
        target_compile_options(${target_name} PRIVATE
            -Wall
            -Wextra
            -Wpedantic
            -ffp-contract=off
            $<$<BOOL:${S6K_WARNINGS_AS_ERRORS}>:-Werror>
        )
    endif()
endfunction()

add_library(synth6k_dx12 STATIC
    src/dx12/s6k_dx12_context.cpp
    src/dx12/s6k_dx12_scratch.cpp
    src/dx12/s6k_dx12_executor.cpp
)
add_library(Synth6K::dx12 ALIAS synth6k_dx12)
add_dependencies(synth6k_dx12 s6k_embed_dxil)

target_include_directories(synth6k_dx12
    PUBLIC
        $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
        $<INSTALL_INTERFACE:include>
    PRIVATE
        "${CMAKE_CURRENT_SOURCE_DIR}/generated"
        "${_s6k_dx12_gen_dir}"
        "${CMAKE_CURRENT_SOURCE_DIR}/src/dx12"
)

target_link_libraries(synth6k_dx12
    PUBLIC
        Synth6K::core
        d3d12
        dxgi
        dxguid
)

if(TARGET synth6k_planner)
    target_link_libraries(synth6k_dx12 PUBLIC Synth6K::planner)
    target_compile_definitions(synth6k_dx12 PRIVATE S6K_DX12_HAS_PLANNER=1)
endif()

s6k_apply_dx12_cxx_options(synth6k_dx12)

if(S6K_BUILD_TESTS)
    add_executable(test_dx12_milestone
        tests/test_dx12_milestone.cpp
    )
    target_link_libraries(test_dx12_milestone PRIVATE Synth6K::dx12)
    target_include_directories(test_dx12_milestone PRIVATE
        "${CMAKE_CURRENT_SOURCE_DIR}/generated"
    )
    if(TARGET synth6k_planner)
        target_link_libraries(test_dx12_milestone PRIVATE Synth6K::planner)
        target_compile_definitions(test_dx12_milestone PRIVATE S6K_DX12_HAS_PLANNER=1)
    endif()
    s6k_apply_dx12_cxx_options(test_dx12_milestone)

    # Default CTest runs fast CPU WARP pass with strict Debug Layer enabled;
    # RTX 3060 hardware pass is also invoked via `--adapter hw` / `--adapter both`.
    add_test(
        NAME s6k_dx12_milestone_warp
        COMMAND test_dx12_milestone --adapter warp --repo-root "${CMAKE_CURRENT_SOURCE_DIR}/.."
    )

    add_executable(test_dx12_full_parity
        tests/test_dx12_full_parity.cpp
    )
    target_link_libraries(test_dx12_full_parity PRIVATE Synth6K::dx12)
    target_include_directories(test_dx12_full_parity PRIVATE
        "${CMAKE_CURRENT_SOURCE_DIR}/generated"
    )
    if(TARGET synth6k_planner)
        target_link_libraries(test_dx12_full_parity PRIVATE Synth6K::planner)
        target_compile_definitions(test_dx12_full_parity PRIVATE S6K_DX12_HAS_PLANNER=1)
    endif()
    s6k_apply_dx12_cxx_options(test_dx12_full_parity)

    add_test(
        NAME s6k_dx12_full_parity_warp
        COMMAND test_dx12_full_parity --warp --repo-root "${CMAKE_CURRENT_SOURCE_DIR}/.."
    )
endif()
