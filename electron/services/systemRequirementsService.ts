import { execFile } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import { SteamDiscoveryResult } from '../types';
import { getUserDataDir, resolveBundledBinary } from './appPaths';
import {
  detectRadVideoTools,
  RadToolsDetectionResult,
  resolveFfmpegPath,
  resolveFfprobePath,
} from './mediaStudio';

const execFileAsync = promisify(execFile);

export type LoaderDetectStatus = 'installed' | 'mismatch' | 'partial' | 'missing';
export type VcRedistDetectStatus = 'installed' | 'incomplete' | 'missing';

export interface SystemPrerequisitesStatus {
  loader: {
    status: LoaderDetectStatus;
    loaderName: string | null;
    dinputExists: boolean;
    dinputBytes: number;
    dinputPath: string | null;
    pluginsDirExists: boolean;
    pluginFiles: string[];
    missingPiece: 'dinput8.dll' | 'plugins/' | null;
    mismatchReason: string | null;
    auroraForgeInstalled: boolean;
  };
  vcRedist: {
    status: VcRedistDetectStatus;
    installed: boolean;
    version: string | null;
    bld: string | null;
    dlls: {
      vcruntime140: boolean;
      vcruntime140_1: boolean;
      msvcp140: boolean;
    };
    missingDlls: string[];
  };
  radTools: RadToolsDetectionResult;
  gameFolder: {
    valid: boolean;
    path: string | null;
    hasExe: boolean;
    hasOodle: boolean;
  };
  saveFolder: {
    valid: boolean;
    path: string | null;
    steamId: string | null;
    accountsCount: number;
  };
  conflictingLoaders: string[];
  oodleDll: {
    exists: boolean;
    path: string | null;
  };
  dinput8Dll: {
    exists: boolean;
    bytes: number;
    path: string | null;
  };
  modsOverrideCak: {
    exists: boolean;
    bytes: number;
    path: string | null;
  };
  tools: {
    ffmpeg: boolean;
    ffprobe: boolean;
    texconv: boolean;
    rad: boolean;
  };
  checkedAt: string;
}

async function checkVcRedistX64(): Promise<SystemPrerequisitesStatus['vcRedist']> {
  const sys32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  const vcruntime140 = fs.existsSync(path.join(sys32, 'vcruntime140.dll'));
  const vcruntime140_1 = fs.existsSync(path.join(sys32, 'vcruntime140_1.dll'));
  const msvcp140 = fs.existsSync(path.join(sys32, 'msvcp140.dll'));
  const missingDlls: string[] = [];
  if (!vcruntime140) missingDlls.push('vcruntime140.dll');
  if (!vcruntime140_1) missingDlls.push('vcruntime140_1.dll');
  if (!msvcp140) missingDlls.push('msvcp140.dll');

  let regInstalled = false;
  let version: string | null = null;
  let bld: string | null = null;

  for (const regKey of [
    'HKLM\\SOFTWARE\\Microsoft\\VisualStudio\\14.0\\VC\\Runtimes\\X64',
    'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\VisualStudio\\14.0\\VC\\Runtimes\\X64',
  ]) {
    try {
      const { stdout } = await execFileAsync('reg', ['query', regKey], {
        windowsHide: true,
        timeout: 4000,
      });
      const instMatch = stdout.match(/Installed\s+REG_DWORD\s+0x([0-9a-f]+)/i);
      if (instMatch && parseInt(instMatch[1], 16) === 1) {
        regInstalled = true;
      }
      const verMatch = stdout.match(/Version\s+REG_SZ\s+([^\r\n]+)/i);
      if (verMatch && verMatch[1]) version = verMatch[1].trim();
      const bldMatch = stdout.match(/Bld\s+REG_DWORD\s+0x([0-9a-f]+)/i);
      if (bldMatch && bldMatch[1]) bld = String(parseInt(bldMatch[1], 16));
      if (regInstalled) break;
    } catch {
      // Try next key
    }
  }

  let status: VcRedistDetectStatus = 'missing';
  if (regInstalled && missingDlls.length === 0) {
    status = 'installed';
  } else if (regInstalled || vcruntime140 || vcruntime140_1 || msvcp140) {
    status = 'incomplete';
  }

  return {
    status,
    installed: status === 'installed',
    version,
    bld,
    dlls: { vcruntime140, vcruntime140_1, msvcp140 },
    missingDlls,
  };
}

