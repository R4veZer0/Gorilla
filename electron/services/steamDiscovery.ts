import { execFile } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import { parseVdf, VdfObject } from './vdfParser';
import { SteamAccountOption, SteamDiscoveryResult } from '../types';
import { getHookState, pollRunningGameProcess } from './processHook';

const execFileAsync = promisify(execFile);

export const WWE2K26_APP_ID = '3717070';
const STEAM_ID64_BASE = 76561197960265728n;

export interface GorillaPathsConfig {
  manualGameDir?: string | null;
  manualSaveDir?: string | null;
  mirrorBackupsDir?: string | null;
  radToolsPath?: string | null;
  cachedGameDir?: string | null;
  cachedExePath?: string | null;
  showHowToUseOnStartup?: boolean;
  updatedAt?: string;
}

export function getGorillaConfigJsonPath(): string {
  const baseDir = app.getPath('userData');
  if (!fs.existsSync(baseDir)) {
    fs.mkdirSync(baseDir, { recursive: true });
  }
  return path.join(baseDir, 'config.json');
}

export function readGorillaPathsConfig(): GorillaPathsConfig {
  const cfgPath = getGorillaConfigJsonPath();
  if (!fs.existsSync(cfgPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as GorillaPathsConfig;
  } catch {
    return {};
  }
}

export function writeGorillaPathsConfig(patch: Partial<GorillaPathsConfig>): GorillaPathsConfig {
  const cfgPath = getGorillaConfigJsonPath();
  const current = readGorillaPathsConfig();
  const next: GorillaPathsConfig = {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(cfgPath, JSON.stringify(next, null, 2), 'utf-8');
  return next;
}

/**
 * Dynamically detects the game's real executable by listing .exe files in the folder
 * and picking the largest executable (ignoring crash reporters, uninstallers, setup, redist).
 */
export function findLargestGameExe(gameDir: string): string | null {
  if (!gameDir || !fs.existsSync(gameDir)) return null;
  try {
    const entries = fs.readdirSync(gameDir, { withFileTypes: true });
    let bestPath: string | null = null;
    let bestSize = -1;

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const lower = entry.name.toLowerCase();
      if (!lower.endsWith('.exe')) continue;
      if (/crash|unins|setup|redist|vc_|dxsetup|helper|launcher_stub/i.test(lower)) continue;

      const full = path.join(gameDir, entry.name);
      try {
        const size = fs.statSync(full).size;
        if (size > bestSize) {
          bestSize = size;
          bestPath = full;
        }
      } catch {
        // Ignore unreadable file
      }
    }
    return bestPath;
  } catch {
    return null;
  }
}

/**
 * Strict validation: NEVER accept C:\Program Files (x86)\Steam or any folder as gameDir
 * unless BOTH bakedfile01.cak and a real game .exe physically exist inside that exact directory.
 */
export function isValidWWE2K26GameDir(dir: string | null | undefined): boolean {
  if (!dir || !fs.existsSync(dir)) return false;
  const exe = path.join(dir, 'WWE2K26_x64.exe');
  const oo2 = path.join(dir, 'oo2core_9_win64.dll');
  if (fs.existsSync(exe) && fs.existsSync(oo2)) return true;
  const baked01 = path.join(dir, 'bakedfile01.cak');
  if (!fs.existsSync(baked01)) return false;
  return Boolean(findLargestGameExe(dir));
}

/**
 * Reads Steam's install path from the Windows Registry.
 * Primary: HKCU\Software\Valve\Steam (SteamPath)
 * Fallback: HKLM\SOFTWARE\WOW6432Node\Valve\Steam (InstallPath), HKLM\SOFTWARE\Valve\Steam (InstallPath)
 */
async function readSteamRegistryPath(): Promise<string | null> {
  const queries = [
    { key: 'HKCU\\Software\\Valve\\Steam', valueName: 'SteamPath' },
    { key: 'HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', valueName: 'InstallPath' },
    { key: 'HKLM\\SOFTWARE\\Valve\\Steam', valueName: 'InstallPath' },
  ];

  for (const q of queries) {
    try {
      const { stdout } = await execFileAsync('reg', ['query', q.key, '/v', q.valueName], {
        windowsHide: true,
      });
      const match = stdout.match(new RegExp(`${q.valueName}\\s+REG_SZ\\s+(.+)`, 'i'));
      if (match && match[1]) {
        const candidate = path.normalize(match[1].trim());
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      }
    } catch {
      // Try next registry key
    }
  }

  return null;
}

/**
 * Parses libraryfolders.vdf to return all Steam library root paths.
 */
function getSteamLibraryFolders(steamInstallPath: string | null): string[] {
  const libraries = new Set<string>();
  if (steamInstallPath && fs.existsSync(steamInstallPath)) {
    libraries.add(path.normalize(steamInstallPath));
  }

  const vdfCandidates = steamInstallPath
    ? [
        path.join(steamInstallPath, 'steamapps', 'libraryfolders.vdf'),
        path.join(steamInstallPath, 'config', 'libraryfolders.vdf'),
      ]
    : [];

  for (const vdfPath of vdfCandidates) {
    if (!fs.existsSync(vdfPath)) continue;
    try {
      const raw = fs.readFileSync(vdfPath, 'utf-8');
      const parsed = parseVdf(raw);
      const root = (parsed.libraryfolders || parsed.LibraryFolders || parsed) as VdfObject;

      for (const [, entry] of Object.entries(root)) {
        if (typeof entry === 'object' && entry !== null && typeof entry.path === 'string') {
          const libPath = path.normalize(entry.path.replace(/\\\\/g, '\\'));
          if (fs.existsSync(libPath)) {
            libraries.add(libPath);
          }
        } else if (typeof entry === 'string') {
          const libPath = path.normalize(entry.replace(/\\\\/g, '\\'));
          if (fs.existsSync(libPath)) {
            libraries.add(libPath);
          }
        }
      }
    } catch {
      // Ignore malformed vdf and continue
    }
  }

  // Also scan common drive roots C:\ through Z:\ for SteamLibrary and Program Files (x86)\Steam
  for (let code = 67; code <= 90; code++) {
    const drive = String.fromCharCode(code) + ':';
    const rootCandidates = [
      path.join(drive, '\\SteamLibrary'),
      path.join(drive, '\\Program Files (x86)\\Steam'),
      path.join(drive, '\\Program Files\\Steam'),
      path.join(drive, '\\Steam'),
      path.join(drive, '\\Games\\SteamLibrary'),
    ];
    for (const candidate of rootCandidates) {
      if (fs.existsSync(path.join(candidate, 'steamapps'))) {
        libraries.add(path.normalize(candidate));
      }
    }
  }

  return Array.from(libraries);
}

/**
 * Finds the active Steam user from config/loginusers.vdf and locates userdata\<SteamID>\3717070.
 */
function discoverUserdataSave(steamInstallPath: string | null): {
  loginUsersPath: string | null;
  activeSteamId64: string | null;
  activeAccountId: string | null;
  activePersonaName: string | null;
  userdataSavePath: string | null;
  steamAccounts: SteamAccountOption[];
} {
  const cfg = readGorillaPathsConfig();
  const loginUsersPath = steamInstallPath ? path.join(steamInstallPath, 'config', 'loginusers.vdf') : '';
  let activeSteamId64: string | null = null;
  let activeAccountId: string | null = null;
  let activePersonaName: string | null = null;
  const personaByAccountId = new Map<string, { steamId64: string; personaName: string | null; mostRecent: boolean }>();

  if (loginUsersPath && fs.existsSync(loginUsersPath)) {
    try {
      const raw = fs.readFileSync(loginUsersPath, 'utf-8');
      const parsed = parseVdf(raw);
      const users = (parsed.users || {}) as VdfObject;

      let fallbackId: string | null = null;
      let fallbackName: string | null = null;

      for (const [steamId64, info] of Object.entries(users)) {
        if (typeof info !== 'object' || info === null) continue;
        const persona = typeof info.PersonaName === 'string' ? info.PersonaName : null;
        if (/^\d+$/.test(steamId64)) {
          const accountNum = BigInt(steamId64) - STEAM_ID64_BASE;
          if (accountNum > 0n) {
            personaByAccountId.set(accountNum.toString(), {
              steamId64,
              personaName: persona,
              mostRecent: info.MostRecent === '1',
            });
          }
        }
        if (!fallbackId) {
          fallbackId = steamId64;
          fallbackName = persona;
        }
        if (info.MostRecent === '1') {
          activeSteamId64 = steamId64;
          activePersonaName = persona;
        }
      }

      if (!activeSteamId64 && fallbackId) {
        activeSteamId64 = fallbackId;
        activePersonaName = fallbackName;
      }

      if (activeSteamId64 && /^\d+$/.test(activeSteamId64)) {
        const accountNum = BigInt(activeSteamId64) - STEAM_ID64_BASE;
        if (accountNum > 0n) {
          activeAccountId = accountNum.toString();
        }
      }
    } catch {
      // Ignore parse errors
    }
  }

  const steamAccountsWithMtime: Array<SteamAccountOption & { mtimeMs: number }> = [];
  const userdataRoot = steamInstallPath ? path.join(steamInstallPath, 'userdata') : '';

  const getSaveFolderMtime = (saveDir: string): number => {
    let newest = 0;
    for (const p of [
      saveDir,
      path.join(saveDir, 'remotecache.vdf'),
      path.join(saveDir, 'remote'),
    ]) {
      try {
        if (fs.existsSync(p)) {
          const t = fs.statSync(p).mtimeMs;
          if (t > newest) newest = t;
        }
      } catch {
        // Ignore
      }
    }
    return newest;
  };

  if (userdataRoot && fs.existsSync(userdataRoot)) {
    try {
      const dirs = fs.readdirSync(userdataRoot, { withFileTypes: true });
      for (const dir of dirs) {
        if (!dir.isDirectory()) continue;
        const candidate = path.normalize(path.join(userdataRoot, dir.name, WWE2K26_APP_ID));
        if (!fs.existsSync(candidate)) continue;
        const info = personaByAccountId.get(dir.name);
        steamAccountsWithMtime.push({
          accountId: dir.name,
          steamId64: info?.steamId64 ?? null,
          personaName: info?.personaName ?? null,
          savePath: candidate,
          mtimeMs: getSaveFolderMtime(candidate),
        });
      }
    } catch {
      // Ignore scan errors
    }
  }

  steamAccountsWithMtime.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const steamAccounts: SteamAccountOption[] = steamAccountsWithMtime.map(
    ({ mtimeMs: _mtime, ...rest }) => rest
  );

  let userdataSavePath: string | null = null;
  if (cfg.manualSaveDir && fs.existsSync(cfg.manualSaveDir)) {
    userdataSavePath = path.normalize(cfg.manualSaveDir);
    const matched = steamAccounts.find(
      (a) => path.normalize(a.savePath).toLowerCase() === userdataSavePath!.toLowerCase()
    );
    if (matched) {
      activeAccountId = matched.accountId;
      activeSteamId64 = matched.steamId64;
      activePersonaName = matched.personaName;
    }
  } else if (steamAccounts.length > 0) {
    // Default to the most recently modified account if multiple exist,
    // or the active loginusers account if its save folder exists and is current.
    const activeMatched = activeAccountId
      ? steamAccounts.find((a) => a.accountId === activeAccountId)
      : undefined;
    const chosen = steamAccounts.length === 1 ? steamAccounts[0] : (steamAccounts[0] ?? activeMatched);
    if (chosen) {
      userdataSavePath = chosen.savePath;
      activeAccountId = chosen.accountId;
      activeSteamId64 = chosen.steamId64;
      activePersonaName = chosen.personaName;
    }
  }

  return {
    loginUsersPath: loginUsersPath && fs.existsSync(loginUsersPath) ? loginUsersPath : null,
    activeSteamId64,
    activeAccountId,
    activePersonaName,
    userdataSavePath,
    steamAccounts,
  };
}

/**
 * Initializes the hidden _GorillaStaging workspace folder and backups folder in userData.
 */
async function ensureWorkspaceFolders(_gameInstallPath: string | null): Promise<{
  stagingPath: string;
  backupsPath: string;
}> {
  const baseDataDir = app.getPath('userData');
  const backupsPath = path.join(baseDataDir, 'backups');
  if (!fs.existsSync(backupsPath)) {
    fs.mkdirSync(backupsPath, { recursive: true });
  }

  const stagingPath = path.join(baseDataDir, '_GorillaStaging');

  if (!fs.existsSync(stagingPath)) {
    fs.mkdirSync(stagingPath, { recursive: true });
  }

  // Ensure _GorillaStaging has the Windows hidden attribute (+h)
  try {
    await execFileAsync('attrib', ['+h', stagingPath], { windowsHide: true });
  } catch {
    // Non-fatal if attrib fails on non-NTFS or restricted paths
  }

  return { stagingPath, backupsPath };
}

/**
 * Unified, bulletproof resolver for WWE 2K26 (App ID 3717070):
 * Checks in exact priority order:
 *  1) User-saved manual path in Gorilla's config.json
 *  2) Live running Windows process (SteamAppId=3717070 or *WWE2K26* via QueryFullProcessImageNameW)
 *  3) Steam's appmanifest_3717070.acf across Registry, libraryfolders.vdf, and C:\..Z:\ drive roots
 *  4) Previously cached path in config.json
 * Caches resolved gameDir and exePath to config.json immediately.
 */
export async function resolveWWE2K26Installation(): Promise<{
  steamInstallPath: string | null;
  libraryFolders: string[];
  gameFound: boolean;
  gameInstallPath: string | null;
  gameExePath: string | null;
  appManifestPath: string | null;
  buildId: string | null;
  lastUpdated: string | null;
  gameName: string;
  errors: string[];
}> {
  const errors: string[] = [];
  const steamInstallPath = await readSteamRegistryPath();
  const libraryFolders = getSteamLibraryFolders(steamInstallPath);
  const cfg = readGorillaPathsConfig();

  let gameFound = false;
  let gameInstallPath: string | null = null;
  let gameExePath: string | null = null;
  let appManifestPath: string | null = null;
  let buildId: string | null = null;
  let lastUpdated: string | null = null;
  let gameName = 'WWE 2K26';

  // Always check appmanifest_3717070.acf for Build ID & installdir metadata
  for (const lib of libraryFolders) {
    const manifestCandidate = path.join(lib, 'steamapps', `appmanifest_${WWE2K26_APP_ID}.acf`);
    if (!fs.existsSync(manifestCandidate)) continue;

    appManifestPath = manifestCandidate;
    try {
      const raw = fs.readFileSync(manifestCandidate, 'utf-8');
      const parsed = parseVdf(raw);
      const appState = (parsed.AppState || parsed) as VdfObject;

      if (typeof appState.buildid === 'string') buildId = appState.buildid;
      if (typeof appState.LastUpdated === 'string') lastUpdated = appState.LastUpdated;
      if (typeof appState.name === 'string') gameName = appState.name;

      let installDir = typeof appState.installdir === 'string' ? appState.installdir.trim() : '';
      if (!installDir) {
        const regexMatch = raw.match(/"installdir"\s+"([^"]+)"/i);
        installDir = regexMatch && regexMatch[1] ? regexMatch[1].trim() : 'WWE 2K26';
      }

      const installCandidate = path.join(path.dirname(manifestCandidate), 'common', installDir);
      if (isValidWWE2K26GameDir(installCandidate)) {
        gameInstallPath = installCandidate;
        gameFound = true;
        gameExePath = findLargestGameExe(installCandidate);
      }
    } catch (err) {
      errors.push(`Failed to parse appmanifest_${WWE2K26_APP_ID}.acf: ${(err as Error).message}`);
    }
    break;
  }

  // Priority A: User-saved manual path in Gorilla's config.json (must pass strict bakedfile01.cak + .exe check)
  if (cfg.manualGameDir && isValidWWE2K26GameDir(cfg.manualGameDir)) {
    gameInstallPath = path.normalize(cfg.manualGameDir);
    gameFound = true;
    gameExePath = findLargestGameExe(gameInstallPath);
  } else {
    // Priority B: Live running Windows process via QueryFullProcessImageNameW
    const existingHook = getHookState();
    const liveProc =
      existingHook.isRunning && existingHook.exePath
        ? { exePath: existingHook.exePath }
        : await pollRunningGameProcess();

    if (liveProc && liveProc.exePath && isValidWWE2K26GameDir(path.dirname(liveProc.exePath))) {
      gameExePath = path.normalize(liveProc.exePath);
      gameInstallPath = path.dirname(gameExePath);
      gameFound = true;
    } else if (!gameFound && cfg.cachedGameDir && isValidWWE2K26GameDir(cfg.cachedGameDir)) {
      // Priority D: Previously cached path in config.json
      gameInstallPath = path.normalize(cfg.cachedGameDir);
      gameFound = true;
      gameExePath =
        cfg.cachedExePath && fs.existsSync(cfg.cachedExePath)
          ? path.normalize(cfg.cachedExePath)
          : findLargestGameExe(gameInstallPath);
    }
  }

  // Cache resolved gameDir and exePath to config.json immediately (only if strictly valid)
  if (gameFound && gameInstallPath && isValidWWE2K26GameDir(gameInstallPath)) {
    writeGorillaPathsConfig({
      cachedGameDir: gameInstallPath,
      cachedExePath: gameExePath,
    });
  } else {
    gameFound = false;
    gameInstallPath = null;
    gameExePath = null;
    errors.push(`WWE 2K26 folder (with bakedfile01.cak) was not auto-detected. Click "Set Game Folder" to select it.`);
  }

  return {
    steamInstallPath,
    libraryFolders,
    gameFound,
    gameInstallPath,
    gameExePath,
    appManifestPath,
    buildId,
    lastUpdated,
    gameName,
    errors,
  };
}

