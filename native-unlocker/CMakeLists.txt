cmake_minimum_required(VERSION 3.20)
project(gorilla_dinput8 VERSION 1.0.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(MSVC)
    add_compile_options(/W4 /O2 /EHsc /utf-8)
else()
    add_compile_options(-Wall -Wextra -O2)
endif()

add_library(dinput8 SHARED
    src/dllmain.cpp
    src/dinput8_proxy.cpp
    src/aob_scanner.cpp
    src/config_loader.cpp
    src/dinput8.def
)

set_target_properties(dinput8 PROPERTIES
    OUTPUT_NAME "dinput8"
    PREFIX ""
)

target_compile_definitions(dinput8 PRIVATE
    WIN32_LEAN_AND_MEAN
    NOMINMAX
    UNICODE
    _UNICODE
)

if(NOT MSVC)
    target_link_options(dinput8 PRIVATE -static-libgcc -static-libstdc++)
endif()

# Live Attach Helper (attaches to running PID via OpenProcess + QueryFullProcessImageNameW)
add_executable(gorilla_attach
    src/live_attach.cpp
    src/aob_scanner.cpp
    src/config_loader.cpp
)

target_compile_definitions(gorilla_attach PRIVATE
    WIN32_LEAN_AND_MEAN
    NOMINMAX
    UNICODE
    _UNICODE
)

if(NOT MSVC)
    target_link_options(gorilla_attach PRIVATE -static-libgcc -static-libstdc++)
endif()