async function isAuroraForgeInUninstallRegistry(): Promise<boolean> {
  for (const rootKey of [
    'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  ]) {
    try {
      const { stdout } = await execFileAsync(
        'reg',
        ['query', rootKey, '/s', '/f', 'AuroraForge', '/d'],
        { windowsHide: true, timeout: 3000 }
      );
      if (/AuroraForge/i.test(stdout)) return true;
    } catch {
      // No match
    }
  }
  return false;
}

function findDirCaseInsensitive(parentDir: string, targetLower: string): string | null {
  if (!parentDir || !fs.existsSync(parentDir)) return null;
  try {
    for (const entry of fs.readdirSync(parentDir, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.toLowerCase() === targetLower) {
        return path.join(parentDir, entry.name);
      }
    }
  } catch {
    // Ignore
  }
  return null;
}

function findFileCaseInsensitive(parentDir: string, targetLower: string): string | null {
  if (!parentDir || !fs.existsSync(parentDir)) return null;
  try {
    for (const entry of fs.readdirSync(parentDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.toLowerCase() === targetLower) {
        return path.join(parentDir, entry.name);
      }
    }
  } catch {
    // Ignore
  }
  return null;
}

function listPluginFiles(pluginsDir: string | null): string[] {
  if (!pluginsDir || !fs.existsSync(pluginsDir)) return [];
  const hits: string[] = [];
  const walk = (dir: string, prefix: string) => {
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          walk(path.join(dir, entry.name), rel);
        } else if (entry.isFile()) {
          hits.push(rel);
        }
      }
    } catch {
      // Ignore
    }
  };
  walk(pluginsDir, 'plugins');
  return hits;
}