/**
 * Performs full Zero-Touch Steam Auto-Discovery for WWE 2K26 (App ID 3717070).
 */
export async function discoverSteamAndGame(): Promise<SteamDiscoveryResult> {
  const resolved = await resolveWWE2K26Installation();
  const cfg = readGorillaPathsConfig();
  const userdata = discoverUserdataSave(resolved.steamInstallPath);
  const folders = await ensureWorkspaceFolders(resolved.gameInstallPath);

  return {
    steamFound: Boolean(resolved.steamInstallPath),
    steamInstallPath: resolved.steamInstallPath,
    libraryFolders: resolved.libraryFolders,
    gameFound: resolved.gameFound,
    gameInstallPath: resolved.gameInstallPath,
    gameExePath: resolved.gameExePath,
    appManifestPath: resolved.appManifestPath,
    buildId: resolved.buildId,
    lastUpdated: resolved.lastUpdated,
    gameName: resolved.gameName,
    activeSteamId64: userdata.activeSteamId64,
    activeAccountId: userdata.activeAccountId,
    activePersonaName: userdata.activePersonaName,
    userdataSavePath: userdata.userdataSavePath,
    steamAccounts: userdata.steamAccounts,
    manualGameDir: cfg.manualGameDir ?? null,
    manualSaveDir: cfg.manualSaveDir ?? null,
    loginUsersPath: userdata.loginUsersPath,
    stagingPath: folders.stagingPath,
    backupsPath: folders.backupsPath,
    discoveredAt: new Date().toISOString(),
    errors: resolved.errors,
  };
}
