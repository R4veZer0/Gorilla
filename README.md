# Gorilla Studio — Version 1.22

Offline companion launcher, firewall toggle, and save backup utility for **WWE 2K26 v1.22 (Build 27225470)** on PC.

## Verified Features (v1.22.0)

- **Single-Group Firewall Toggle (`Gorilla_2K_Block`):**
  - Registers `\Gorilla\Block2K` and `\Gorilla\Unblock2K` Windows Scheduled Tasks (`NT AUTHORITY\SYSTEM` running `C:\Windows\System32\netsh.exe`) via a single elevated setup step so subsequent **Go Offline** / **Go Online** toggles switch the `Gorilla_2K_Block` outbound rule group without repeated `netsh.exe` UAC prompts.
- **Full Save Guard (CAS, Universe & All Modes):**
  - Atomically zips the full Steam `userdata\<SteamID>\3717070\` save directory (`remote\`, numeric root files, and `remotecache.vdf`) with an embedded `backup-manifest.json` containing per-file `SHA-256` hashes.
  - Explicitly excludes `%LOCALAPPDATA%\WWE 2K26\` caches (`PreBakeCache.bin`, `PrebakeCacheFileRegistry_*.bin`, `PrebakeCacheTextureDb_*.bin`, `shaders\`, `promos\`, `ResourceSync\`, and `CrashReporter\`) from routine save zips (with an optional one-time **Copy ResourceSync Cache** button in the History drawer), and gracefully skips absent `%APPDATA%\WWE 2K26\`.
  - Supports **Before Launch** and **After Game Exit** (~3.5s post-exit delay) auto-backups, **Pinned / Locked Snapshots** stored outside the rolling `15`-backup limit (`backups\pinned\`), an optional **Secondary Mirror Folder** for manual and pinned zips, and a **Backup History & Verify** drawer with live SHA-256 integrity checks, **Open Folder**, and **Export Zip**.
  - **Steam-Safe Restore:** Blocks restore while `WWE2K26_x64.exe` is running, warns (with a **Close Steam & Restore** option) if `steam.exe` is running, verifies every file's SHA-256 in a temp directory first, creates an unpruned `pre-restore` safety backup, and replaces `3717070\` cleanly without leaving stale files.
- **AuroraForge / ForgeHook Loader Detection:**
  - Case-insensitively detects `dinput8.dll`, `Plugins\`, and `mods\mods_override.cak`.
  - Restricts `DataCtrlLink.log` checks strictly to legacy `AuroraForge.CAKModLoader.ftrib` installs; for newer ForgeHook / `wwe26-loader 1.79` setups without `.ftrib`, reads `forgehook-runtime_log.txt` / `cakehook-log.txt` or reports **Loader active — Ready to mount mods_override.cak**.
- **System Requirements & Auto-Detection:**
  - Auto-detects Steam install path (`HKCU\Software\Valve\Steam` `SteamPath` with `HKLM\SOFTWARE\WOW6432Node\Valve\Steam` `InstallPath` fallback), `WWE 2K26` folder, active SteamID save folder, Visual C++ v14 x64 runtime, and RAD Video Tools, with manual folder overrides persisted in `userData\config.json`.

## Requirements & Disclaimer

No copyrighted game files, `.cak` archives, DLL loaders, or personal saves are included in this repository. Download **AuroraForge** separately from [AuroraForge Releases](https://github.com/davegranlet/AuroraForge-Stable/releases).