async function detectLoaderState(
  gameDir: string | null,
  buildId: string | null
): Promise<SystemPrerequisitesStatus['loader']> {
  const auroraForgeInstalled = await isAuroraForgeInUninstallRegistry();
  if (!gameDir || !fs.existsSync(gameDir)) {
    return {
      status: 'missing',
      loaderName: null,
      dinputExists: false,
      dinputBytes: 0,
      dinputPath: null,
      pluginsDirExists: false,
      pluginFiles: [],
      missingPiece: null,
      mismatchReason: null,
      auroraForgeInstalled,
    };
  }

  const dinputPath = findFileCaseInsensitive(gameDir, 'dinput8.dll');
  const dinputExists = Boolean(dinputPath && fs.existsSync(dinputPath));
  const dinputBytes = dinputExists && dinputPath ? fs.statSync(dinputPath).size : 0;

  const pluginsDir = findDirCaseInsensitive(gameDir, 'plugins');
  const pluginsDirExists = Boolean(pluginsDir);
  const pluginFiles = listPluginFiles(pluginsDir);
  const hasPlugins = pluginFiles.length > 0;

  // Identify loader name
  let loaderName: string | null = null;
  const hasLegacyAuroraFtrib = pluginFiles.some((f) =>
    /auroraforge\.cakmodloader\.ftrib$/i.test(f)
  );
  if (dinputExists) {
    const hasForgeHook = pluginFiles.some((f) => /forgehook\.dlp$/i.test(f));
    const hasAuroraPlugin = pluginFiles.some((f) => /auroraforge/i.test(f));
    const hasCakeLog = fs.existsSync(path.join(gameDir, 'cakehook-log.txt'));
    const hasDclLog = fs.existsSync(path.join(gameDir, 'DataCtrlLink.log'));
    if (hasForgeHook) loaderName = 'ForgeHook / wwe26-loader (dinput8.dll)';
    else if (hasAuroraPlugin || (hasLegacyAuroraFtrib && hasDclLog)) {
      loaderName = 'AuroraForge / DataCtrlLink (dinput8.dll)';
    } else if (hasCakeLog) loaderName = 'CakeHook (dinput8.dll)';
    else loaderName = 'Custom Loader (dinput8.dll)';
  }

  // Check DataCtrlLink.log tail for build mismatch errors only when legacy .ftrib is present
  let mismatchReason: string | null = null;
  const dclLogPath = path.join(gameDir, 'DataCtrlLink.log');
  if (hasLegacyAuroraFtrib && fs.existsSync(dclLogPath)) {
    try {
      const tail = fs.readFileSync(dclLogPath, 'utf-8').split(/\r?\n/).slice(-80);
      const errLine = [...tail]
        .reverse()
        .find((l) => /CAK mount signature does not match|FAILED addon/i.test(l));
      if (errLine) {
        mismatchReason = errLine.trim();
      }
    } catch {
      // Ignore
    }
  }

  let status: LoaderDetectStatus = 'missing';
  let missingPiece: 'dinput8.dll' | 'plugins/' | null = null;

  if (dinputExists && hasPlugins) {
    status = mismatchReason ? 'mismatch' : 'installed';
  } else if (dinputExists && !hasPlugins) {
    status = 'partial';
    missingPiece = 'plugins/';
  } else if (!dinputExists && hasPlugins) {
    status = 'partial';
    missingPiece = 'dinput8.dll';
  } else {
    status = 'missing';
  }

  if (status === 'mismatch' && buildId && !mismatchReason?.includes(buildId)) {
    mismatchReason = `${mismatchReason} (Active Steam Build: ${buildId})`;
  }

  return {
    status,
    loaderName,
    dinputExists,
    dinputBytes,
    dinputPath,
    pluginsDirExists,
    pluginFiles,
    missingPiece,
    mismatchReason,
    auroraForgeInstalled,
  };
}

function findConflictingLoaders(gameDir: string | null): string[] {
  if (!gameDir || !fs.existsSync(gameDir)) return [];
  const pluginsDir = findDirCaseInsensitive(gameDir, 'plugins');
  return listPluginFiles(pluginsDir).filter((rel) => {
    const lower = path.basename(rel).toLowerCase();
    return (
      lower.endsWith('.ftrib') ||
      lower.endsWith('.dlp') ||
      lower.endsWith('.asi') ||
      lower.startsWith('auroraforge')
    );
  });
}

export async function checkSystemPrerequisites(
  discovery: SteamDiscoveryResult
): Promise<SystemPrerequisitesStatus> {
  const gameDir =
    discovery.gameInstallPath && fs.existsSync(discovery.gameInstallPath)
      ? discovery.gameInstallPath
      : null;

  const [vcRedist, loader] = await Promise.all([
    checkVcRedistX64(),
    detectLoaderState(gameDir, discovery.buildId),
  ]);

  const exePath = gameDir ? path.join(gameDir, 'WWE2K26_x64.exe') : null;
  const oodlePath = gameDir ? path.join(gameDir, 'oo2core_9_win64.dll') : null;
  const cakPath = gameDir ? path.join(gameDir, 'mods', 'mods_override.cak') : null;

  const hasExe = Boolean(exePath && fs.existsSync(exePath));
  const hasOodle = Boolean(oodlePath && fs.existsSync(oodlePath));
  const cakExists = Boolean(cakPath && fs.existsSync(cakPath));

  const ffmpeg = resolveFfmpegPath();
  const ffprobe = resolveFfprobePath(ffmpeg);
  const texconv = resolveBundledBinary('texconv.exe');
  const radTools = detectRadVideoTools();

  return {
    loader,
    vcRedist,
    radTools,
    gameFolder: {
      valid: hasExe && hasOodle,
      path: gameDir,
      hasExe,
      hasOodle,
    },
    saveFolder: {
      valid: Boolean(discovery.userdataSavePath && fs.existsSync(discovery.userdataSavePath)),
      path: discovery.userdataSavePath,
      steamId: discovery.activeAccountId,
      accountsCount: discovery.steamAccounts?.length ?? 0,
    },
    conflictingLoaders: findConflictingLoaders(gameDir),
    oodleDll: {
      exists: hasOodle,
      path: hasOodle ? oodlePath : null,
    },
    dinput8Dll: {
      exists: loader.dinputExists,
      bytes: loader.dinputBytes,
      path: loader.dinputPath,
    },
    modsOverrideCak: {
      exists: cakExists,
      bytes: cakExists && cakPath ? fs.statSync(cakPath).size : 0,
      path: cakExists ? cakPath : null,
    },
    tools: {
      ffmpeg: Boolean(ffmpeg),
      ffprobe: Boolean(ffprobe),
      texconv: Boolean(texconv),
      rad: radTools.status === 'installed',
    },
    checkedAt: new Date().toISOString(),
  };
}

