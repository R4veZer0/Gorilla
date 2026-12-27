@echo off
setlocal
cd /d "D:\Gorilla"

:: 1. Ensure Windows Administrator elevation (required for 1-click Windows Firewall offline lock)
net session >nul 2>&1
if %errorlevel% neq 0 (
    powershell -NoProfile -WindowStyle Hidden -Command "Start-Process -FilePath 'cmd.exe' -ArgumentList '/c \"\"%~f0\"\"' -Verb RunAs -WindowStyle Hidden"
    exit /b 0
)

:: 2. Verify node_modules (install only if missing)
if not exist "node_modules\" (
    call npm install
)

:: 3. Verify compiled C++ dinput8.dll (build only if missing and CMake is available)
if not exist "native-unlocker\build\Release\dinput8.dll" (
    where cmake >nul 2>&1
    if %errorlevel% equ 0 (
        call "native-unlocker\build.bat"
    )
)

:: 4. Verify production frontend/electron build (build only if missing)
if not exist "dist-renderer\index.html" (
    call npm run build
) else if not exist "dist-electron\main.js" (
    call npm run build
)

:: 5. Launch Gorilla cleanly without keeping a console window open
if exist "node_modules\electron\dist\electron.exe" (
    start "" "node_modules\electron\dist\electron.exe" .
) else (
    start "" /B cmd /c "npx electron ."
)
endlocal
exit /b 0
