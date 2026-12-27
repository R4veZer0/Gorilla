# Changelog

All notable changes to **Gorilla Studio** are documented in this file.
Versioning aligns with **WWE 2K26 v1.22 (Steam Build `27225470`)** using SemVer (`1.22.0` -> `1.22.x`).

## [1.23.0] - 2026-12-27

### Added
- **Universal Read-Only Mod Compatibility Scanner (`Mods` Tab & `npm run scan:test-mods`):**
  - Read-only streaming inspection for `.zip` (`yauzl`), `.7z`/`.rar` (via system `7z.exe`), loose folders, and standalone `.cak` archives with 3-tier verdict (**`Compatible (Pre-Flight)`**, **`Fixable / Review`**, **`Non-Compatible`**).
  - Deep `.cak` FDIR inspection (`cak-reader.js`) detecting `_textures.tdb`, shared `.jsfb`/`.adefs` tables, duplicate/zero-byte entries, and filename-key recovery warnings.
  - One-time cached **Stock Build `27225470` Path Index** (`321,236` paths across `15` stock `.cak` archives confirmed live) for cross-checking unknown virtual paths and `mods_override.cak` / multi-mod conflicts.
  - Read-only **Tribute 26** (`.arenaprofile` CSV, `.propmaps` FlatBuffers `Asse`) & **BoothLab** (`.booth` JSON) sidecar metadata peek, README tool/filename-mismatch hints, pre-`2026-12-16` timestamp cue, and `UNMAPPED_LOOSE_ASSETS` loose-pack protection.
  - **Safe Staging (`Strip & Stage Safe Parts`):** Unwraps nested folders, quarantines foreign `.dll`/`.exe`/`.ftrib`/`Plugins/` into `_quarantined/`, holds sidecars in `_sidecars/` and unmapped loose assets in `_unmapped/`, preserves exact `.cak` filenames with SHA-256 verification, and provides Enable/Disable/Remove rollback without touching `bakedfile*.cak` or `mods_override.cak`.
  - **Runtime Verification & Crash-Bisect Loop:** Exhibition `last-launch.json` snapshot (with inline `snapshotBanner` + `Saving...` feedback and error handling), `forgehook-runtime_log.txt` / `forgehook_game_archives.txt` (`acceptedMods=`) parser, PowerShell `Get-WinEvent` (`Event ID 1000`/`1001`, `0xc0000005`) crash detector, `Runtime Verified (Build 27225470)` / `Crashed / Needs Review` badges, and binary bisect (`Bisect Half`).
  - **First Live Verified Third-Party `.cak` Mount (Build `27225470`):** `RedWolf_TheRock30YearsGFX.cak` (staged via Gorilla) mounted cleanly under ForgeHook in registry slot `16` alongside `mods_override.cak` in slot `15` (`forgehook_game_archives.txt: acceptedMods=mods_override.cak,RedWolf_TheRock30YearsGFX.cak`).

### Changed
- **License & Packaging Cleanup (`GPL-3.0-or-later`):** Aligned project license to **`GPL-3.0-or-later`**, vendored only the `26` unmodified Aurora Forge NT100 runtime `.js` modules (`~257.6 KB`) in `electron/vendor/aurora-forge/` (with verbatim `LICENSE` and `NOTICE.md`), moved `texconv.exe` (MIT DirectXTex) to `build/bin/`, and removed the blanket `reference-schemas/` `extraResources` entry (dropping `umbrella-app/` and unreferenced research/author-local scripts from packaged builds).

## [1.22.1] - 2026-12-27

### Fixed
- **RAD Video Tools (`RADTools.exe`) Elevation / `EACCES` Fix:**
  - Replaced bare `execFileSync` (`spawnSync`) in `electron/services/mediaStudio.ts` with an async elevated PowerShell `Start-Process -Verb RunAs -Wait -PassThru` launch (`electron/services/radInstallHelpers.ts`) because `RADTools.exe` embeds `requestedExecutionLevel="requireAdministrator"`.
  - Added early installed-binary check (`resolveRadBinkCli`), PE `MZ` (`0x4D 0x5A`) executable validation with auto-redownload if truncated/corrupt, `Unblock-File` for `Zone.Identifier`, and clear error handling for UAC cancellation (Win32 `1223`) and non-zero exit codes.
  - Custom Video Injection confirmed working locally after the fix.

## [1.22.0] - 2026-12-27