export function quarantineConflictingLoaders(discovery: SteamDiscoveryResult): {
  ok: boolean;
  movedCount: number;
  quarantineDir: string | null;
  message: string;
} {
  const gameDir = discovery.gameInstallPath;
  if (!gameDir || !fs.existsSync(gameDir)) {
    return { ok: false, movedCount: 0, quarantineDir: null, message: 'WWE 2K26 folder is not configured.' };
  }
  const hits = findConflictingLoaders(gameDir);
  if (hits.length === 0) {
    return { ok: true, movedCount: 0, quarantineDir: null, message: 'No conflicting .ftrib/.dlp/.asi loaders found.' };
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const quarantineDir = path.join(getUserDataDir(), 'quarantined-loaders', stamp);
  let movedCount = 0;
  for (const rel of hits) {
    const src = path.join(gameDir, ...rel.split('/'));
    const dst = path.join(quarantineDir, ...rel.split('/'));
    if (!fs.existsSync(src)) continue;
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    fs.rmSync(src, { force: true });
    movedCount++;
  }
  return {
    ok: true,
    movedCount,
    quarantineDir,
    message: `Moved ${movedCount} conflicting loader file(s) to ${quarantineDir}.`,
  };
}

export function rollbackRemoveLoader(discovery: SteamDiscoveryResult): {
  ok: boolean;
  movedCount: number;
  backupDir: string | null;
  message: string;
} {
  const gameDir = discovery.gameInstallPath;
  if (!gameDir || !fs.existsSync(gameDir)) {
    return { ok: false, movedCount: 0, backupDir: null, message: 'WWE 2K26 folder is not configured.' };
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.join(getUserDataDir(), 'quarantined-loaders', `rollback-${stamp}`);
  let movedCount = 0;

  const dinputPath = findFileCaseInsensitive(gameDir, 'dinput8.dll');
  if (dinputPath && fs.existsSync(dinputPath)) {
    fs.mkdirSync(backupDir, { recursive: true });
    fs.copyFileSync(dinputPath, path.join(backupDir, 'dinput8.dll'));
    fs.rmSync(dinputPath, { force: true });
    movedCount++;
  }

  const pluginsDir = findDirCaseInsensitive(gameDir, 'plugins');
  for (const rel of listPluginFiles(pluginsDir)) {
    const src = path.join(gameDir, ...rel.split('/'));
    const dst = path.join(backupDir, ...rel.split('/'));
    if (!fs.existsSync(src)) continue;
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    fs.rmSync(src, { force: true });
    movedCount++;
  }

  if (movedCount === 0) {
    return { ok: true, movedCount: 0, backupDir: null, message: 'No loader files found to remove.' };
  }
  return {
    ok: true,
    movedCount,
    backupDir,
    message: `Rolled back ${movedCount} loader file(s) to ${backupDir}.`,
  };
}
