<div align="center">

<img src="build/icon.png" alt="Gorilla Studio" width="96" />

# Gorilla Studio

**Desktop Modding, Save Guard, and Offline Toolkit for WWE 2K26**

[![Version](https://img.shields.io/badge/Version-1.23.0-1f6feb?style=for-the-badge)](https://github.com/R4veZer0/Gorilla/releases/tag/v1.23.0)
[![Game Target](https://img.shields.io/badge/WWE%202K26-v1.22%20%E2%80%A2%20Build%2027225470-2ea44f?style=for-the-badge)](#status-snapshot)
[![License](https://img.shields.io/badge/License-GPL--3.0--or--later-blue?style=for-the-badge)](LICENSE)
[![Platform](https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-0078d4?style=for-the-badge)](#download--verify)
[![CI](https://img.shields.io/github/actions/workflow/status/R4veZer0/Gorilla/ci.yml?branch=main&style=for-the-badge&label=CI)](https://github.com/R4veZer0/Gorilla/actions)

[Download v1.23.0](https://github.com/R4veZer0/Gorilla/releases/tag/v1.23.0) • [Wiki](https://github.com/R4veZer0/Gorilla/wiki) • [Changelog](CHANGELOG.md) • [Issues](https://github.com/R4veZer0/Gorilla/issues)

</div>

---

## Status Snapshot

| Component | Status | Notes |
| :--- | :--- | :--- |
| **Master Game Unlocker** | `Implemented (v1.22)` | Patches `.jsfb` tables into `mods_override.cak` via `jsfbLib` (`verifyRefs`) for roster, CAS apparel, and hardcore props |
| **Third-Party Mod Loading (ForgeHook)** | `Verified Live (v1.23.0)` | `RedWolf_TheRock30YearsGFX.cak` accepted in registry slot `16` alongside `mods_override.cak` (slot `15`) on WWE 2K26 Build `27225470` |
| **Local Server Emulator** | `Unverified / Pending Live Test` | Local HTTPS endpoint (`443`), Root CA trust, and `hosts` routing are implemented in code; in-game live testing pending |

---

## What's New in v1.23.0

| Feature | Summary |
| :--- | :--- |
| **Mod Compatibility Scanner** | Pre-flight scanner for `.cak`, `.zip`, `.7z`, and `.rar` mod packages with 3-tier verdicts: `Compatible (Pre-Flight)`, `Fixable / Review`, and `Non-Compatible` |
| **Deep `.cak` FDIR Inspection & Safe Staging** | Inspects `.cak` FDIR tables without modifying stock `bakedfile*.cak` archives; preserves exact `.cak` filenames (FDIR v9.9 key derivation) and separates `_quarantined/`, `_sidecars/`, and `_unmapped/` |
| **Stock Build `27225470` Path Index** | Builds a local index of **321,236 paths across 15 stock `.cak` archives** to detect `mods_override.cak` overlaps, `_textures.tdb` conflicts, and unmapped loose assets |
| **Runtime Verification & Crash-Bisect Loop** | Captures Windows Event Viewer (`Event ID 1000`/`1001`, e.g., `0xc0000005`) and ForgeHook logs around Exhibition test launches to verify or bisect mods |
| **Clean Vendored Runtime (`GPL-3.0-or-later`)** | Ships only the **26 unmodified Aurora Forge `.js` modules** (`~257.6 KB`) in `electron/vendor/aurora-forge/` plus `texconv.exe` (MIT DirectXTex) in `build/bin/` |

---

## Download & Verify

Download **`Gorilla-Setup.exe`** from the [v1.23.0 Release](https://github.com/R4veZer0/Gorilla/releases/tag/v1.23.0):

| File | Size | SHA-256 |
| :--- | :--- | :--- |
| `Gorilla-Setup.exe` | `199,434,739` bytes (`~190.2 MiB`) | `431DC2E390BEEC34060B024B91CF8218164551121F7C40F1E01AC3BFFA7E3CDE` |

Verify the installer hash in PowerShell before running:

```powershell
Get-FileHash .\Gorilla-Setup.exe -Algorithm SHA256
```

<details>
<summary><strong>Quick Note on Removed v1.22.0 &amp; v1.22.1 Installers</strong></summary>

The earlier `Gorilla-Setup.exe` installer assets on releases `v1.22.0` and `v1.22.1` were removed during repository cleanup. Those early builds packaged unreferenced files from a local research directory, including an unused folder marked `All rights reserved` and `GPL-3.0-or-later` modules under an installer labeled `MIT` at the time.

**`v1.23.0` resolves this completely:** the repo and installer now align under **`GPL-3.0-or-later`**, bundle only the **26 verified runtime Aurora Forge `.js` modules** in `electron/vendor/aurora-forge/`, and place `texconv.exe` in `build/bin/`.

</details>

---

## Core Features

### 1. Master Game Unlocker & Local Server Emulator
- **Master Game Unlocker (`Implemented (v1.22)`):** Unlocks hidden roster entries, CAS/Island/Locker Code apparel, and custom match hardcore props inside `mods_override.cak` with `jsfbLib` reference verification.
- **Local Server Emulator (`Unverified / Pending Live Test`):** Provides a local HTTPS server (`127.0.0.1:443`) with replay/capture modes, temporary Root CA certificate management, and `hosts` entries (cleanly restored on stop).

### 2. Passwordless Firewall Scheduled Tasks (`Go Offline` / `Go Online`)
- One-time elevated setup registers `\Gorilla\Block2K` and `\Gorilla\Unblock2K` as `NT AUTHORITY\SYSTEM` tasks targeting `C:\Windows\System32\netsh.exe` and firewall rule group `Gorilla_2K_Block`.
- Subsequent **Go Offline / Go Online** toggles run without UAC prompts.

### 3. Full Save Guard (CAS, Universe & All Modes)
- Dynamically detects Steam `userdata\*\3717070\` via the Windows registry and creates atomic zip backups with SHA-256 manifests and backup pinning.
- Automatically **excludes** `%LOCALAPPDATA%\WWE 2K26\` caches (`PreBakeCache.bin`, `shaders\`, `ResourceSync\`, `CrashReporter\`) so backups stay compact and fast.

### 4. Custom Media, Images, 3D & Setup Tools
- **Custom Music & Video Injector:** Builds `Custom_Music.pck` and injects Create-An-Entrance `.bk2` channels (**Titantron**, **Stage & Ramp**, **Banner**, **Barricade**, **Ring Apron & Post**) with FFmpeg pre-scaling, safe-zone previews, and elevated `RADTools.exe` installation.
- **Images & AI Face:** Processes superstar renders (`Slot #9000+`), Creation Suite `.dds` logos (`WWEDesigns.jsfb` + `_textures.tdb`), and custom image backups.
- **3D & Wrestler Builder:** Decodes binary `.mcd` (v47) LOD 0 geometry and `.jmtl`/`.dds` textures into Three.js with `.obj`/`.mtl` export.
- **System Requirements & Loader Auto-Detect:** Detects `dinput8.dll`, `Plugins\`, `mods\mods_override.cak`, Visual C++ v14 (x64), and `.NET` prerequisites.

---

## Getting Started

1. Install **`Gorilla-Setup.exe`** (`v1.23.0`) and launch Gorilla Studio.
2. Disable **Steam Cloud** for WWE 2K26 before modifying saves or testing mods.
3. Verify prerequisites on the **Home** tab (**Loader**, **Visual C++ x64**, **Full Save Guard**) and create a pinned save backup first.
4. *(Optional)* Install 7-Zip (`winget install 7zip.7zip`) if you plan to scan `.7z` or `.rar` mod archives.
5. Open **Mods -> Mod Compatibility Scanner**, build the **Stock Build `27225470` Path Index** once, scan a mod package, stage it, and test offline in **Exhibition Mode** before running Universe Mode.

See the **[Getting Started](https://github.com/R4veZer0/Gorilla/wiki/Getting-Started)** Wiki page for full walkthroughs.

<details>
<summary><strong>Troubleshooting Quick Reference</strong></summary>

- **`UNMAPPED_LOOSE_ASSETS`:** The archive has no `.cak` and no recognized game-relative root path; map paths and bake into a `.cak` before enabling.
- **`0xc0000005` / Crash on Match Load:** Disable recently staged `.cak` mods, inspect `Check Last Launch Result` in the Mod Compatibility Scanner, and bisect one mod at a time in Exhibition Mode.
- **`.7z` / `.rar` Scan Unavailable:** Install 7-Zip (`winget install 7zip.7zip`) so `7z.exe` is available for read-only archive inspection.
- **Full Troubleshooting Guide:** See [Troubleshooting and Rollback](https://github.com/R4veZer0/Gorilla/wiki/Troubleshooting-and-Rollback).

</details>

---

## Build from Source

```powershell
git clone https://github.com/R4veZer0/Gorilla.git
cd Gorilla
npm install
npm run test
npm run build
```

- **Bundled binaries (`build/bin/`):** `texconv.exe` (MIT DirectXTex) and `ffmpeg.exe` / `ffprobe.exe` (GPLv3).
- **Vendored runtime (`electron/vendor/aurora-forge/`):** `26` unmodified Aurora Forge `.js` modules (`~257.6 KB`, `GPL-3.0-or-later`).
- **Installer packaging:** `npm run electron:build` outputs to `dist-installer\`.

---

## License & Attribution

- Gorilla Studio is licensed under the **GNU General Public License v3.0 or later (`GPL-3.0-or-later`)**. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).
- **Aurora Forge (`wwe26-loader` / `ForgeHook`):** Separate external project by `davegranlet` ([AuroraForge-Stable Releases](https://github.com/davegranlet/AuroraForge-Stable/releases)).
- **Disclaimer:** Gorilla Studio includes **no copyrighted WWE 2K26 game files, `.cak` archives, `.exe`/`.dll` binaries, or personal save data**. Use at your own risk on offline local setups.
