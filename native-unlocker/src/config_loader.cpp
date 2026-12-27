#include "config_loader.hpp"

#include <Windows.h>
#include <ShlObj.h>
#include <cctype>
#include <fstream>
#include <regex>
#include <sstream>
#include <variant>

namespace gorilla {

namespace {

// Lightweight self-contained JSON value representation
struct JsonValue;
using JsonObject = std::unordered_map<std::string, JsonValue>;
using JsonArray = std::vector<JsonValue>;

struct JsonValue {
    std::variant<std::nullptr_t, bool, double, std::string, JsonArray, JsonObject> data;

    bool IsObject() const { return std::holds_alternative<JsonObject>(data); }
    bool IsArray() const { return std::holds_alternative<JsonArray>(data); }
    bool IsString() const { return std::holds_alternative<std::string>(data); }
    bool IsBool() const { return std::holds_alternative<bool>(data); }
    bool IsNumber() const { return std::holds_alternative<double>(data); }

    const JsonObject* AsObject() const { return std::get_if<JsonObject>(&data); }
    const JsonArray* AsArray() const { return std::get_if<JsonArray>(&data); }

    std::string AsString(const std::string& def = "") const {
        if (auto* s = std::get_if<std::string>(&data)) return *s;
        return def;
    }

    bool AsBool(bool def = false) const {
        if (auto* b = std::get_if<bool>(&data)) return *b;
        return def;
    }

    int32_t AsInt(int32_t def = 0) const {
        if (auto* d = std::get_if<double>(&data)) return static_cast<int32_t>(*d);
        return def;
    }
};

class JsonParser {
public:
    explicit JsonParser(const std::string& src) : src_(src) {}

    bool Parse(JsonValue& out) {
        SkipWs();
        if (!ParseValue(out)) return false;
        SkipWs();
        return pos_ == src_.size();
    }

private:
    const std::string& src_;
    size_t pos_ = 0;

    void SkipWs() {
        while (pos_ < src_.size() && std::isspace(static_cast<unsigned char>(src_[pos_]))) {
            ++pos_;
        }
    }

    bool ParseValue(JsonValue& out) {
        SkipWs();
        if (pos_ >= src_.size()) return false;
        char c = src_[pos_];
        if (c == '{') return ParseObject(out);
        if (c == '[') return ParseArray(out);
        if (c == '"') {
            std::string s;
            if (!ParseString(s)) return false;
            out.data = std::move(s);
            return true;
        }
        if (c == 't' && src_.compare(pos_, 4, "true") == 0) {
            pos_ += 4;
            out.data = true;
            return true;
        }
        if (c == 'f' && src_.compare(pos_, 5, "false") == 0) {
            pos_ += 5;
            out.data = false;
            return true;
        }
        if (c == 'n' && src_.compare(pos_, 4, "null") == 0) {
            pos_ += 4;
            out.data = nullptr;
            return true;
        }
        if (c == '-' || std::isdigit(static_cast<unsigned char>(c))) {
            return ParseNumber(out);
        }
        return false;
    }

    bool ParseString(std::string& out) {
        if (pos_ >= src_.size() || src_[pos_] != '"') return false;
        ++pos_;
        out.clear();
        while (pos_ < src_.size()) {
            char c = src_[pos_++];
            if (c == '"') return true;
            if (c == '\\') {
                if (pos_ >= src_.size()) return false;
                char esc = src_[pos_++];
                switch (esc) {
                    case '"': out.push_back('"'); break;
                    case '\\': out.push_back('\\'); break;
                    case '/': out.push_back('/'); break;
                    case 'b': out.push_back('\b'); break;
                    case 'f': out.push_back('\f'); break;
                    case 'n': out.push_back('\n'); break;
                    case 'r': out.push_back('\r'); break;
                    case 't': out.push_back('\t'); break;
                    default: out.push_back(esc); break;
                }
            } else {
                out.push_back(c);
            }
        }
        return false;
    }

