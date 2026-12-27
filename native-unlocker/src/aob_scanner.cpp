#include "aob_scanner.hpp"

#include <Windows.h>
#include <Psapi.h>
#include <cctype>
#include <cstring>
#include <sstream>

namespace gorilla {

namespace {

std::optional<uint8_t> ParseByteToken(const std::string& tok) {
    if (tok.size() != 2 || !std::isxdigit(static_cast<unsigned char>(tok[0])) ||
        !std::isxdigit(static_cast<unsigned char>(tok[1]))) {
        return std::nullopt;
    }
    return static_cast<uint8_t>(std::stoul(tok, nullptr, 16));
}

} // namespace

std::optional<AoBPattern> ParseAoBPattern(const std::string& patternStr) {
    AoBPattern result;
    std::istringstream iss(patternStr);
    std::string token;

    while (iss >> token) {
        if (token == "?" || token == "??") {
            result.bytes.push_back(0x00);
            result.mask.push_back(false);
        } else {
            auto b = ParseByteToken(token);
            if (!b.has_value()) {
                return std::nullopt;
            }
            result.bytes.push_back(*b);
            result.mask.push_back(true);
        }
    }

    if (result.bytes.empty()) {
        return std::nullopt;
    }
    return result;
}

std::optional<std::vector<uint8_t>> ParseHexBytes(const std::string& hexStr) {
    std::vector<uint8_t> out;
    std::istringstream iss(hexStr);
    std::string token;

    while (iss >> token) {
        auto b = ParseByteToken(token);
        if (!b.has_value()) {
            return std::nullopt;
        }
        out.push_back(*b);
    }

    if (out.empty()) {
        return std::nullopt;
    }
    return out;
}

std::optional<uintptr_t> ScanModuleAoB(const wchar_t* moduleName, const AoBPattern& pattern) {
    HMODULE hMod = GetModuleHandleW(moduleName);
    if (!hMod) {
        return std::nullopt;
    }

    MODULEINFO modInfo{};
    if (!GetModuleInformation(GetCurrentProcess(), hMod, &modInfo, sizeof(modInfo))) {
        return std::nullopt;
    }

    const auto* base = static_cast<const uint8_t*>(modInfo.lpBaseOfDll);
    const size_t size = static_cast<size_t>(modInfo.SizeOfImage);
    const size_t patLen = pattern.bytes.size();

    if (patLen == 0 || size < patLen) {
        return std::nullopt;
    }

    // Walk committed readable memory pages inside the module to avoid guard/unmapped faults
    size_t offset = 0;
    while (offset < size) {
        MEMORY_BASIC_INFORMATION mbi{};
        if (VirtualQuery(base + offset, &mbi, sizeof(mbi)) == 0) {
            break;
        }

        const bool isReadable =
            (mbi.State == MEM_COMMIT) &&
            !(mbi.Protect & PAGE_GUARD) &&
            !(mbi.Protect & PAGE_NOACCESS);

        const uintptr_t regionStart = reinterpret_cast<uintptr_t>(mbi.BaseAddress);
        const uintptr_t moduleStart = reinterpret_cast<uintptr_t>(base);
        const uintptr_t moduleEnd = moduleStart + size;

        const uintptr_t scanStart = (regionStart < moduleStart) ? moduleStart : regionStart;
        const uintptr_t regionEnd = regionStart + mbi.RegionSize;
        const uintptr_t scanEnd = (regionEnd > moduleEnd) ? moduleEnd : regionEnd;

        if (isReadable && scanEnd > scanStart && (scanEnd - scanStart) >= patLen) {
            const auto* ptr = reinterpret_cast<const uint8_t*>(scanStart);
            const size_t scanLen = static_cast<size_t>(scanEnd - scanStart);

            for (size_t i = 0; i <= scanLen - patLen; ++i) {
                bool matched = true;
                for (size_t j = 0; j < patLen; ++j) {
                    if (pattern.mask[j] && ptr[i + j] != pattern.bytes[j]) {
                        matched = false;
                        break;
                    }
                }
                if (matched) {
                    return reinterpret_cast<uintptr_t>(ptr + i);
                }
            }
        }

        offset = static_cast<size_t>(regionEnd - moduleStart);
    }

    return std::nullopt;
}

bool PatchMemory(uintptr_t targetAddress, int32_t patchOffset, const std::vector<uint8_t>& patchBytes) {
    if (targetAddress == 0 || patchBytes.empty()) {
        return false;
    }

    auto* dest = reinterpret_cast<void*>(targetAddress + patchOffset);
    DWORD oldProtect = 0;

    if (!VirtualProtect(dest, patchBytes.size(), PAGE_EXECUTE_READWRITE, &oldProtect)) {
        return false;
    }

    std::memcpy(dest, patchBytes.data(), patchBytes.size());

    DWORD dummy = 0;
    VirtualProtect(dest, patchBytes.size(), oldProtect, &dummy);
    FlushInstructionCache(GetCurrentProcess(), dest, patchBytes.size());
    return true;
}

std::optional<uintptr_t> ScanRemoteProcessAoB(HANDLE hProcess, const AoBPattern& pattern) {
    if (!hProcess || pattern.bytes.empty()) {
        return std::nullopt;
    }

    HMODULE hMods[1024]{};
    DWORD cbNeeded = 0;
    if (!EnumProcessModulesEx(hProcess, hMods, sizeof(hMods), &cbNeeded, LIST_MODULES_64BIT) ||
        cbNeeded < sizeof(HMODULE)) {
        return std::nullopt;
    }

    // Index 0 is the main game executable module
    MODULEINFO modInfo{};
    if (!GetModuleInformation(hProcess, hMods[0], &modInfo, sizeof(modInfo))) {
        return std::nullopt;
    }

    const uintptr_t moduleStart = reinterpret_cast<uintptr_t>(modInfo.lpBaseOfDll);
    const uintptr_t moduleEnd = moduleStart + static_cast<size_t>(modInfo.SizeOfImage);
    const size_t patLen = pattern.bytes.size();

    uintptr_t cursor = moduleStart;
    while (cursor < moduleEnd) {
        MEMORY_BASIC_INFORMATION mbi{};
        if (VirtualQueryEx(hProcess, reinterpret_cast<LPCVOID>(cursor), &mbi, sizeof(mbi)) == 0) {
            break;
        }

        const uintptr_t regionStart = reinterpret_cast<uintptr_t>(mbi.BaseAddress);
        const uintptr_t regionEnd = regionStart + mbi.RegionSize;
        const bool isReadable =
            (mbi.State == MEM_COMMIT) &&
            !(mbi.Protect & PAGE_GUARD) &&
            !(mbi.Protect & PAGE_NOACCESS);

        const uintptr_t scanStart = (regionStart < moduleStart) ? moduleStart : regionStart;
        const uintptr_t scanEnd = (regionEnd > moduleEnd) ? moduleEnd : regionEnd;

        if (isReadable && scanEnd > scanStart && (scanEnd - scanStart) >= patLen) {
            const size_t regionBytes = static_cast<size_t>(scanEnd - scanStart);
            std::vector<uint8_t> buffer(regionBytes);
            SIZE_T bytesRead = 0;

            if (ReadProcessMemory(hProcess, reinterpret_cast<LPCVOID>(scanStart), buffer.data(), regionBytes, &bytesRead) &&
                bytesRead >= patLen) {
                for (size_t i = 0; i <= bytesRead - patLen; ++i) {
                    bool matched = true;
                    for (size_t j = 0; j < patLen; ++j) {
                        if (pattern.mask[j] && buffer[i + j] != pattern.bytes[j]) {
                            matched = false;
                            break;
                        }
                    }
                    if (matched) {
                        return scanStart + i;
                    }
                }
            }
        }

        cursor = regionEnd;
    }

    return std::nullopt;
}

bool PatchRemoteMemory(
    HANDLE hProcess,
    uintptr_t targetAddress,
    int32_t patchOffset,
    const std::vector<uint8_t>& patchBytes
) {
    if (!hProcess || targetAddress == 0 || patchBytes.empty()) {
        return false;
    }

    auto* dest = reinterpret_cast<LPVOID>(targetAddress + patchOffset);
    DWORD oldProtect = 0;

    if (!VirtualProtectEx(hProcess, dest, patchBytes.size(), PAGE_EXECUTE_READWRITE, &oldProtect)) {
        return false;
    }

    SIZE_T written = 0;
    const BOOL ok = WriteProcessMemory(hProcess, dest, patchBytes.data(), patchBytes.size(), &written);

    DWORD dummy = 0;
    VirtualProtectEx(hProcess, dest, patchBytes.size(), oldProtect, &dummy);
    FlushInstructionCache(hProcess, dest, patchBytes.size());
    return ok && written == patchBytes.size();
}

} // namespace gorilla
