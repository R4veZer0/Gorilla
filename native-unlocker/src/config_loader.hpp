#pragma once

#include <cstdint>
#include <filesystem>
#include <string>
#include <unordered_map>
#include <vector>

namespace gorilla {

struct SignatureEntry {
    std::string id;
    std::string name;
    std::string category; // superstars, arenas, showcase, theIsland, entranceMotions
    std::string pattern;  // AoB hex string with ?? wildcards
    int32_t patchOffset = 0;
    std::string patchBytes;
    bool enabled = true;
};

struct UnlockerConfig {
    bool masterEnabled = true;
    std::unordered_map<std::string, bool> categories;

    bool IsCategoryEnabled(const std::string& category) const {
        if (!masterEnabled) return false;
        auto it = categories.find(category);
        return (it != categories.end()) ? it->second : true;
    }
};

/**
 * Locates Gorilla's _GorillaStaging / config directory relative to the game directory or %APPDATA%.
 */
std::filesystem::path FindGorillaConfigDir(const std::filesystem::path& gameDir);

/**
 * Reads Steam Build ID from ..\..\appmanifest_3717070.acf if present.
 */
std::string DetectSteamBuildId(const std::filesystem::path& gameDir);

/**
 * Loads unlocker-config.json from the config directory.
 */
UnlockerConfig LoadUnlockerConfig(const std::filesystem::path& configDir);

/**
 * Loads AoB signature entries for the specified Steam Build ID from signatures.json.
 * Falls back to the first verified build if exact Build ID is not specified.
 */
std::vector<SignatureEntry> LoadSignaturesForBuild(
    const std::filesystem::path& configDir,
    const std::string& buildId,
    std::string& outResolvedBuildId
);

} // namespace gorilla