    bool ParseNumber(JsonValue& out) {
        size_t start = pos_;
        if (src_[pos_] == '-') ++pos_;
        while (pos_ < src_.size() && (std::isdigit(static_cast<unsigned char>(src_[pos_])) ||
               src_[pos_] == '.' || src_[pos_] == 'e' || src_[pos_] == 'E' ||
               src_[pos_] == '+' || src_[pos_] == '-')) {
            ++pos_;
        }
        try {
            out.data = std::stod(src_.substr(start, pos_ - start));
            return true;
        } catch (...) {
            return false;
        }
    }

    bool ParseArray(JsonValue& out) {
        ++pos_; // '['
        JsonArray arr;
        SkipWs();
        if (pos_ < src_.size() && src_[pos_] == ']') {
            ++pos_;
            out.data = std::move(arr);
            return true;
        }
        while (pos_ < src_.size()) {
            JsonValue elem;
            if (!ParseValue(elem)) return false;
            arr.push_back(std::move(elem));
            SkipWs();
            if (pos_ < src_.size() && src_[pos_] == ',') {
                ++pos_;
                continue;
            }
            if (pos_ < src_.size() && src_[pos_] == ']') {
                ++pos_;
                out.data = std::move(arr);
                return true;
            }
            return false;
        }
        return false;
    }

    bool ParseObject(JsonValue& out) {
        ++pos_; // '{'
        JsonObject obj;
        SkipWs();
        if (pos_ < src_.size() && src_[pos_] == '}') {
            ++pos_;
            out.data = std::move(obj);
            return true;
        }
        while (pos_ < src_.size()) {
            SkipWs();
            std::string key;
            if (!ParseString(key)) return false;
            SkipWs();
            if (pos_ >= src_.size() || src_[pos_] != ':') return false;
            ++pos_;
            JsonValue val;
            if (!ParseValue(val)) return false;
            obj[std::move(key)] = std::move(val);
            SkipWs();
            if (pos_ < src_.size() && src_[pos_] == ',') {
                ++pos_;
                continue;
            }
            if (pos_ < src_.size() && src_[pos_] == '}') {
                ++pos_;
                out.data = std::move(obj);
                return true;
            }
            return false;
        }
        return false;
    }
};

std::string ReadFileToString(const std::filesystem::path& p) {
    std::ifstream ifs(p, std::ios::in | std::ios::binary);
    if (!ifs.is_open()) return {};
    std::ostringstream oss;
    oss << ifs.rdbuf();
    return oss.str();
}

} // namespace

std::filesystem::path FindGorillaConfigDir(const std::filesystem::path& gameDir) {
    // 1. Check <gameDir>\_GorillaStaging
    auto localStaging = gameDir / "_GorillaStaging";
    if (std::filesystem::exists(localStaging / "signatures.json") ||
        std::filesystem::exists(localStaging / "unlocker-config.json")) {
        return localStaging;
    }

    // 2. Check %APPDATA%\gorilla-studio\_GorillaStaging
    PWSTR appDataPath = nullptr;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_RoamingAppData, 0, nullptr, &appDataPath)) && appDataPath) {
        std::filesystem::path appDataStaging = std::filesystem::path(appDataPath) / "gorilla-studio" / "_GorillaStaging";
        CoTaskMemFree(appDataPath);
        if (std::filesystem::exists(appDataStaging / "signatures.json") ||
            std::filesystem::exists(appDataStaging / "unlocker-config.json")) {
            return appDataStaging;
        }
    }

    // 3. Fallback to gameDir itself
    if (std::filesystem::exists(gameDir / "signatures.json")) {
        return gameDir;
    }

    return localStaging;
}

