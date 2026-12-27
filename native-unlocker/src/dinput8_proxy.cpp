#include "logger.hpp"

#include <Windows.h>
#include <filesystem>

namespace {

using DirectInput8CreateFn = HRESULT(WINAPI*)(HINSTANCE, DWORD, REFIID, LPVOID*, LPUNKNOWN);
using DllCanUnloadNowFn = HRESULT(WINAPI*)();
using DllGetClassObjectFn = HRESULT(WINAPI*)(REFCLSID, REFIID, LPVOID*);
using DllRegisterServerFn = HRESULT(WINAPI*)();
using DllUnregisterServerFn = HRESULT(WINAPI*)();

HMODULE g_systemDinput8 = nullptr;
HMODULE g_cakeHook = nullptr;

DirectInput8CreateFn g_origDirectInput8Create = nullptr;
DirectInput8CreateFn g_cakeDirectInput8Create = nullptr;
DllCanUnloadNowFn g_origDllCanUnloadNow = nullptr;
DllGetClassObjectFn g_origDllGetClassObject = nullptr;
DllRegisterServerFn g_origDllRegisterServer = nullptr;
DllUnregisterServerFn g_origDllUnregisterServer = nullptr;

INIT_ONCE g_proxyInitOnce = INIT_ONCE_STATIC_INIT;

BOOL CALLBACK InitProxyCallback(PINIT_ONCE, PVOID, PVOID*) {
    // 1. Load real system dinput8.dll from System32
    wchar_t sysDir[MAX_PATH]{};
    if (GetSystemDirectoryW(sysDir, MAX_PATH) > 0) {
        std::filesystem::path sysDinputPath = std::filesystem::path(sysDir) / L"dinput8.dll";
        g_systemDinput8 = LoadLibraryW(sysDinputPath.c_str());
        if (g_systemDinput8) {
            g_origDirectInput8Create = reinterpret_cast<DirectInput8CreateFn>(
                GetProcAddress(g_systemDinput8, "DirectInput8Create"));
            g_origDllCanUnloadNow = reinterpret_cast<DllCanUnloadNowFn>(
                GetProcAddress(g_systemDinput8, "DllCanUnloadNow"));
            g_origDllGetClassObject = reinterpret_cast<DllGetClassObjectFn>(
                GetProcAddress(g_systemDinput8, "DllGetClassObject"));
            g_origDllRegisterServer = reinterpret_cast<DllRegisterServerFn>(
                GetProcAddress(g_systemDinput8, "DllRegisterServer"));
            g_origDllUnregisterServer = reinterpret_cast<DllUnregisterServerFn>(
                GetProcAddress(g_systemDinput8, "DllUnregisterServer"));
        }
    }

    // 2. Chain-load secondary hook / CAK VFS loader DLLs (cakehook.dll, DataCtrlLink.dll) if present
    wchar_t exePath[MAX_PATH]{};
    if (GetModuleFileNameW(nullptr, exePath, MAX_PATH) > 0) {
        std::filesystem::path gameDir = std::filesystem::path(exePath).parent_path();

        for (const wchar_t* secondaryName : { L"cakehook.dll", L"DataCtrlLink.dll" }) {
            std::filesystem::path secondaryPath = gameDir / secondaryName;
            if (std::filesystem::exists(secondaryPath)) {
                HMODULE hSecondary = LoadLibraryW(secondaryPath.c_str());
                if (hSecondary) {
                    if (!g_cakeHook) {
                        g_cakeHook = hSecondary;
                        g_cakeDirectInput8Create = reinterpret_cast<DirectInput8CreateFn>(
                            GetProcAddress(hSecondary, "DirectInput8Create"));
                    }
                    gorilla::Logger::Instance().Info(
                        std::string("Chain-loaded secondary hook: ") + std::filesystem::path(secondaryName).string()
                    );
                } else {
                    gorilla::Logger::Instance().Warn(
                        std::string("Found ") + std::filesystem::path(secondaryName).string() + " but LoadLibraryW failed."
                    );
                }
            }
        }
    }

    return TRUE;
}

void EnsureProxyInitialized() {
    InitOnceExecuteOnce(&g_proxyInitOnce, InitProxyCallback, nullptr, nullptr);
}

} // namespace

namespace gorilla {
void InitializeProxyChain() {
    EnsureProxyInitialized();
}
} // namespace gorilla

extern "C" HRESULT WINAPI DirectInput8Create(
    HINSTANCE hinst,
    DWORD dwVersion,
    REFIID riidltf,
    LPVOID* ppvOut,
    LPUNKNOWN punkOuter
) {
    EnsureProxyInitialized();

    // Forward through cakehook.dll if it exports DirectInput8Create; otherwise system dinput8.dll
    if (g_cakeDirectInput8Create) {
        return g_cakeDirectInput8Create(hinst, dwVersion, riidltf, ppvOut, punkOuter);
    }
    if (g_origDirectInput8Create) {
        return g_origDirectInput8Create(hinst, dwVersion, riidltf, ppvOut, punkOuter);
    }
    return E_FAIL;
}

extern "C" HRESULT WINAPI DllCanUnloadNow() {
    EnsureProxyInitialized();
    return g_origDllCanUnloadNow ? g_origDllCanUnloadNow() : S_FALSE;
}

extern "C" HRESULT WINAPI DllGetClassObject(REFCLSID rclsid, REFIID riid, LPVOID* ppv) {
    EnsureProxyInitialized();
    return g_origDllGetClassObject ? g_origDllGetClassObject(rclsid, riid, ppv) : CLASS_E_CLASSNOTAVAILABLE;
}

extern "C" HRESULT WINAPI DllRegisterServer() {
    EnsureProxyInitialized();
    return g_origDllRegisterServer ? g_origDllRegisterServer() : E_FAIL;
}

extern "C" HRESULT WINAPI DllUnregisterServer() {
    EnsureProxyInitialized();
    return g_origDllUnregisterServer ? g_origDllUnregisterServer() : E_FAIL;
}
