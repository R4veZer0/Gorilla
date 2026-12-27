@echo off
setlocal
cd /d "%~dp0"

echo Configuring Gorilla Native Unlocker (x64 C++20)...
cmake -B build -A x64
if errorlevel 1 (
    echo CMake configuration failed. Ensure Visual Studio 2022 Build Tools and CMake are installed.
    exit /b 1
)

echo Building Release dinput8.dll...
cmake --build build --config Release
if errorlevel 1 (
    echo Build failed.
    exit /b 1
)

echo Build complete: %~dp0build\Release\dinput8.dll
endlocal
