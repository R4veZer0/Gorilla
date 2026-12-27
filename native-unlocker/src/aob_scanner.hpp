#pragma once

#include <Windows.h>
#include <cstdint>
#include <optional>
#include <string>
#include <vector>

namespace gorilla {

struct AoBPattern {
    std::vector<uint8_t> bytes;
    std::vector<bool> mask; // true = exact match, false = wildcard (??)
};

/**
 * Parses an AoB hex string like "48 8B 05 ?? ?? ?? ?? 84 C0 74 12"
 * into a byte array and wildcard mask.
 */
std::optional<AoBPattern> ParseAoBPattern(const std::string& patternStr);

/**
 * Parses a hex byte string like "B0 01 90" or "90 90" into raw bytes.
 */
std::optional<std::vector<uint8_t>> ParseHexBytes(const std::string& hexStr);

/**
 * Scans the specified module in volatile RAM for the AoB pattern.
 * Returns the first matching virtual address, or std::nullopt if not found.
 */
std::optional<uintptr_t> ScanModuleAoB(const wchar_t* moduleName, const AoBPattern& pattern);

/**
 * Applies a volatile RAM byte patch at targetAddress + patchOffset using VirtualProtect.
 */
bool PatchMemory(uintptr_t targetAddress, int32_t patchOffset, const std::vector<uint8_t>& patchBytes);

/**
 * Live Attach Mode: Scans the main module of a running remote process handle (OpenProcess)
 * using VirtualQueryEx + ReadProcessMemory.
 */
std::optional<uintptr_t> ScanRemoteProcessAoB(HANDLE hProcess, const AoBPattern& pattern);

/**
 * Live Attach Mode: Patches volatile RAM in a running remote process handle
 * using VirtualProtectEx + WriteProcessMemory + FlushInstructionCache.
 */
bool PatchRemoteMemory(
    HANDLE hProcess,
    uintptr_t targetAddress,
    int32_t patchOffset,
    const std::vector<uint8_t>& patchBytes
);

} // namespace gorilla