std::string DetectSteamBuildId(const std::filesystem::path& gameDir) {
    // Typical path: ...\steamapps\common\WWE 2K26 -> ..\..\appmanifest_3717070.acf
    auto acfPath = gameDir.parent_path().parent_path() / "appmanifest_3717070.acf";
    if (!std::filesystem::exists(acfPath)) {
        return "";
    }

    std::string content = ReadFileToString(acfPath);
    std::regex re(R"delim("buildid"\s+"(\d+)")delim", std::regex::icase);
    std::smatch m;
    if (std::regex_search(content, m, re) && m.size() > 1) {
        return m[1].str();
    }
    return "";
}

UnlockerConfig LoadUnlockerConfig(const std::filesystem::path& configDir) {
    UnlockerConfig cfg;
    auto cfgPath = configDir / "unlocker-config.json";
    std::string raw = ReadFileToString(cfgPath);
    if (raw.empty()) {
        return cfg;
    }

    JsonValue root;
    JsonParser parser(raw);
    if (!parser.Parse(root) || !root.IsObject()) {
        return cfg;
    }

    const auto* obj = root.AsObject();
    if (auto it = obj->find("masterEnabled"); it != obj->end()) {
        cfg.masterEnabled = it->second.AsBool(true);
    }
    if (auto it = obj->find("categories"); it != obj->end() && it->second.IsObject()) {
        for (const auto& [k, v] : *it->second.AsObject()) {
            cfg.categories[k] = v.AsBool(true);
        }
    }

    return cfg;
}

std::vector<SignatureEntry> LoadSignaturesForBuild(
    const std::filesystem::path& configDir,
    const std::string& buildId,
    std::string& outResolvedBuildId
) {
    std::vector<SignatureEntry> entries;
    auto sigPath = configDir / "signatures.json";
    std::string raw = ReadFileToString(sigPath);
    if (raw.empty()) {
        return entries;
    }

    JsonValue root;
    JsonParser parser(raw);
    if (!parser.Parse(root) || !root.IsObject()) {
        return entries;
    }

    const auto* rootObj = root.AsObject();
    auto buildsIt = rootObj->find("aobSignaturesByBuild");
    if (buildsIt == rootObj->end() || !buildsIt->second.IsObject()) {
        return entries;
    }

    const auto* buildsMap = buildsIt->second.AsObject();
    const JsonArray* sigArray = nullptr;

    if (!buildId.empty()) {
        auto targetIt = buildsMap->find(buildId);
        if (targetIt != buildsMap->end() && targetIt->second.IsArray()) {
            sigArray = targetIt->second.AsArray();
            outResolvedBuildId = buildId;
        }
    }

    if (!sigArray && !buildsMap->empty()) {
        const auto& first = *buildsMap->begin();
        if (first.second.IsArray()) {
            sigArray = first.second.AsArray();
            outResolvedBuildId = first.first;
        }
    }

    if (!sigArray) {
        return entries;
    }

    for (const auto& item : *sigArray) {
        const auto* itemObj = item.AsObject();
        if (!itemObj) continue;

        SignatureEntry entry;
        if (auto it = itemObj->find("id"); it != itemObj->end()) entry.id = it->second.AsString();
        if (auto it = itemObj->find("name"); it != itemObj->end()) entry.name = it->second.AsString();
        if (auto it = itemObj->find("category"); it != itemObj->end()) entry.category = it->second.AsString();
        if (auto it = itemObj->find("pattern"); it != itemObj->end()) entry.pattern = it->second.AsString();
        if (auto it = itemObj->find("patchOffset"); it != itemObj->end()) entry.patchOffset = it->second.AsInt(0);
        if (auto it = itemObj->find("patchBytes"); it != itemObj->end()) entry.patchBytes = it->second.AsString();
        if (auto it = itemObj->find("enabled"); it != itemObj->end()) entry.enabled = it->second.AsBool(true);

        if (!entry.pattern.empty() && !entry.patchBytes.empty()) {
            entries.push_back(std::move(entry));
        }
    }

    return entries;
}

} // namespace gorilla
