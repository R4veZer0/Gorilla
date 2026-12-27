# Gorilla Native Runtime Unlocker (`dinput8.dll`)

Lightweight x64 C++20 proxy DLL for WWE 2K26 (offline modding & runtime unlocker).

## Features
- **DirectInput8 Proxy & Chain-Loading**: Exports `DirectInput8Create` (and COM stubs) and automatically chain-loads `cakehook.dll` if present in the WWE 2K26 directory.
- **Update-Proof AoB Scanning**: Reads Array-of-Bytes (`??` wildcard) signatures keyed by Steam Build ID from `_GorillaStaging/signatures.json` and category toggles from `_GorillaStaging/unlocker-config.json`.
- **Volatile RAM Only**: Patches entitlement checks in memory without modifying local save files.
- **Diagnostics**: Writes `gorilla_unlocker.log` in the game directory on startup.

## Building (x64 Release)
Requires CMake 3.20+ and Visual Studio 2022 (Desktop development with C++):
```cmd
build.bat
```
Output binary: `native-unlocker\build\Release\dinput8.dll`
