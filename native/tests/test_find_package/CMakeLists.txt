cmake_minimum_required(VERSION 3.20)
project(TestFindPackageSynth6K VERSION 1.0.0 LANGUAGES C)

if(WIN32)
    enable_language(CXX)
endif()

find_package(Synth6K 7.0 REQUIRED)

add_executable(test_find_package main.c)
set_target_properties(test_find_package PROPERTIES
    C_STANDARD 11
    C_STANDARD_REQUIRED ON
    C_EXTENSIONS OFF
)

if(MSVC)
    target_compile_options(test_find_package PRIVATE /W4 /WX /fp:precise /utf-8)
else()
    target_compile_options(test_find_package PRIVATE -Wall -Wextra -Wpedantic -Werror)
endif()

target_link_libraries(test_find_package PRIVATE Synth6K::core Synth6K::planner)

if(TARGET Synth6K::vk)
    target_link_libraries(test_find_package PRIVATE Synth6K::vk)
    target_compile_definitions(test_find_package PRIVATE S6K_TEST_HAS_VK=1)
endif()

if(TARGET Synth6K::dx12)
    target_link_libraries(test_find_package PRIVATE Synth6K::dx12)
    target_compile_definitions(test_find_package PRIVATE S6K_TEST_HAS_DX12=1)
endif()
