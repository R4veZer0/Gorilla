import AdmZip from 'adm-zip';
import { execFile } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';

const execFileAsync = promisify(execFile);
import {
  ActionResult,
  BuildGuardStatus,
  NativeUnlockerStatus,
  SignaturesManifest,
  SteamDiscoveryResult,
  UnlockerConfig,
} from '../types';

const DEFAULT_SIGNATURES: SignaturesManifest = {
  appId: '3717070',
  gameName: 'WWE 2K26',
  verifiedBuilds: [
    {
      buildId: '27225470',
      label: 'WWE 2K26 Update 1.22 (Dec 16, 2026)',
      verifiedAt: '2026-12-26',
      notes: 'Build 27225470 (Update 1.22, Depot 3717071, Manifest 5243514340215829514) audited; WWE2K26_x64.exe SHA256=4FC56D3CA0094999C645817606D992634DB266C653E8203F9BEF70089A59A8E0; Oodle/CAK & JSFB unlocks verified.',
    },
    {
      buildId: '26478166',
      label: 'WWE 2K26 Launch / Verified Build',
      verifiedAt: '2026-11-30',
      notes: 'All unlocker memory & save signatures verified for offline play.',
    },
  ],
  categories: [
    {
      id: 'superstars',
      label: 'Superstars & Personas',
      description: 'Unlocks all locked roster superstars, MyFACTION persona cards, and hidden variants.',
    },
    {
      id: 'arenas',
      label: 'Arenas',
      description: 'Unlocks all classic, PLE, and MyRISE arenas for Exhibition and Universe Mode.',
    },
    {
      id: 'showcase',
      label: 'Showcase & MyRISE',
      description: 'Unlocks all Showcase rewards, championships, and MyRISE unlockable gear.',
    },
    {
      id: 'theIsland',
      label: 'The Island',
      description: 'Unlocks The Island cosmetics, parts, and offline-accessible items.',
    },
    {
      id: 'entranceMotions',
      label: 'Entrance Motions',
      description: 'Unlocks all restricted entrance motions, trons, and music themes.',
    },
  ],
  aobSignaturesByBuild: {},
};

const DEFAULT_UNLOCKER_CONFIG: UnlockerConfig = {
  masterEnabled: true,
  categories: {
    superstars: true,
    arenas: true,
    showcase: true,
    theIsland: true,
    entranceMotions: true,
  },
  lastModified: new Date().toISOString(),
};

function getBaseConfigDir(): string {
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
  return portableDir && fs.existsSync(portableDir) ? portableDir : app.getPath('userData');
}

function getSignaturesWritePath(stagingPath?: string): string {
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
  if (portableDir && fs.existsSync(portableDir)) {
    return path.join(portableDir, 'signatures.json');
  }
  if (stagingPath && fs.existsSync(stagingPath)) {
    return path.join(stagingPath, 'signatures.json');
  }
  return path.join(getBaseConfigDir(), 'signatures.json');
}

export function loadSignatures(stagingPath?: string): SignaturesManifest {
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
  const candidates = [
    portableDir ? path.join(portableDir, 'signatures.json') : '',
    stagingPath ? path.join(stagingPath, 'signatures.json') : '',
    path.join(app.getPath('userData'), 'signatures.json'),
    path.join(app.getAppPath(), 'signatures.json'),
    path.join(process.resourcesPath || '', 'signatures.json'),
    path.join(process.cwd(), 'signatures.json'),
  ];

  for (const p of candidates) {
    if (p && fs.existsSync(p)) {
      try {
        const raw = fs.readFileSync(p, 'utf-8');
        const parsed = JSON.parse(raw) as SignaturesManifest;
        // Merge any newly shipped verifiedBuilds from DEFAULT_SIGNATURES so a stale
        // external signatures.json next to Gorilla.exe never masks verified builds.
        const existingIds = new Set((parsed.verifiedBuilds || []).map((b) => String(b.buildId)));
        const missingDefaults = DEFAULT_SIGNATURES.verifiedBuilds.filter(
          (b) => !existingIds.has(String(b.buildId))
        );
        if (missingDefaults.length > 0) {
          parsed.verifiedBuilds = [...missingDefaults, ...(parsed.verifiedBuilds || [])];
        }
        return parsed;
      } catch {
        // Fall through
      }
    }
  }

  return DEFAULT_SIGNATURES;
}

