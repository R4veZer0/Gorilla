<div align="center">

<img src="build/icon.png" width="96" alt="Gorilla Studio Logo" />

# Gorilla Studio

**Offline Modding, Unlocker, Save Guard & Media Studio for WWE 2K26 (PC)**

[![Version](https://img.shields.io/badge/Version-1.23.0-60CDFF?style=for-the-badge)](https://github.com/R4veZer0/Gorilla/releases/tag/v1.23.0)
[![WWE 2K26](https://img.shields.io/badge/WWE%202K26-v1.22%20%7C%20Build%2027225470-6CCB5F?style=for-the-badge)](https://github.com/R4veZer0/Gorilla/releases/tag/v1.23.0)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011%20x64-0078D4?style=for-the-badge&logo=windows11&logoColor=white)](https://github.com/R4veZer0/Gorilla/releases/tag/v1.23.0)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-blue?style=for-the-badge)](LICENSE)
[![CI](https://github.com/R4veZer0/Gorilla/actions/workflows/ci.yml/badge.svg)](https://github.com/R4veZer0/Gorilla/actions/workflows/ci.yml)
<br />
[![Electron](https://img.shields.io/badge/Electron-33-47848F?style=for-the-badge&logo=electron&logoColor=white)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-6-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vitejs.dev/)
[![Three.js](https://img.shields.io/badge/Three.js-0.187-000000?style=for-the-badge&logo=threedotjs&logoColor=white)](https://threejs.org/)

[Download v1.23.0 Installer](https://github.com/R4veZer0/Gorilla/releases/tag/v1.23.0) • [Wiki Documentation](https://github.com/R4veZer0/Gorilla/wiki) • [Roadmap](https://github.com/R4veZer0/Gorilla/wiki/Roadmap-and-Planned-Additions) • [Features](#-at-a-glance-features) • [Unlocker & Emulator](#-master-game-unlocker--local-server-emulator) • [Firewall Tasks](#-firewall-scheduled-tasks-gorilla_2k_block) • [Save Guard](#-full-save-guard-cas-universe--all-modes) • [Getting Started](#-getting-started--requirements) • [Troubleshooting](#-safety-rollback--troubleshooting)

</div>

> [!IMPORTANT]
> **Legitimate Ownership & Offline Use Only:** You must own a legitimate PC copy of **WWE 2K26**. Gorilla Studio bundles **no** copyrighted game files, `.cak` archives, `dinput8.dll` / `.dlp` loaders, or personal saves. Never connect to 2K online services with modified archives or unlocked saves.

---

## 📋 At-a-Glance Features

Gorilla Studio organizes every workflow into six dedicated tabs inside the desktop app:

| Tab | Key Capabilities | Backend Services |
| :--- | :--- | :--- |
| **Home** | **Build ID Update Guard**, **Master Game Unlocker** (toggleable categories + **Make Unlocks Permanent** + Live RAM Attach), **Denuvo-Safe Offline Launcher** (`Gorilla_2K_Block` firewall + Steam Offline Mode), **Full Save Guard** (pinning, post-exit backups, SHA-256 verify, Steam-safe restore) | `unlockerService.ts`, `permanentUnlocker.ts`, `offlineGuard.ts`, `saveGuard.ts`, `processHook.ts` |
| **Mods** | **Mod Compatibility Scanner** (read-only `.zip`/`.7z`/`.rar`/`.cak`/folder pre-flight, deep `.cak` FDIR inspection, Tribute 26/BoothLab sidecar peek, Stock Build `27225470` Path Index, safe quarantine/staging, Exhibition runtime verification & crash-bisect), mod staging into `mods_override.cak`, **Weapon Wheel & Ringside Carnage Builder** | `modCompatibilityScanner.ts`, `cakInspector.ts`, `stockPathIndex.ts`, `modStagingService.ts`, `modRuntimeVerifier.ts`, `modManager.ts`, `weaponCarnageService.ts` |
| **Images & AI Face** | **Local Server Emulator** (HTTP/HTTPS replay & capture for 2K endpoints), **Custom Image & Creation Suite Logo Injector** (`texconv.exe` PNG/JPG/DDS -> `BC7_UNORM`/`BC3_UNORM` for renders `Slot #9000+` & `WWEDesigns.jsfb`), **Folder Save Backup Manager** | `localServerEmulator.ts`, `imageStudio.ts`, `creationLogoInjector.ts`, `customImageBackupService.ts` |
| **Music & Video** | **Custom Entrance Music** (FFmpeg -> `.wem` / `Custom_Music.pck`) + **Custom Entrance Video Injector** for all 5 screen channels (`Titantron.bk2`, `Stage.bk2`, `Banner.bk2`, `Barricade.bk2`, `Apron.bk2`) with auto-detected `.bk2` scaling & **16:9 Safe-Zone PNG Guide** | `mediaStudio.ts`, `VideoSafeZoneGuide.tsx` |
| **3D & Wrestler Builder** | Indexes `bakedfile*.cak` via `oo2core_9_win64.dll`, decodes binary `.mcd` (v47) LOD 0 meshes & `.jmtl`/`.dds` textures into a live **Three.js** viewport, proportion sliders, **Send to Blender** (`.obj` + `.mtl` + `.dds`), and CAW Quick-Editor | `wrestlerBuilder.ts`, `oodleHelper.ts`, `WrestlerViewport3D.tsx` |
| **Updates** | **System Requirements & Setup** (auto-detects Steam, game folder, SteamID save, VC++ v14 x64, RAD Video Tools, loader conflicts, firewall tasks), `signatures.json` Build Guard verification, and **About & Credits** | `systemRequirementsService.ts`, `steamDiscovery.ts` |

---

## 🔓 Master Game Unlocker & Local Server Emulator

### How Offline Unlocking Works
1. **Category Toggles & Live RAM Attach (`unlockerService.ts`):**
   - Toggle unlock categories (**Superstars**, **Arenas**, **Showcase**, **The Island**, **Entrance Motions**) from the **Home** tab. If `WWE2K26_x64.exe` is already running, Gorilla's process watcher (`processHook.ts`) can attach and patch active signatures in memory without restarting.
2. **Make Unlocks Permanent (`permanentUnlocker.ts`):**
   - Extracts fresh stock `.jsfb` tables from your local `bakedfile*.cak` archives in patch priority order using `oo2core_9_win64.dll`.
   - Patches `Roster/CharProfileTable.jsfb`, ChaCha20-encrypted `Hide/HideCtrlData.hidelink.jsfb`, and CAS/Orion/Shop/LockerCode tables (`cas/licenseditemtable.jsfb`, `orion/caspartsregistry/*.jsfb`, `orion/rewards/orionlockercoderewards.jsfb`, `orion/shop/shopitems.jsfb`) via `jsfbLib` (`verifyRefs`), then bakes them cleanly into `<GameDir>\mods\mods_override.cak`.
3. **Loader & ForgeHook Status Detection *(File-Presence Check Only)*:**
   - Gorilla case-insensitively checks `<GameDir>\dinput8.dll`, `<GameDir>\Plugins\`, and `<GameDir>\mods\mods_override.cak`.
   - **`DataCtrlLink.log` is only required for legacy `AuroraForge.CAKModLoader.ftrib` installs.** For newer **AuroraForge 3.9.14 / `wwe26-loader 1.79` (ForgeHook)** setups without `.ftrib`, Gorilla reads `forgehook-runtime_log.txt` / `cakehook-log.txt` or reports **`Loader active — Ready to mount mods_override.cak`** based on **file presence on disk**, not confirmed runtime injection. If `dinput8.dll` is missing, it shows **`Loader DLL missing — see setup steps below`**.

> [!WARNING]
> **Known Issues / Verification Status:**
> - **Third-Party Mod Loading (`Scanner & Pre-Flight Shipped (v1.23.0) • Live Exhibition Mounting Pending Verified Clean .cak`):** Gorilla `v1.23.0` ships the read-only **Mod Compatibility Scanner**, deep `.cak` FDIR inspection, Stock Build `27225470` Path Index, safe staging/quarantine, and Exhibition runtime verification/crash-bisect loop. However, third-party `.cak` runtime mounting with AuroraForge `3.9.14` (`wwe26-loader 1.79`), Pro Wrestling Mods packages, and custom music `.pck` packs still awaits a verified clean Exhibition test on Build `27225470` following earlier `0xc0000005` memory access violations. Gorilla's green loader badge checks **file presence only** (`dinput8.dll`, `Plugins\`, `mods\mods_override.cak`), not runtime injection.
> - **Master Game Unlocker (`Implemented (v1.22)`):** Category toggles, Live RAM Attach, and permanent `.jsfb` / ChaCha20 baking into `mods_override.cak` are implemented in v1.22.0 (in-game mounting of `mods_override.cak` depends on your external loader setup).
> - **Local Server Emulator (`Unverified / Pending Live Test`):** Implemented in code; local baseline checks confirmed TCP port `443` has no existing `LISTENING` socket (`Get-NetTCPConnection -LocalPort 443 -State Listen`) and `hosts` has zero active non-comment entries (no confirmed emulator failures yet), pending an isolated offline Exhibition smoke test.
> - Gorilla Studio's own launcher utilities (**Firewall Scheduled Tasks**, **Full Save Guard**) are verified and distinct from third-party runtime mod injection.

### How the Local Server Emulator Works (`localServerEmulator.ts`)
- **Purpose:** Provides a local HTTP/HTTPS replay & capture server for WWE 2K26 endpoints (`my.2k.com`, `api.2kcoretech.online`, `peg-26.wwe.2kgames.net`, `gs-26.wwe.2kgames.net`, `ugc.2k.com`, `images.wwe2k.com`, etc.) so custom image uploads and offline requests can be captured or replayed locally.
- **Clean Lifecycle & Automatic Rollback:** When started, the emulator temporarily adds `# >>> GORILLA_EMULATOR_START` ... `# <<< GORILLA_EMULATOR_END` entries to Windows `hosts` and installs a temporary local Root CA certificate. Clicking **Stop Emulator** automatically:
  1. Closes all HTTP/HTTPS listeners and port monitors,
  2. Restores pre-emulator mods from `_VanillaCaptureBackup`,
  3. Removes all Gorilla `hosts` entries,
  4. Uninstalls the temporary Root CA certificate, and
  5. Re-enforces the full offline `Gorilla_2K_Block` firewall state if active.

---

## 🛡️ Firewall Scheduled Tasks (`Gorilla_2K_Block`)

Gorilla Studio runs as a **standard non-elevated user** (`perMachine: false`) while keeping offline firewall switching prompt-free:

- **One-Time Elevated Setup:** On your first **Go Offline** / **Go Online** click (or via **Updates → System Requirements & Setup**), Gorilla launches a single elevated PowerShell setup script that:
  1. Creates/refreshes outbound block rules in the `Gorilla_2K_Block` firewall rule group.
  2. Registers two hardcoded Windows Scheduled Tasks under `\Gorilla\`:
     - **`\Gorilla\Block2K`** — runs `C:\Windows\System32\netsh.exe` with `advfirewall firewall set rule group="Gorilla_2K_Block" new enable=yes` as `NT AUTHORITY\SYSTEM`.
     - **`\Gorilla\Unblock2K`** — runs `C:\Windows\System32\netsh.exe` with `advfirewall firewall set rule group="Gorilla_2K_Block" new enable=no` as `NT AUTHORITY\SYSTEM`.
  3. Grants `Authenticated Users` Read & Execute (`(A;;GRGX;;;AU)`) on both tasks via `Schedule.Service` COM `SetSecurityDescriptor`.
- **Prompt-Free Toggles:** Every subsequent **Go Offline** / **Go Online** toggle triggers `\Gorilla\Block2K` or `\Gorilla\Unblock2K` silently without spawning repeated `Network Command Shell` (`netsh.exe`) UAC prompts, and verifies the live state via `Get-NetFirewallRule -Group "Gorilla_2K_Block"`.

---

## 💾 Full Save Guard (CAS, Universe & All Modes)

Full Save Guard protects your entire `<Steam>\userdata\<SteamID>\3717070\` directory (`remote\`, all numeric root files, and `remotecache.vdf` — covering CAS/CAWs, Universe, MyGM, Showcase, and settings):

- **Atomic Capture + SHA-256 Manifest:** Refuses mid-write backups while `WWE2K26_x64.exe` is running, embeds `backup-manifest.json` (timestamp, reason, label, `steamId`, `buildId`, file count, total bytes, and per-file `sha256`), writes to `.tmp`, and verifies the zip index before committing or pruning.
- **Before Launch & After Game Exit:** Automatically snapshots before **Play Offline Now** and ~3.5 seconds after `WWE2K26_x64.exe` exits so final save writes flush cleanly.
- **Pinned / Locked Snapshots & Mirror Folder:** Pin prized CAS saves (stored in `backups\pinned\`, protected from the rolling `15`-backup limit) with custom labels (e.g., `"Main CAS Safe"`), and optionally set a **Secondary Mirror Folder** that automatically receives a copy of every manual and pinned zip.
- **Backup History & Verify Drawer:** Inspect reason, label, SteamID/BuildID, file count, size, run live **SHA-256 Verify Integrity**, **Pin/Unpin**, **Open Folder**, or **Export Zip**.
- **Steam-Safe Restore:** Blocks restore if `WWE2K26_x64.exe` is running, warns if `steam.exe` is running (with a one-click **Close Steam & Restore** option), extracts to a temp folder to verify every file's SHA-256 first, creates an unpruned `pre-restore` safety backup, and replaces `3717070\` cleanly so stale files cannot remain inside `remote\`.

### Excluded Caches (`%LOCALAPPDATA%\WWE 2K26\`)

Routine save zips stay fast (~12 MB) by **excluding** local caches/telemetry and gracefully skipping `%APPDATA%\WWE 2K26\` if absent:

| Excluded Path (`%LOCALAPPDATA%\WWE 2K26\`) | Purpose | Included in Routine Zips? |
| :--- | :--- | :--- |
| `PreBakeCache.bin` (~8 GiB) | Game pre-bake binary cache | ❌ Excluded |
| `PrebakeCacheFileRegistry_*.bin` / `PrebakeCacheTextureDb_*.bin` | Pre-bake file & texture indexes | ❌ Excluded |
| `shaders\`, `promos\`, `CrashReporter\` | Compiled shaders, promo cache, crash dumps | ❌ Excluded |
| `ResourceSync\` (~296 MiB) | Synced online resource cache | ❌ Excluded *(optional one-time **Copy ResourceSync Cache** button in History)* |

---

## 🎨 Custom Images, Media, 3D Builder & System Setup

- **Custom Images & AI Face (`ImagesAiFacePage.tsx`):** Converts `.png`/`.jpg`/`.dds` via `texconv.exe` (`BC7_UNORM` / `BC3_UNORM`) for Superstar renders (`Slot #9000+`), Creation Suite logos (`Logo/WWEDesigns.jsfb` + `.dds` + `_textures.tdb`), and staged DDS mod packages, plus a quick `3717070\remote\` folder backup/restore panel.
- **Music & Video (`MediaPage.tsx`):** Converts audio tracks into `Custom_Music.pck` and encodes `.mp4`/`.mkv`/`.mov`/`.bk2` entrance videos for all 5 WWE 2K26 video channels (`Titantron.bk2`, `Stage.bk2`, `Banner.bk2`, `Barricade.bk2`, `Apron.bk2`) with native resolution detection, FFmpeg pre-scaling, and a downloadable `1920x1080` **16:9 Safe-Zone PNG Guide**.
- **3D & Wrestler Builder (`Builder3DPage.tsx`):** Extracts and decodes binary `.mcd` (v47) LOD 0 sub-meshes + `.jmtl`/`.dds` textures from `bakedfile*.cak` into an interactive Three.js viewport with sub-mesh visibility toggles, proportion sliders, **Send to Blender** (`.obj` + `.mtl` + `.dds`), and CAW quick-editing.
- **Zero-Hardcoded Auto-Detection (`steamDiscovery.ts` & `systemRequirementsService.ts`):** Resolves Steam from `HKCU\Software\Valve\Steam` (`SteamPath`, fallback `HKLM\SOFTWARE\WOW6432Node\Valve\Steam` `InstallPath`), scans `userdata\*\3717070\` (sorting by most recently modified account), and verifies Visual C++ v14 x64 (`vcruntime140.dll`, `vcruntime140_1.dll`, `msvcp140.dll`) and RAD Video Tools—with manual folder pickers persisted in `userData\config.json`.

---

## 🚀 Getting Started & Requirements

1. **Install Gorilla Studio v1.23.0 (Windows 10 / 11 64-bit; primarily tested on Windows 11):**
   - Download **`Gorilla-Setup.exe`** (`199,434,608` bytes, SHA-256: `C9B53E8F7D315DD9DE48EC822BDFCCA8EC89D47463FDC0FA6E60CB357DC846EE`) from the [v1.23.0 Release](https://github.com/R4veZer0/Gorilla/releases/tag/v1.23.0).
2. **Install Prerequisites (Checked Automatically in `Updates`):**
   - **Visual C++ v14 (x64) Runtime** (`vc_redist.x64.exe` from Microsoft if flagged missing).
   - **AuroraForge / Loader:** Download separately from [AuroraForge Releases](https://github.com/davegranlet/AuroraForge-Stable/releases) and place `dinput8.dll` + `Plugins\` in your WWE 2K26 folder (or use **Import Loader DLL**).
   - *(Optional)* **RAD Video Tools** for `.bk2` entrance video encoding.
3. **Disable Steam Cloud for WWE 2K26:**
   - In Steam → **WWE 2K26 → Properties → General**, disable **Keep games saves in the Steam Cloud** so Steam doesn't overwrite offline or restored `remote\` saves.
4. **Complete One-Time Firewall Task Setup & Play Offline:**
   - Click **Go Offline** on the Home tab (accept the single PowerShell UAC prompt to register `\Gorilla\Block2K`, `\Gorilla\Unblock2K`, and `Gorilla_2K_Block`), then use **Play Offline Now** to auto-backup your save and launch in Steam Offline Mode.

---

<details>
<summary><strong>🛠️ Safety, Rollback & Troubleshooting (Click to Expand)</strong></summary>

### Verify Firewall Scheduled Tasks & Rule Group
Run in PowerShell:
```powershell
Get-ScheduledTask -TaskPath "\Gorilla\"
Get-NetFirewallRule -Group "Gorilla_2K_Block" | Select-Object DisplayName, Enabled, Action
```

### Common Issues
- **UAC Cancelled During Firewall Setup:** Gorilla catches `Win32Exception (1223)` cleanly without crashing and leaves status accurate (`UNBLOCKED` / `PARTIAL`). Click **Go Offline** again or use **Setup Firewall Tasks** in **Updates**.
- **`Loader DLL missing — see setup steps below`:** `<GameDir>\dinput8.dll` was not found. Install AuroraForge from [AuroraForge Releases](https://github.com/davegranlet/AuroraForge-Stable/releases) or click **Import Loader DLL**.
- **Steam Running During Save Restore:** Gorilla blocks restore if `WWE2K26_x64.exe` is open and prompts **Close Steam & Restore** if `steam.exe` is running so Steam cannot lock or overwrite `remote\` and `remotecache.vdf`.
- **Stopping the Local Server Emulator:** Always click **Stop Emulator** before closing Gorilla if you started capture/replay mode so `hosts`, the temporary Root CA, and `_VanillaCaptureBackup` mods are restored cleanly.

</details>

---

## 💻 Build from Source

```powershell
git clone https://github.com/R4veZer0/Gorilla.git
cd Gorilla
npm install
```

| Script | Purpose |
| :--- | :--- |
| `npm run dev` | Start Vite renderer dev server |
| `npm run electron:dev` | Run Vite + Electron in development mode |
| `npm run build` | Type-check (`tsc`), build renderer (`vite build`), and compile Electron main/preload (`tsc -p tsconfig.node.json`) |
| `npm run electron:build` | Build portable `Gorilla.exe` |
| `npm run electron:installer` | Build NSIS installer `dist-installer\Gorilla-Setup.exe` |

> [!NOTE]
> **External Binaries for Packaging:** Fresh Git clones include the minimal vendored Aurora Forge runtime modules (`electron/vendor/aurora-forge/`) and do **not** require an untracked `reference-schemas/` folder. Compiled `.exe` and `.dll` files are excluded from Git—before running `npm run electron:build` or `npm run electron:installer`, place the required FFmpeg shared binaries and `texconv.exe` into `build/bin/` (plus `GorillaOodleHelper.exe` as listed in [build/bin/README.md](build/bin/README.md)). `npm run build` and `npm test` work without them.

---

## 📜 License, Disclaimer & Credits

- **License:** Released under the [GNU General Public License v3.0 or later (GPL-3.0-or-later)](LICENSE).
- **Vendored Runtime Subset:** Includes minimal unmodified `.js` modules from **Aurora Forge NT100** (`Copyright (C) 2026 VikingStudios / Dave Granlet`, `GPL-3.0-or-later`) in `electron/vendor/aurora-forge/`.
- **Author:** Created by **R4veZer0** • Supported by **Antigravity**
- **External Loader:** **AuroraForge** (`dinput8.dll` / `.dlp` runtime loader) is a separate external project ([AuroraForge Releases](https://github.com/davegranlet/AuroraForge-Stable/releases)) and is not bundled in this repository.
- **Icon Attribution:** Gorilla icons created by [egorpolyakov - Flaticon](https://www.flaticon.com/free-icons/gorilla)
- **Third-Party Tools & Licenses:** See [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt) and [build/licenses/GPL-3.0.txt](build/licenses/GPL-3.0.txt) (FFmpeg, DirectXTex `texconv`, Electron).
- **No Affiliation:** Unofficial fan-made modding utility with no affiliation with Take-Two Interactive, 2K, Visual Concepts, or WWE.
