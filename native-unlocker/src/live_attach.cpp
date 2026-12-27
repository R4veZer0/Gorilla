#include "aob_scanner.hpp"
#include "config_loader.hpp"
#include "logger.hpp"

#include <Windows.h>
#include <filesystem>
#include <iostream>
#include <sstream>
#include <string>

int wmain(int argc, wchar_t* argv[]) {
    if (argc < 2) {
        std::wcerr << L"Usage: gorilla_attach.exe <pid> [configDir]\n";
        return 1;
    }

    const DWORD pid = static_cast<DWORD>(_wtoi(argv[1]));
    if (pid == 0) {
        std::wcerr << L"Invalid PID.\n";
        return 1;
    }

    HANDLE hProcess = OpenProcess(
        PROCESS_VM_READ | PROCESS_VM_WRITE | PROCESS_VM_OPERATION | PROCESS_QUERY_INFORMATION,
        FALSE,
        pid
    );
    if (!hProcess) {
        std::wcerr << L"OpenProcess failed for PID " << pid << L" (error " << GetLastError() << L").\n";
        return 2;
    }

    wchar_t exePathBuf[MAX_PATH]{};
    DWORD exePathLen = MAX_PATH;
    if (!QueryFullProcessImageNameW(hProcess, 0, exePathBuf, &exePathLen)) {
        CloseHandle(hProcess);
        return 3;
    }

    const std::filesystem::path exePath(exePathBuf);
    const std::filesystem::path gameDir = exePath.parent_path();
    const std::filesystem::path configDir =
        (argc >= 3) ? std::filesystem::path(argv[2]) : gorilla::FindGorillaConfigDir(gameDir);

    gorilla::Logger::Instance().Init(gameDir / "gorilla_unlocker.log");
    gorilla::Logger::Instance().Info("=== Gorilla Live Attach Mode (PID " + std::to_string(pid) + ") ===");
    gorilla::Logger::Instance().Info("Target Executable: " + exePath.string());
    gorilla::Logger::Instance().Info("Config Directory: " + configDir.string());

    const auto unlockerConfig = gorilla::LoadUnlockerConfig(configDir);
    if (!unlockerConfig.masterEnabled) {
        gorilla::Logger::Instance().Info("MASTER GAME UNLOCKER is disabled. No live patches applied.");
        CloseHandle(hProcess);
        return 0;
    }

    const std::string detectedBuild = gorilla::DetectSteamBuildId(gameDir);
    std::string resolvedBuild;
    const auto signatures = gorilla::LoadSignaturesForBuild(configDir, detectedBuild, resolvedBuild);

    int matchedCount = 0;
    int skippedCount = 0;
    int failedCount = 0;

    for (const auto& sig : signatures) {
        if (!sig.enabled || !unlockerConfig.IsCategoryEnabled(sig.category)) {
            gorilla::Logger::Instance().Info("[SKIP] " + sig.name);
            ++skippedCount;
            continue;
        }

        auto parsedPattern = gorilla::ParseAoBPattern(sig.pattern);
        auto parsedPatch = gorilla::ParseHexBytes(sig.patchBytes);
        if (!parsedPattern || !parsedPatch) {
            gorilla::Logger::Instance().Error("[FAIL] " + sig.name + " — invalid syntax.");
            ++failedCount;
            continue;
        }

        auto matchAddr = gorilla::ScanRemoteProcessAoB(hProcess, *parsedPattern);
        if (!matchAddr.has_value()) {
            gorilla::Logger::Instance().Warn("[FAIL] " + sig.name + " — pattern not found in live RAM.");
            ++failedCount;
            continue;
        }

        if (gorilla::PatchRemoteMemory(hProcess, *matchAddr, sig.patchOffset, *parsedPatch)) {
            std::ostringstream oss;
            oss << "[MATCH] " << sig.name << " (" << sig.category << ") live-patched at 0x"
                << std::hex << (*matchAddr + sig.patchOffset);
            gorilla::Logger::Instance().Info(oss.str());
            ++matchedCount;
        } else {
            gorilla::Logger::Instance().Error("[FAIL] " + sig.name + " — WriteProcessMemory failed.");
            ++failedCount;
        }
    }

    gorilla::Logger::Instance().Info(
        "=== Live Attach Complete: " + std::to_string(matchedCount) + " patched, " +
        std::to_string(skippedCount) + " skipped, " +
        std::to_string(failedCount) + " failed ==="
    );

    CloseHandle(hProcess);
    return 0;
}