/**
 * Persists an updated signatures.json into Gorilla's staging config directory
 * (and workspace signatures.json in dev mode) so the native dinput8.dll picks it up.
 */
export function saveSignatures(
  manifest: SignaturesManifest,
  stagingPath?: string
): ActionResult<SignaturesManifest> {
  try {
    const serialized = JSON.stringify(manifest, null, 2);

    if (stagingPath) {
      if (!fs.existsSync(stagingPath)) {
        fs.mkdirSync(stagingPath, { recursive: true });
      }
      fs.writeFileSync(path.join(stagingPath, 'signatures.json'), serialized, 'utf-8');
    }

    const userDataSigPath = getSignaturesWritePath();
    fs.writeFileSync(userDataSigPath, serialized, 'utf-8');

    const devSigPath = path.join(app.getAppPath(), 'signatures.json');
    if (fs.existsSync(devSigPath)) {
      fs.writeFileSync(devSigPath, serialized, 'utf-8');
    }

    return {
      ok: true,
      message: 'Signatures updated and synced for the native unlocker.',
      data: manifest,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Failed to save signatures.json: ${(err as Error).message}`,
    };
  }
}

export function evaluateBuildGuard(
  discovery: SteamDiscoveryResult,
  signatures: SignaturesManifest
): BuildGuardStatus {
  const latestVerifiedBuild =
    signatures.verifiedBuilds.length > 0 ? signatures.verifiedBuilds[0] : null;

  if (!discovery.gameFound || !discovery.buildId) {
    return {
      detectedBuildId: discovery.buildId,
      isVerified: false,
      status: 'not_installed',
      matchedBuild: null,
      latestVerifiedBuild,
      message: 'WWE 2K26 was not detected yet. Install the game via Steam or re-scan on the Updates tab.',
    };
  }

  const matched =
    signatures.verifiedBuilds.find((b) => b.buildId === discovery.buildId) || null;

  if (matched) {
    return {
      detectedBuildId: discovery.buildId,
      isVerified: true,
      status: 'verified',
      matchedBuild: matched,
      latestVerifiedBuild,
      message: `Build ${discovery.buildId} is verified and safe for offline unlocking.`,
    };
  }

  return {
    detectedBuildId: discovery.buildId,
    isVerified: false,
    status: 'unverified',
    matchedBuild: null,
    latestVerifiedBuild,
    message: `New Steam Build ID (${discovery.buildId}) detected! It has not been verified in signatures.json yet. Stay offline and back up your Universe save before unlocking.`,
  };
}

export function loadUnlockerConfig(stagingPath: string): UnlockerConfig {
  const configPath = path.join(stagingPath, 'unlocker-config.json');
  if (fs.existsSync(configPath)) {
    try {
      const raw = fs.readFileSync(configPath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<UnlockerConfig>;
      return {
        masterEnabled: parsed.masterEnabled ?? true,
        categories: {
          ...DEFAULT_UNLOCKER_CONFIG.categories,
          ...(parsed.categories || {}),
        },
        lastModified: parsed.lastModified || new Date().toISOString(),
      };
    } catch {
      // Fallback to default
    }
  }

  saveUnlockerConfig(stagingPath, DEFAULT_UNLOCKER_CONFIG);
  return DEFAULT_UNLOCKER_CONFIG;
}

export function saveUnlockerConfig(stagingPath: string, config: UnlockerConfig): UnlockerConfig {
  if (!fs.existsSync(stagingPath)) {
    fs.mkdirSync(stagingPath, { recursive: true });
  }
  const updated: UnlockerConfig = {
    ...config,
    lastModified: new Date().toISOString(),
  };
  const configPath = path.join(stagingPath, 'unlocker-config.json');
  fs.writeFileSync(configPath, JSON.stringify(updated, null, 2), 'utf-8');
  return updated;
}

function findCompiledProxyDll(): string | null {
  const candidates = [
    path.join(app.getAppPath(), 'native-unlocker', 'build', 'dinput8.dll'),
    path.join(app.getAppPath(), 'native-unlocker', 'build', 'Release', 'dinput8.dll'),
    path.join(app.getAppPath(), 'native-unlocker', 'dinput8.dll'),
    path.join(process.resourcesPath || '', 'native-unlocker', 'build', 'dinput8.dll'),
    path.join(process.resourcesPath || '', 'native-unlocker', 'dinput8.dll'),
    path.join(process.cwd(), 'native-unlocker', 'build', 'dinput8.dll'),
    path.join(process.cwd(), 'native-unlocker', 'build', 'Release', 'dinput8.dll'),
  ];

  for (const p of candidates) {
    if (p && fs.existsSync(p)) {
      return p;
    }
  }
  return null;
}

function findCompiledAttachHelper(): string | null {
  const candidates = [
    path.join(app.getAppPath(), 'native-unlocker', 'build', 'Release', 'gorilla_attach.exe'),
    path.join(app.getAppPath(), 'native-unlocker', 'gorilla_attach.exe'),
    path.join(process.resourcesPath || '', 'native-unlocker', 'build', 'Release', 'gorilla_attach.exe'),
    path.join(process.resourcesPath || '', 'native-unlocker', 'gorilla_attach.exe'),
    path.join(process.cwd(), 'native-unlocker', 'build', 'Release', 'gorilla_attach.exe'),
  ];

  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

/**
 * Live Attach Mode: If WWE 2K26 is already running when MASTER GAME UNLOCKER is toggled ON,
 * attaches to the live PID via gorilla_attach.exe (OpenProcess + AoB scan + WriteProcessMemory).
 */
export async function attachLiveUnlockerToPid(
  pid: number,
  stagingPath: string
): Promise<ActionResult> {
  const attachExe = findCompiledAttachHelper();
  if (!attachExe) {
    return {
      ok: false,
      message: 'Live attach helper (gorilla_attach.exe) is not compiled yet. Run native-unlocker/build.bat to enable instant live RAM patching.',
    };
  }

  try {
    await execFileAsync(attachExe, [String(pid), stagingPath], {
      windowsHide: true,
      timeout: 15000,
    });
    return {
      ok: true,
      message: `Live-attached to PID ${pid} and unlocked enabled categories in RAM.`,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Live attach failed for PID ${pid}: ${(err as Error).message}`,
    };
  }
}

