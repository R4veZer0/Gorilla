#pragma once

#include <chrono>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <mutex>
#include <sstream>
#include <string>

namespace gorilla {

class Logger {
public:
    static Logger& Instance() {
        static Logger instance;
        return instance;
    }

    void Init(const std::filesystem::path& logPath) {
        std::lock_guard<std::mutex> lock(mutex_);
        logFile_.open(logPath, std::ios::out | std::ios::trunc);
        initialized_ = logFile_.is_open();
    }

    void Info(const std::string& msg) { Write("INFO", msg); }
    void Warn(const std::string& msg) { Write("WARN", msg); }
    void Error(const std::string& msg) { Write("ERROR", msg); }

private:
    Logger() = default;
    ~Logger() {
        if (logFile_.is_open()) {
            logFile_.flush();
            logFile_.close();
        }
    }

    void Write(const char* level, const std::string& msg) {
        std::lock_guard<std::mutex> lock(mutex_);
        if (!initialized_ || !logFile_.is_open()) return;

        auto now = std::chrono::system_clock::now();
        auto t = std::chrono::system_clock::to_time_t(now);
        std::tm tmBuf{};
        localtime_s(&tmBuf, &t);

        logFile_ << "[" << std::put_time(&tmBuf, "%Y-%m-%d %H:%M:%S") << "] "
                 << "[" << level << "] " << msg << "\n";
        logFile_.flush();
    }

    std::mutex mutex_;
    std::ofstream logFile_;
    bool initialized_ = false;
};

} // namespace gorilla
