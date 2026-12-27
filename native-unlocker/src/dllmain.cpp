#include "aob_scanner.hpp"
#include "config_loader.hpp"
#include "logger.hpp"

#include <Windows.h>
#include <filesystem>
#include <sstream>
#include <string>
#include <thread>

namespace gorilla {
void InitializeProxyChain();
}

namespace {

std::filesystem::path GetGameDirectory() {
    wchar_t exePath[MAX_PATH]{};
    GetModuleFileNameW(nullptr, exePath, MAX_PATH);
    return std::filesystem::path(exePath).parent_path();
}

DWORD WINAPI UnlockerWorkerThread(LPVOID) {
    const auto gameDir = GetGameDirectory();
    const auto logPath = gameDir / "gorilla_unlocker.log";
    const auto hookLogPath = gameDir / "gorilla_hook.log";

    {
        std::ofstream hookLog(hookLogPath, std::ios::out | std::ios::trunc);
        if (hookLog.is_open()) {
            hookLog << "Gorilla dinput8.dll loaded in " << gameDir.string() << "\n";
        }
    }

    gorilla::Logger::Instance().Init(logPath);
    gorilla::Logger::Instance().Info("=== Gorilla Native Runtime Unlocker Starting ===");
    gorilla::Logger::Instance().Info("Game Directory: " + gameDir.string());

    // Initialize proxy & optional cakehook.dll chain-loading
    gorilla::InitializeProxyChain();

    // Small delay to ensure main executable sections are fully mapped
    Sleep(500);

    const auto configDir = gorilla::FindGorillaConfigDir(gameDir);
    gorilla::Logger::Instance().Info("Config Directory: " + configDir.string());

    const auto unlockerConfig = gorilla::LoadUnlockerConfig(configDir);
    if (!unlockerConfig.masterEnabled) {
        gorilla::Logger::Instance().Info("MASTER GAME UNLOCKER is paused in unlocker-config.json. Exiting without patching.");
        return 0;
    }

    const std::string detectedBuild = gorilla::DetectSteamBuildId(gameDir);
    gorilla::Logger::Instance().Info(
        detectedBuild.empty() ? "Steam Build ID: (not detected from appmanifest)" : "Steam Build ID: " + detectedBuild
    );

    std::string resolvedBuild;
    const auto signatures = gorilla::LoadSignaturesForBuild(configDir, detectedBuild, resolvedBuild);
    if (signatures.empty()) {
        gorilla::Logger::Instance().Warn("No AoB signatures found in signatures.json for this build.");
        return 0;
    }

    gorilla::Logger::Instance().Info(
        "Loaded " + std::to_string(signatures.size()) + " AoB signature(s) for Build " + resolvedBuild
    );

    int matchedCount = 0;
    int skippedCount = 0;
    int failedCount = 0;

    for (const auto& sig : signatures) {
        if (!sig.enabled || !unlockerConfig.IsCategoryEnabled(sig.category)) {
            gorilla::Logger::Instance().Info(
                "[SKIP] " + sig.name + " (category '" + sig.category + "' disabled)"
            );
            ++skippedCount;
            continue;
        }

        auto parsedPattern = gorilla::ParseAoBPattern(sig.pattern);
        auto parsedPatch = gorilla::ParseHexBytes(sig.patchBytes);
        if (!parsedPattern || !parsedPatch) {
            gorilla::Logger::Instance().Error("[FAIL] " + sig.name + " — invalid AoB pattern or patchBytes syntax.");
            ++failedCount;
            continue;
        }

        auto matchAddr = gorilla::ScanModuleAoB(nullptr, *parsedPattern);
        if (!matchAddr.has_value()) {
            gorilla::Logger::Instance().Warn("[FAIL] " + sig.name + " — AoB pattern not found in volatile RAM.");
            ++failedCount;
            continue;
        }

        if (gorilla::PatchMemory(*matchAddr, sig.patchOffset, *parsedPatch)) {
            std::ostringstream oss;
            oss << "[MATCH] " << sig.name << " (" << sig.category << ") patched at 0x"
                << std::hex << (*matchAddr + sig.patchOffset);
            gorilla::Logger::Instance().Info(oss.str());
            ++matchedCount;
        } else {
            gorilla::Logger::Instance().Error("[FAIL] " + sig.name + " — VirtualProtect/PatchMemory failed.");
            ++failedCount;
        }
    }

    gorilla::Logger::Instance().Info(
        "=== Completed: " + std::to_string(matchedCount) + " patched, " +
        std::to_string(skippedCount) + " skipped, " +
        std::to_string(failedCount) + " failed ==="
    );

    return 0;
}

} // namespace

BOOL APIENTRY DllMain(HMODULE hModule, DWORD ul_reason_for_call, LPVOID) {
    if (ul_reason_for_call == DLL_PROCESS_ATTACH) {
        DisableThreadLibraryCalls(hModule);
        HANDLE hThread = CreateThread(nullptr, 0, UnlockerWorkerThread, nullptr, 0, nullptr);
        if (hThread) {
            CloseHandle(hThread);
        }
    }
    return TRUE;
}