const MIN_REAL_CAKEHOOK_BYTES = 20 * 1024;

/**
 * Detects an active mod loader installation in the WWE 2K26 root directory:
 * - Aurora Forge: dinput8.dll (> 20 KB) + plugins\*.ftrib
 * - CakeHook: dinput8.dll (> 20 KB) + Plugins\cakehook.dlp
 */
export function isAuroraForgeActiveInGameDir(gameDir: string | null | undefined): boolean {
  if (!gameDir || !fs.existsSync(gameDir)) return false;
  const dinputPath = path.join(gameDir, 'dinput8.dll');
  const pluginsDir = path.join(gameDir, 'plugins');
  if (!fs.existsSync(dinputPath) || !fs.existsSync(pluginsDir)) return false;
  try {
    if (fs.statSync(dinputPath).size <= MIN_REAL_CAKEHOOK_BYTES) return false;
    return fs.readdirSync(pluginsDir).some((f) => f.toLowerCase().endsWith('.ftrib'));
  } catch {
    return false;
  }
}

export function isCakeHookActiveInGameDir(gameDir: string | null | undefined): boolean {
  if (!gameDir || !fs.existsSync(gameDir)) return false;
  if (isAuroraForgeActiveInGameDir(gameDir)) return true;
  const dinputPath = path.join(gameDir, 'dinput8.dll');
  const cakehookDlpPath = path.join(gameDir, 'Plugins', 'cakehook.dlp');
  if (!fs.existsSync(dinputPath) || !fs.existsSync(cakehookDlpPath)) return false;
  try {
    return fs.statSync(dinputPath).size > MIN_REAL_CAKEHOOK_BYTES;
  } catch {
    return false;
  }
}