### Added
- **Full Save Guard (CAS, Universe & All Modes):**
  - Atomic zipping of the full `<Steam>\userdata\<SteamID>\3717070\` directory (`remote\`, numeric root metadata files, and `remotecache.vdf`) with an embedded `backup-manifest.json` containing per-file `SHA-256` hashes.
  - Automatic **Before Launch** (`pre-launch`) and **After Game Exit** (`post-exit`, ~3.5s flush delay) backups, plus mid-write refusal while `WWE2K26_x64.exe` is running.
  - **Pinned / Locked Snapshots** (`backups\pinned\`) protected from the `15`-backup rolling limit, optional **Secondary Mirror Folder**, and **Backup History & Verify** drawer (**Verify Integrity**, **Open Folder**, **Export Zip**).
  - **Steam-Safe Restore** with `WWE2K26_x64.exe` / `steam.exe` checks, **Close Steam & Restore**, temp SHA-256 verification, unpruned `pre-restore` snapshot, and clean `3717070\` replacement.
  - Explicit exclusion of `%LOCALAPPDATA%\WWE 2K26\` caches (`PreBakeCache.bin`, `PrebakeCacheFileRegistry_*.bin`, `PrebakeCacheTextureDb_*.bin`, `shaders\`, `promos\`, `ResourceSync\`, `CrashReporter\`) from routine save zips, with an optional one-time **Copy ResourceSync Cache** action.
- **Single-Group Firewall Automation (`Gorilla_2K_Block`):**
  - One-time elevated PowerShell setup registering `\Gorilla\Block2K` and `\Gorilla\Unblock2K` (`NT AUTHORITY\SYSTEM` running `C:\Windows\System32\netsh.exe`) so Go Offline / Go Online toggles run without repeated UAC prompts.
- **Master Game Unlocker & Local Server Emulator:**
  - Toggleable offline unlock categories with Live RAM Attach and **Make Unlocks Permanent** (`CharProfileTable.jsfb`, ChaCha20-encrypted `HideCtrlData.hidelink.jsfb`, and CAS/Orion/Shop/LockerCode `.jsfb` tables into `mods_override.cak`).
  - Local HTTP/HTTPS replay & live capture emulator with automatic restoration of `_VanillaCaptureBackup`, `hosts`, temporary Root CA, and offline firewall state on stop.
- **Creation, Media & 3D Tools:**
  - Mod staging + **Weapon Wheel & Ringside Carnage Builder**, **Custom Image & Creation Suite Logo Injector** (`texconv.exe`), **Custom Entrance Music** (`Custom_Music.pck`), **5-Channel Custom Entrance Video Injector** with **16:9 Safe-Zone PNG Guide**, **3D & Wrestler Builder** (Three.js + Blender export), and **System Requirements & Setup** auto-detection.
- **Documentation & Licensing:**
  - Added MIT `LICENSE`, `README.md`, `CHANGELOG.md`, and 15-page GitHub Wiki.

### Fixed
- **AuroraForge 3.9.14 / ForgeHook Loader Detection:** Restricted `DataCtrlLink.log` checks strictly to legacy `AuroraForge.CAKModLoader.ftrib`; newer ForgeHook / `wwe26-loader 1.79` installs now display **`Loader active — Ready to mount mods_override.cak`** based on disk file presence (`dinput8.dll`, `Plugins\`, `mods\mods_override.cak`).
- **Steam Account Discovery:** Prioritized `HKCU\Software\Valve\Steam` (`SteamPath`) with `HKLM\SOFTWARE\WOW6432Node\Valve\Steam` (`InstallPath`) fallback and sorted `userdata\*\3717070\` by newest `mtime`.

### Known Issues / Verification Status
- **Third-Party Mod Loading (`Verified Live — ForgeHook mounted RedWolf_TheRock30YearsGFX.cak in slot 16 alongside mods_override.cak on Build 27225470`):** Verified cleanly with a pre-flight-scanned `.cak` mod; individual third-party `.cak` / `.pck` packages should still be scanned and tested in Exhibition Mode first. Gorilla's loader badge checks disk file presence only.
- **Local Server Emulator (`Unverified / Pending Live Test`):** Implemented in code; local baseline checks confirmed TCP port `443` has no `LISTENING` socket and `hosts` has zero active non-comment entries, pending an isolated offline Exhibition smoke test on Build `27225470`. (**Master Game Unlocker** offline `.jsfb` / ChaCha20 baking is **`Implemented (v1.22)`**; runtime mounting of `mods_override.cak` depends on external loader setup.)
