# Synth-6K v7.0 Native Vulkan 1.2+ Backend Build Module (native/cmake/s6k_vk.cmake)
# Zero hard link to vulkan-1.lib / libvulkan.so (pure dynamic vkGetInstanceProcAddr loader).

option(S6K_BUILD_VULKAN "Build Synth-6K native Vulkan 1.2+ compute backend (libsynth6k_vk)" ON)

if(S6K_BUILD_VULKAN)
    # Locate Vulkan headers ONLY (never link vulkan-1.lib!)
    set(_s6k_vk_inc_hints "")
    if(DEFINED ENV{VULKAN_SDK})
        list(APPEND _s6k_vk_inc_hints "$ENV{VULKAN_SDK}/Include" "$ENV{VULKAN_SDK}/include")
    endif()
    if(WIN32)
        file(GLOB _s6k_vksdk_dirs "C:/VulkanSDK/*")
        list(SORT _s6k_vksdk_dirs ORDER DESCENDING)
        foreach(_d IN LISTS _s6k_vksdk_dirs)
            list(APPEND _s6k_vk_inc_hints "${_d}/Include")
        endforeach()
    else()
        list(APPEND _s6k_vk_inc_hints "/usr/include" "/usr/local/include")
    endif()

    find_path(S6K_VULKAN_INCLUDE_DIR
        NAMES vulkan/vulkan.h
        HINTS ${_s6k_vk_inc_hints}
    )

    if(NOT S6K_VULKAN_INCLUDE_DIR)
        message(FATAL_ERROR "[Synth6K::vk] Could not find vulkan/vulkan.h. Install Vulkan SDK or set VULKAN_SDK, or pass -DS6K_BUILD_VULKAN=OFF.")
    endif()
    message(STATUS "[Synth6K::vk] Using Vulkan headers: ${S6K_VULKAN_INCLUDE_DIR} (dynamic loader, zero vulkan-1 link)")

    include("${CMAKE_CURRENT_LIST_DIR}/EmbedShaders.cmake")
    set(_s6k_spv_inc "${CMAKE_CURRENT_BINARY_DIR}/generated/s6k_embedded_spv.inc")
    s6k_embed_shaders(
        KIND SPV
        OUTPUT_FILE "${_s6k_spv_inc}"
        TARGET_NAME s6k_embed_spv
    )

    add_library(synth6k_vk STATIC
        src/vk/s6k_vk_loader.c
        src/vk/s6k_vk_alloc.c
        src/vk/s6k_vk_context.c
        src/vk/s6k_vk_transfer.c
        src/vk/s6k_vk_executor.c
        "${_s6k_spv_inc}"
    )
    set_target_properties(synth6k_vk PROPERTIES EXPORT_NAME vk)
    add_library(Synth6K::vk ALIAS synth6k_vk)
    add_dependencies(synth6k_vk s6k_embed_spv)

    target_include_directories(synth6k_vk
        PUBLIC
            $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
            $<BUILD_INTERFACE:${S6K_VULKAN_INCLUDE_DIR}>
            $<INSTALL_INTERFACE:include>
        PRIVATE
            "${CMAKE_CURRENT_SOURCE_DIR}/generated"
            "${CMAKE_CURRENT_BINARY_DIR}/generated"
            "${CMAKE_CURRENT_SOURCE_DIR}/src/vk"
    )

    target_link_libraries(synth6k_vk PUBLIC synth6k_core)
    if(TARGET synth6k_planner)
        target_link_libraries(synth6k_vk PUBLIC synth6k_planner)
    endif()
    if(UNIX AND NOT APPLE)
        target_link_libraries(synth6k_vk PRIVATE dl m pthread)
    elseif(APPLE)
        target_link_libraries(synth6k_vk PRIVATE m)
    endif()

    s6k_apply_compile_options(synth6k_vk)

    if(S6K_BUILD_TESTS AND TARGET synth6k_planner)
        add_executable(test_vk_milestone
            tests/test_vk_milestone.c
        )
        target_link_libraries(test_vk_milestone PRIVATE synth6k_vk synth6k_planner synth6k_core)
        target_include_directories(test_vk_milestone PRIVATE
            "${CMAKE_CURRENT_SOURCE_DIR}/generated"
            "${CMAKE_CURRENT_SOURCE_DIR}/src/vk"
        )
        s6k_apply_compile_options(test_vk_milestone)

        get_filename_component(_s6k_repo_root "${CMAKE_CURRENT_SOURCE_DIR}/.." ABSOLUTE)
        add_test(NAME s6k_vk_milestone
            COMMAND test_vk_milestone "${_s6k_repo_root}" "${CMAKE_CURRENT_BINARY_DIR}/vk_milestone_out"
        )

        add_executable(test_vk_full_parity
            tests/test_vk_full_parity.c
        )
        target_link_libraries(test_vk_full_parity PRIVATE synth6k_vk synth6k_planner synth6k_core)
        target_include_directories(test_vk_full_parity PRIVATE
            "${CMAKE_CURRENT_SOURCE_DIR}/generated"
            "${CMAKE_CURRENT_SOURCE_DIR}/src/vk"
        )
        s6k_apply_compile_options(test_vk_full_parity)

        add_test(NAME s6k_vk_full_parity
            COMMAND test_vk_full_parity --repo-root "${_s6k_repo_root}" --dump-dir "${CMAKE_CURRENT_BINARY_DIR}/vk_full_parity_out"
        )
    endif()
endif()