function copyDirRecursiveSync(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursiveSync(s, d);
    } else if (entry.isFile()) {
      fs.copyFileSync(s, d);
    }
  }
}

function findCakeHookRoot(dir: string): string {
  if (fs.existsSync(path.join(dir, 'dinput8.dll')) || fs.existsSync(path.join(dir, 'Plugins'))) {
    return dir;
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const sub = path.join(dir, entry.name);
    if (fs.existsSync(path.join(sub, 'dinput8.dll')) || fs.existsSync(path.join(sub, 'Plugins'))) {
      return sub;
    }
  }
  return dir;
}

/**
 * Imports a CakeHook .zip archive, extracted folder, or loader .dll/.dlp file
 * into _GorillaStaging/loaders and deploys dinput8.dll + Plugins\ into the WWE 2K26 folder.
 */
export function importLoaderDll(
  sourcePath: string,
  discovery: SteamDiscoveryResult,
  config: UnlockerConfig,
  signatures: SignaturesManifest
): ActionResult<NativeUnlockerStatus> {
  if (!sourcePath || !fs.existsSync(sourcePath)) {
    return { ok: false, message: 'Selected loader file or folder was not found.' };
  }

  const loadersDir = path.join(discovery.stagingPath, 'loaders');
  fs.mkdirSync(loadersDir, { recursive: true });

  try {
    const stat = fs.statSync(sourcePath);
    if (stat.isDirectory()) {
      const root = findCakeHookRoot(sourcePath);
      const dinputSrc = path.join(root, 'dinput8.dll');
      const pluginsSrc = path.join(root, 'Plugins');
      if (fs.existsSync(dinputSrc)) {
        fs.copyFileSync(dinputSrc, path.join(loadersDir, 'dinput8.dll'));
      }
      if (fs.existsSync(pluginsSrc)) {
        copyDirRecursiveSync(pluginsSrc, path.join(loadersDir, 'Plugins'));
      }
    } else if (sourcePath.toLowerCase().endsWith('.zip')) {
      const tmpDir = path.join(discovery.stagingPath, '_loader_extract_tmp');
      fs.rmSync(tmpDir, { recursive: true, force: true });
      fs.mkdirSync(tmpDir, { recursive: true });
      try {
        const zip = new AdmZip(sourcePath);
        zip.extractAllTo(tmpDir, true);
        const root = findCakeHookRoot(tmpDir);
        const dinputSrc = path.join(root, 'dinput8.dll');
        const pluginsSrc = path.join(root, 'Plugins');
        if (fs.existsSync(dinputSrc)) {
          fs.copyFileSync(dinputSrc, path.join(loadersDir, 'dinput8.dll'));
        }
        if (fs.existsSync(pluginsSrc)) {
          copyDirRecursiveSync(pluginsSrc, path.join(loadersDir, 'Plugins'));
        }
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    } else {
      const fileName = path.basename(sourcePath);
      if (fileName.toLowerCase().endsWith('.dlp')) {
        const pluginsDest = path.join(loadersDir, 'Plugins');
        fs.mkdirSync(pluginsDest, { recursive: true });
        fs.copyFileSync(sourcePath, path.join(pluginsDest, fileName));
      } else {
        fs.copyFileSync(sourcePath, path.join(loadersDir, fileName));
      }
    }

    const status = syncNativeUnlockerDeployment(discovery, config, signatures);
    return {
      ok: true,
      message: status.deployedToGame
        ? 'CakeHook loader (dinput8.dll + Plugins) deployed to WWE 2K26 folder.'
        : 'Loader imported into Gorilla staging.',
      data: status,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Failed to import loader: ${(err as Error).message}`,
    };
  }
}

function getImportedLoaderFiles(stagingPath: string): string[] {
  const loadersDir = path.join(stagingPath, 'loaders');
  if (!fs.existsSync(loadersDir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(loadersDir, { withFileTypes: true })) {
    if (entry.isFile() && /\.(dll|ftrib|asi|dlp)$/i.test(entry.name)) {
      results.push(entry.name);
    } else if (entry.isDirectory() && entry.name.toLowerCase() === 'plugins') {
      results.push('Plugins/');
    }
  }
  return results;
}

/**
 * Syncs signatures.json into _GorillaStaging and preserves real CakeHook (dinput8.dll > 20 KB + Plugins\cakehook.dlp).
 * Removes any stale DataCtrlLink.ini or 4 KB dinput8.dll stub.
 */
export function syncNativeUnlockerDeployment(
  discovery: SteamDiscoveryResult,
  _config: UnlockerConfig,
  signatures: SignaturesManifest
): NativeUnlockerStatus {
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
  if (portableDir && fs.existsSync(portableDir)) {
    const portableSigPath = path.join(portableDir, 'signatures.json');
    if (!fs.existsSync(portableSigPath)) {
      fs.writeFileSync(portableSigPath, JSON.stringify(signatures, null, 2), 'utf-8');
    }
  }

  if (discovery.stagingPath) {
    if (!fs.existsSync(discovery.stagingPath)) {
      fs.mkdirSync(discovery.stagingPath, { recursive: true });
    }
    const stagingSigPath = path.join(discovery.stagingPath, 'signatures.json');
    if (!fs.existsSync(stagingSigPath)) {
      fs.writeFileSync(stagingSigPath, JSON.stringify(signatures, null, 2), 'utf-8');
    }
  }

  const gameDir =
    discovery.gameInstallPath && fs.existsSync(discovery.gameInstallPath)
      ? discovery.gameInstallPath
      : null;

  if (gameDir) {
    // Clean up any stale DataCtrlLink.ini
    const staleIni = path.join(gameDir, 'DataCtrlLink.ini');
    if (fs.existsSync(staleIni)) {
      try {
        fs.unlinkSync(staleIni);
      } catch {
        // Ignore
      }
    }

    // Clean up any stale 4 KB dinput8.dll stub (never touch real CakeHook > 20 KB)
    const gameDinput = path.join(gameDir, 'dinput8.dll');
    if (fs.existsSync(gameDinput)) {
      try {
        const size = fs.statSync(gameDinput).size;
        if (size <= MIN_REAL_CAKEHOOK_BYTES) {
          fs.unlinkSync(gameDinput);
        }
      } catch {
        // Ignore
      }
    }

    // Never overwrite existing real CakeHook; only deploy from staging if missing in gameDir
    if (!isCakeHookActiveInGameDir(gameDir)) {
      const loadersDir = path.join(discovery.stagingPath, 'loaders');
      if (fs.existsSync(loadersDir)) {
        const stagedDinput = path.join(loadersDir, 'dinput8.dll');
        const stagedPlugins = path.join(loadersDir, 'Plugins');
        try {
          if (fs.existsSync(stagedDinput) && !fs.existsSync(gameDinput)) {
            fs.copyFileSync(stagedDinput, gameDinput);
          }
          if (fs.existsSync(stagedPlugins)) {
            copyDirRecursiveSync(stagedPlugins, path.join(gameDir, 'Plugins'));
          }
        } catch {
          // Non-fatal if game is running
        }
      }
    }
  }

  return getNativeUnlockerStatus(discovery);
}

/**
 * Reads current native DLL deployment status and gorilla_unlocker.log.
 */
function findEntryCaseInsensitive(dirPath: string, targetLower: string, kind: 'file' | 'dir'): string | null {
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.toLowerCase() !== targetLower) continue;
      if (kind === 'file' && entry.isFile()) return path.join(dirPath, entry.name);
      if (kind === 'dir' && entry.isDirectory()) return path.join(dirPath, entry.name);
    }
  } catch {
    // Ignore
  }
  return null;
}

function hasFileRecursiveCaseInsensitive(dirPath: string, targetLower: string): string | null {
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        const nested = hasFileRecursiveCaseInsensitive(full, targetLower);
        if (nested) return nested;
      } else if (entry.isFile() && entry.name.toLowerCase() === targetLower) {
        return full;
      }
    }
  } catch {
    // Ignore
  }
  return null;
}

function parseDataCtrlLinkMountStatus(gameDir: string | null | undefined): {
  mounted: boolean;
  summary: string;
  detail: string | null;
} {
  if (!gameDir || !fs.existsSync(gameDir)) {
    return { mounted: false, summary: 'Game folder not configured', detail: null };
  }

  const dinputPath = findEntryCaseInsensitive(gameDir, 'dinput8.dll', 'file');
  if (!dinputPath) {
    return {
      mounted: false,
      summary: 'Loader DLL missing — see setup steps below',
      detail: null,
    };
  }

  const pluginsDir = findEntryCaseInsensitive(gameDir, 'plugins', 'dir');
  let hasPlugins = false;
  if (pluginsDir) {
    try {
      hasPlugins = fs.readdirSync(pluginsDir).length > 0;
    } catch {
      hasPlugins = false;
    }
  }
  if (!hasPlugins || !pluginsDir) {
    return {
      mounted: false,
      summary: 'Loader Incomplete — missing plugins\\',
      detail: null,
    };
  }

  const hasLegacyAuroraFtrib = Boolean(
    hasFileRecursiveCaseInsensitive(pluginsDir, 'auroraforge.cakmodloader.ftrib')
  );

  // Non-.ftrib loader (e.g. AuroraForge 3.9.14 / wwe26-loader 1.79 / ForgeHook):
  // Do NOT require DataCtrlLink.log.
  if (!hasLegacyAuroraFtrib) {
    const modsDir = findEntryCaseInsensitive(gameDir, 'mods', 'dir');
    const overrideCak = modsDir ? findEntryCaseInsensitive(modsDir, 'mods_override.cak', 'file') : null;

    const forgeHookLog =
      hasFileRecursiveCaseInsensitive(pluginsDir, 'forgehook-runtime_log.txt') ||
      findEntryCaseInsensitive(gameDir, 'forgehook-runtime_log.txt', 'file');
    if (forgeHookLog) {
      try {
        const tail = fs.readFileSync(forgeHookLog, 'utf-8').split(/\r?\n/).filter(Boolean).slice(-80);
        const confirmedLine = [...tail]
          .reverse()
          .find((l) => /confirmed \d+ mod archive\(s\) mounted|Initial mount: \d+ committed.*verified/i.test(l));
        if (confirmedLine) {
          return {
            mounted: true,
            summary: 'Loader active — Ready to mount mods_override.cak',
            detail: confirmedLine.trim(),
          };
        }
      } catch {
        // Ignore log read errors
      }
    }

    const cakeHookLog = findEntryCaseInsensitive(gameDir, 'cakehook-log.txt', 'file');
    if (cakeHookLog) {
      try {
        const tail = fs.readFileSync(cakeHookLog, 'utf-8').split(/\r?\n/).filter(Boolean).slice(-40);
        const lastLine = tail[tail.length - 1] ?? null;
        if (overrideCak) {
          return {
            mounted: true,
            summary: 'Loader active — Ready to mount mods_override.cak',
            detail: lastLine,
          };
        }
      } catch {
        // Ignore
      }
    }

    if (overrideCak) {
      return {
        mounted: true,
        summary: 'Loader active — Ready to mount mods_override.cak',
        detail: 'dinput8.dll + Plugins\\ + mods\\mods_override.cak detected',
      };
    }

    return {
      mounted: false,
      summary: 'Loader active — mods_override.cak not baked yet',
      detail: 'dinput8.dll + Plugins\\ detected; bake mods_override.cak to mount mods',
    };
  }

  // Legacy AuroraForge.CAKModLoader.ftrib requires DataCtrlLink.log
  const dclLogPath = path.join(gameDir, 'DataCtrlLink.log');
  if (!fs.existsSync(dclLogPath)) {
    return {
      mounted: false,
      summary: 'Awaiting first game launch (DataCtrlLink.log not created yet)',
      detail: null,
    };
  }
  try {
    const raw = fs.readFileSync(dclLogPath, 'utf-8');
    const lines = raw.split(/\r?\n/).filter(Boolean);
    const tail = lines.slice(-150);

    let lastSummaryLine: string | null = null;
    let lastLoadStatus: string | null = null;
    let lastWarning: string | null = null;
    const acceptedCaks = new Set<string>();

    for (const line of tail) {
      if (line.includes('CAK selection summary:')) lastSummaryLine = line;
      if (line.includes('Load status:')) lastLoadStatus = line;
      if (line.includes('WARN:') || line.includes('ERROR:')) lastWarning = line;
      const acc = line.match(/ACCEPTED CAK\s+([^\s(]+)/i);
      if (acc?.[1]) acceptedCaks.add(acc[1]);
      const prep = line.match(/Prepared CAK\s+([^\s:]+):/i);
      if (prep?.[1]) acceptedCaks.add(prep[1]);
    }

    const manifestOk = lastSummaryLine ? /manifest\.json=1/i.test(lastSummaryLine) : false;
    const queuedMatch = lastLoadStatus?.match(/CAKs\s+\d+\s+listed,\s*(\d+)\s+queued,\s*(\d+)\s+rejected/i);
    const queuedCount = queuedMatch ? Number(queuedMatch[1]) : 0;
    const rejectedCount = queuedMatch ? Number(queuedMatch[2]) : 0;

    if ((manifestOk && queuedCount >= 1 && rejectedCount === 0) || acceptedCaks.size > 0) {
      const names = acceptedCaks.size > 0 ? Array.from(acceptedCaks).join(', ') : 'mods_override.cak';
      return {
        mounted: true,
        summary: `CAK Mounted: ${names}`,
        detail: lastLoadStatus || lastSummaryLine,
      };
    }

    if (lastWarning) {
      return {
        mounted: false,
        summary: 'Mount Warning in DataCtrlLink.log',
        detail: lastWarning,
      };
    }

    return {
      mounted: false,
      summary: 'No CAKs queued in DataCtrlLink.log',
      detail: lastLoadStatus || lastSummaryLine,
    };
  } catch (err) {
    return {
      mounted: false,
      summary: 'Could not read DataCtrlLink.log',
      detail: (err as Error).message,
    };
  }
}

export function getNativeUnlockerStatus(discovery: SteamDiscoveryResult): NativeUnlockerStatus {
  const sourceDllPath = findCompiledProxyDll();
  const gameDllPath =
    discovery.gameInstallPath && fs.existsSync(discovery.gameInstallPath)
      ? path.join(discovery.gameInstallPath, 'dinput8.dll')
      : null;

  const auroraActive = isAuroraForgeActiveInGameDir(discovery.gameInstallPath);
  const cakeHookActive = isCakeHookActiveInGameDir(discovery.gameInstallPath);
  const deployedToGame = cakeHookActive || Boolean(gameDllPath && fs.existsSync(gameDllPath));

  const logCandidates = [
    discovery.gameInstallPath ? path.join(discovery.gameInstallPath, 'DataCtrlLink.log') : '',
    discovery.gameInstallPath ? path.join(discovery.gameInstallPath, 'gorilla_hook.log') : '',
    discovery.gameInstallPath ? path.join(discovery.gameInstallPath, 'gorilla_unlocker.log') : '',
    path.join(discovery.stagingPath, 'gorilla_unlocker.log'),
  ];

  let logPath: string | null = null;
  let logContent: string | null = null;
  for (const candidate of logCandidates) {
    if (candidate && fs.existsSync(candidate)) {
      logPath = candidate;
      try {
        logContent = fs.readFileSync(candidate, 'utf-8');
      } catch {
        logContent = null;
      }
      break;
    }
  }

  return {
    binaryBuilt: cakeHookActive || Boolean(sourceDllPath),
    deployedToGame,
    gameDllPath,
    sourceDllPath,
    logPath,
    logContent,
    importedLoaders: auroraActive
      ? ['Aurora Forge (dinput8.dll + plugins/AuroraForge.CAKModLoader.ftrib)']
      : cakeHookActive
      ? ['CakeHook (dinput8.dll + Plugins/cakehook.dlp)']
      : getImportedLoaderFiles(discovery.stagingPath),
    mountStatus: parseDataCtrlLinkMountStatus(discovery.gameInstallPath),
  };
}
