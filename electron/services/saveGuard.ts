import AdmZip from 'adm-zip';
import { execFile, execFileSync } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import {
  ActionResult,
  BackupEntry,
  BackupReason,
  BackupVerifyResult,
  SaveGuardMeta,
} from '../types';

const execFileAsync = promisify(execFile);

const MAX_ROLLING_BACKUPS = 15;
const BACKUP_PREFIX = 'universe_save_';
const PINNED_SUBDIR = 'pinned';
const MANIFEST_FILENAME = 'backup-manifest.json';

export interface BackupManifestFileEntry {
  relativePath: string;
  sizeBytes: number;
  sha256: string;
}

export interface BackupManifest {
  version: number;
  timestamp: string;
  reason: BackupReason;
  label: string | null;
  pinned: boolean;
  steamId: string | null;
  buildId: string | null;
  sourcePath: string;
  fileCount: number;
  totalBytes: number;
  files: BackupManifestFileEntry[];
}

export interface CreateBackupOptions {
  label?: string | null;
  pinned?: boolean;
  steamId?: string | null;
  buildId?: string | null;
  mirrorDir?: string | null;
}

export interface RestoreBackupOptions {
  closeSteamFirst?: boolean;
  steamId?: string | null;
  buildId?: string | null;
}

function formatTimestampForFile(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

function sanitizeLabelForFile(label: string): string {
  return label
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

function parseReasonCode(fileName: string): BackupReason {
  if (fileName.includes('_post-exit')) return 'post-exit';
  if (fileName.includes('_pre-launch')) return 'pre-launch';
  if (fileName.includes('_pre-unlocker')) return 'pre-unlocker';
  if (fileName.includes('_pre-restore')) return 'pre-restore';
  if (fileName.includes('_pinned')) return 'pinned';
  return 'manual';
}

function formatReasonLabel(reason: BackupReason): string {
  switch (reason) {
    case 'pre-launch':
      return 'Before Game Launch';
    case 'post-exit':
      return 'After Game Exit';
    case 'pre-unlocker':
      return 'Before Unlocker Change';
    case 'pre-restore':
      return 'Safety Snapshot Before Restore';
    case 'pinned':
      return 'Pinned Snapshot';
    default:
      return 'Manual Backup';
  }
}

export function isProcessRunning(exeName: string): boolean {
  try {
    const out = execFileSync('tasklist', ['/FI', `IMAGENAME eq ${exeName}`, '/NH'], {
      windowsHide: true,
      encoding: 'utf8',
    });
    return out.toLowerCase().includes(exeName.toLowerCase());
  } catch {
    return false;
  }
}

export async function closeSteamProcess(): Promise<boolean> {
  if (!isProcessRunning('steam.exe')) return true;
  try {
    await execFileAsync('taskkill', ['/IM', 'steam.exe'], { windowsHide: true });
  } catch {
    // Try force if graceful failed
  }

  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 400));
    if (!isProcessRunning('steam.exe')) return true;
  }

  try {
    await execFileAsync('taskkill', ['/F', '/IM', 'steam.exe'], { windowsHide: true });
  } catch {
    // Ignore
  }

  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 350));
    if (!isProcessRunning('steam.exe')) return true;
  }
  return !isProcessRunning('steam.exe');
}

function getDirSizeBytes(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += getDirSizeBytes(full);
      } else if (entry.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {
          // Ignore unreadable
        }
      }
    }
  } catch {
    // Ignore
  }
  return total;
}

/**
 * Inspects %LOCALAPPDATA%\WWE 2K26\ResourceSync without ever including it in routine save zips.
 * (%APPDATA%\WWE 2K26\ is skipped gracefully if absent.)
 */
export function getLocalAppDataCacheInfo(): {
  resourceSyncPath: string | null;
  resourceSyncBytes: number;
  resourceSyncExists: boolean;
} {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) {
    return { resourceSyncPath: null, resourceSyncBytes: 0, resourceSyncExists: false };
  }
  const rsPath = path.join(localAppData, 'WWE 2K26', 'ResourceSync');
  if (!fs.existsSync(rsPath)) {
    return { resourceSyncPath: rsPath, resourceSyncBytes: 0, resourceSyncExists: false };
  }
  return {
    resourceSyncPath: rsPath,
    resourceSyncBytes: getDirSizeBytes(rsPath),
    resourceSyncExists: true,
  };
}

function copyDirRecursive(srcDir: string, destDir: string): number {
  let copiedBytes = 0;
  fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const src = path.join(srcDir, entry.name);
    const dst = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copiedBytes += copyDirRecursive(src, dst);
    } else if (entry.isFile()) {
      fs.copyFileSync(src, dst);
      copiedBytes += fs.statSync(dst).size;
    }
  }
  return copiedBytes;
}

export function copyResourceSyncCacheToBackups(
  backupsPath: string
): ActionResult<{ destPath: string; copiedBytes: number }> {
  const info = getLocalAppDataCacheInfo();
  if (!info.resourceSyncExists || !info.resourceSyncPath) {
    return {
      ok: false,
      message: 'No %LOCALAPPDATA%\\WWE 2K26\\ResourceSync folder found on this PC.',
    };
  }
  try {
    const destPath = path.join(backupsPath, 'ResourceSync-Cache-Copy');
    const copiedBytes = copyDirRecursive(info.resourceSyncPath, destPath);
    return {
      ok: true,
      message: `Copied ResourceSync cache (${(copiedBytes / (1024 * 1024)).toFixed(1)} MB) to ${destPath}.`,
      data: { destPath, copiedBytes },
    };
  } catch (err) {
    return {
      ok: false,
      message: `Failed to copy ResourceSync cache: ${(err as Error).message}`,
    };
  }
}

function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function collectSaveFiles(rootDir: string): Array<{ fullPath: string; relativePath: string }> {
  const results: Array<{ fullPath: string; relativePath: string }> = [];
  const walk = (dir: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        const rel = path.relative(rootDir, fullPath).replace(/\\/g, '/');
        results.push({ fullPath, relativePath: rel });
      }
    }
  };
  walk(rootDir);
  results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return results;
}

function readBackupEntryFromZip(fullPath: string, fileName: string, isPinnedFolder: boolean): BackupEntry | null {
  try {
    const stat = fs.statSync(fullPath);
    let fileCount = 0;
    let manifest: BackupManifest | null = null;

    try {
      const zip = new AdmZip(fullPath);
      const zipEntries = zip.getEntries();
      const manifestEntry = zipEntries.find((e) => e.entryName === MANIFEST_FILENAME);
      if (manifestEntry) {
        try {
          manifest = JSON.parse(manifestEntry.getData().toString('utf8')) as BackupManifest;
        } catch {
          manifest = null;
        }
      }
      fileCount =
        manifest?.fileCount ??
        zipEntries.filter((e) => !e.isDirectory && e.entryName !== MANIFEST_FILENAME).length;
    } catch {
      fileCount = 0;
    }

    const reasonCode = manifest?.reason ?? parseReasonCode(fileName);
    const pinned = isPinnedFolder || Boolean(manifest?.pinned) || reasonCode === 'pinned';

    return {
      id: isPinnedFolder ? `${PINNED_SUBDIR}/${fileName}` : fileName,
      fileName,
      filePath: fullPath,
      createdAt: manifest?.timestamp ?? stat.mtime.toISOString(),
      sizeBytes: stat.size,
      fileCount,
      reason: formatReasonLabel(reasonCode),
      reasonCode,
      label: manifest?.label ?? null,
      pinned,
      steamId: manifest?.steamId ?? null,
      buildId: manifest?.buildId ?? null,
      hasManifest: Boolean(manifest),
      totalUncompressedBytes: manifest?.totalBytes,
    };
  } catch {
    return null;
  }
}

/**
 * Lists all Full Save Guard backups (rolling + pinned) sorted newest-first.
 */
export function listBackups(backupsPath: string): BackupEntry[] {
  if (!fs.existsSync(backupsPath)) return [];

  const entries: BackupEntry[] = [];
  const scanDir = (dir: string, isPinnedFolder: boolean) => {
    if (!fs.existsSync(dir)) return;
    const files = fs.readdirSync(dir, { withFileTypes: true });
    for (const file of files) {
      if (!file.isFile() || !file.name.endsWith('.zip') || !file.name.startsWith(BACKUP_PREFIX)) {
        continue;
      }
      const parsed = readBackupEntryFromZip(path.join(dir, file.name), file.name, isPinnedFolder);
      if (parsed) entries.push(parsed);
    }
  };

  scanDir(backupsPath, false);
  scanDir(path.join(backupsPath, PINNED_SUBDIR), true);

  return entries.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

/**
 * Prunes older rolling backups beyond MAX_ROLLING_BACKUPS (15).
 * Pinned snapshots and pre-restore safety snapshots are never pruned.
 */
function pruneOldBackups(backupsPath: string): void {
  const all = listBackups(backupsPath);
  const rolling = all.filter((b) => !b.pinned && b.reasonCode !== 'pre-restore');
  if (rolling.length <= MAX_ROLLING_BACKUPS) return;

  const toDelete = rolling.slice(MAX_ROLLING_BACKUPS);
  for (const entry of toDelete) {
    try {
      fs.unlinkSync(entry.filePath);
    } catch {
      // Ignore deletion errors
    }
  }
}

function mirrorZipIfConfigured(zipPath: string, fileName: string, mirrorDir?: string | null): boolean {
  if (!mirrorDir || !fs.existsSync(mirrorDir)) return false;
  try {
    const dest = path.join(mirrorDir, fileName);
    fs.copyFileSync(zipPath, dest);
    return true;
  } catch {
    return false;
  }
}

export function getSaveGuardMeta(
  backupsPath: string,
  mirrorDir: string | null
): SaveGuardMeta {
  const all = listBackups(backupsPath);
  const rollingCount = all.filter((b) => !b.pinned && b.reasonCode !== 'pre-restore').length;
  const pinnedCount = all.filter((b) => b.pinned).length;
  const cacheInfo = getLocalAppDataCacheInfo();

  return {
    mirrorDir: mirrorDir && fs.existsSync(mirrorDir) ? mirrorDir : null,
    resourceSyncPath: cacheInfo.resourceSyncPath,
    resourceSyncBytes: cacheInfo.resourceSyncBytes,
    resourceSyncExists: cacheInfo.resourceSyncExists,
    rollingCount,
    rollingLimit: MAX_ROLLING_BACKUPS,
    pinnedCount,
    gameRunning: isProcessRunning('WWE2K26_x64.exe'),
    steamRunning: isProcessRunning('steam.exe'),
  };
}

/**
 * Atomically zips the entire userdata\<SteamID>\3717070 save folder (remote\, remotecache.vdf, root numeric files)
 * with an embedded backup-manifest.json containing SHA-256 hashes.
 * Explicitly excludes %LOCALAPPDATA%\WWE 2K26\ caches and skips absent %APPDATA%\WWE 2K26\.
 */
export function createSaveBackup(
  userdataSavePath: string | null,
  backupsPath: string,
  reason: BackupReason = 'manual',
  options?: CreateBackupOptions
): ActionResult<BackupEntry> {
  if (!userdataSavePath || !fs.existsSync(userdataSavePath)) {
    return {
      ok: false,
      message: 'WWE 2K26 save folder was not found yet. Launch the game once or check Updates.',
    };
  }

  // Refuse mid-write backup while game is running
  if (isProcessRunning('WWE2K26_x64.exe')) {
    return {
      ok: false,
      message:
        'WWE 2K26 is currently running. Close the game first so save files are not captured mid-write.',
    };
  }

  const isPinned = Boolean(options?.pinned) || reason === 'pinned';
  const targetDir = isPinned ? path.join(backupsPath, PINNED_SUBDIR) : backupsPath;
  const now = new Date();
  const labelSlug = options?.label ? `_${sanitizeLabelForFile(options.label)}` : '';
  const effectiveReason: BackupReason = isPinned && reason === 'manual' ? 'pinned' : reason;
  const fileName = `${BACKUP_PREFIX}${formatTimestampForFile(now)}_${effectiveReason}${labelSlug}.zip`;
  const zipPath = path.join(targetDir, fileName);
  const tmpZipPath = `${zipPath}.tmp`;

  try {
    fs.mkdirSync(targetDir, { recursive: true });

    const files = collectSaveFiles(userdataSavePath);
    const manifestFiles: BackupManifestFileEntry[] = [];
    let totalBytes = 0;

    const zip = new AdmZip();
    for (const f of files) {
      const buf = fs.readFileSync(f.fullPath);
      totalBytes += buf.length;
      manifestFiles.push({
        relativePath: f.relativePath,
        sizeBytes: buf.length,
        sha256: sha256Buffer(buf),
      });
      zip.addFile(f.relativePath, buf);
    }

    const steamIdFromPath =
      options?.steamId ??
      userdataSavePath.replace(/\\/g, '/').match(/userdata\/(\d+)\/3717070/i)?.[1] ??
      null;

    const manifest: BackupManifest = {
      version: 1,
      timestamp: now.toISOString(),
      reason: effectiveReason,
      label: options?.label?.trim() || null,
      pinned: isPinned,
      steamId: steamIdFromPath,
      buildId: options?.buildId ?? null,
      sourcePath: path.normalize(userdataSavePath),
      fileCount: manifestFiles.length,
      totalBytes,
      files: manifestFiles,
    };

    zip.addFile(MANIFEST_FILENAME, Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
    zip.writeZip(tmpZipPath);

    // Test-read the zip index before committing or pruning older backups
    const verifyZip = new AdmZip(tmpZipPath);
    const verifyEntries = verifyZip.getEntries();
    const hasManifestEntry = verifyEntries.some((e) => e.entryName === MANIFEST_FILENAME);
    const verifiedFileEntries = verifyEntries.filter(
      (e) => !e.isDirectory && e.entryName !== MANIFEST_FILENAME
    );
    if (!hasManifestEntry || verifiedFileEntries.length !== manifestFiles.length) {
      throw new Error(
        `Zip index verification failed (expected ${manifestFiles.length} files, found ${verifiedFileEntries.length}).`
      );
    }

    fs.renameSync(tmpZipPath, zipPath);

    if (!isPinned && effectiveReason !== 'pre-restore') {
      pruneOldBackups(backupsPath);
    }

    let mirrored = false;
    if (effectiveReason === 'manual' || isPinned) {
      mirrored = mirrorZipIfConfigured(zipPath, fileName, options?.mirrorDir);
    }

    const stat = fs.statSync(zipPath);
    const entry: BackupEntry = {
      id: isPinned ? `${PINNED_SUBDIR}/${fileName}` : fileName,
      fileName,
      filePath: zipPath,
      createdAt: manifest.timestamp,
      sizeBytes: stat.size,
      fileCount: manifestFiles.length,
      reason: formatReasonLabel(effectiveReason),
      reasonCode: effectiveReason,
      label: manifest.label,
      pinned: isPinned,
      steamId: manifest.steamId,
      buildId: manifest.buildId,
      hasManifest: true,
      totalUncompressedBytes: totalBytes,
    };

    return {
      ok: true,
      message: `Full save backed up (${manifestFiles.length} files)${isPinned ? ' [Pinned]' : ''}${mirrored ? ' + mirrored' : ''}.`,
      data: entry,
    };
  } catch (err) {
    try {
      if (fs.existsSync(tmpZipPath)) fs.unlinkSync(tmpZipPath);
    } catch {
      // Ignore cleanup errors
    }
    return {
      ok: false,
      message: `Could not back up save: ${(err as Error).message}`,
    };
  }
}

export function togglePinBackup(
  backupsPath: string,
  backupId: string,
  mirrorDir?: string | null
): ActionResult<BackupEntry> {
  const backups = listBackups(backupsPath);
  const target = backups.find((b) => b.id === backupId);
  if (!target || !fs.existsSync(target.filePath)) {
    return { ok: false, message: 'Backup snapshot not found.' };
  }

  const nextPinned = !target.pinned;
  const destDir = nextPinned ? path.join(backupsPath, PINNED_SUBDIR) : backupsPath;
  const destPath = path.join(destDir, target.fileName);

  try {
    fs.mkdirSync(destDir, { recursive: true });
    if (path.normalize(target.filePath) !== path.normalize(destPath)) {
      fs.renameSync(target.filePath, destPath);
    }

    if (nextPinned) {
      mirrorZipIfConfigured(destPath, target.fileName, mirrorDir);
    }

    const updated = readBackupEntryFromZip(destPath, target.fileName, nextPinned) ?? {
      ...target,
      id: nextPinned ? `${PINNED_SUBDIR}/${target.fileName}` : target.fileName,
      filePath: destPath,
      pinned: nextPinned,
    };

    return {
      ok: true,
      message: nextPinned
        ? `Pinned "${target.label || target.fileName}" (protected from rolling 15-backup pruning).`
        : `Unpinned "${target.label || target.fileName}".`,
      data: updated,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Could not update pin state: ${(err as Error).message}`,
    };
  }
}

export function verifyBackupIntegrity(
  backupsPath: string,
  backupId: string
): BackupVerifyResult {
  const backups = listBackups(backupsPath);
  const target = backups.find((b) => b.id === backupId);
  if (!target || !fs.existsSync(target.filePath)) {
    return {
      ok: false,
      backupId,
      hasManifest: false,
      fileCount: 0,
      verifiedCount: 0,
      mismatches: ['Backup file not found on disk.'],
      message: 'Backup file not found on disk.',
    };
  }

  try {
    const zip = new AdmZip(target.filePath);
    const entries = zip.getEntries();
    const manifestEntry = entries.find((e) => e.entryName === MANIFEST_FILENAME);

    if (!manifestEntry) {
      const dataEntries = entries.filter((e) => !e.isDirectory);
      return {
        ok: dataEntries.length > 0,
        backupId,
        hasManifest: false,
        fileCount: dataEntries.length,
        verifiedCount: dataEntries.length,
        mismatches: [],
        message: `Legacy zip index OK (${dataEntries.length} files, created before SHA-256 manifest).`,
      };
    }

    const manifest = JSON.parse(manifestEntry.getData().toString('utf8')) as BackupManifest;
    const entryMap = new Map<string, AdmZip.IZipEntry>();
    for (const e of entries) {
      if (!e.isDirectory) {
        entryMap.set(e.entryName.replace(/\\/g, '/'), e);
      }
    }

    const mismatches: string[] = [];
    let verifiedCount = 0;

    for (const expected of manifest.files) {
      const entry = entryMap.get(expected.relativePath);
      if (!entry) {
        mismatches.push(`Missing: ${expected.relativePath}`);
        continue;
      }
      const actualHash = sha256Buffer(entry.getData());
      if (actualHash !== expected.sha256) {
        mismatches.push(`SHA-256 mismatch: ${expected.relativePath}`);
        continue;
      }
      verifiedCount++;
    }

    if (mismatches.length > 0) {
      return {
        ok: false,
        backupId,
        hasManifest: true,
        fileCount: manifest.files.length,
        verifiedCount,
        mismatches,
        message: `Integrity check failed: ${mismatches.length} issue(s) found.`,
      };
    }

    return {
      ok: true,
      backupId,
      hasManifest: true,
      fileCount: manifest.files.length,
      verifiedCount,
      mismatches: [],
      message: `Verified ${verifiedCount}/${manifest.files.length} files (100% SHA-256 match).`,
    };
  } catch (err) {
    return {
      ok: false,
      backupId,
      hasManifest: false,
      fileCount: 0,
      verifiedCount: 0,
      mismatches: [(err as Error).message],
      message: `Failed to verify zip: ${(err as Error).message}`,
    };
  }
}

function clearDirectoryContents(dirPath: string): void {
  if (!fs.existsSync(dirPath)) return;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    fs.rmSync(full, { recursive: true, force: true });
  }
}

/**
 * Steam-safe restore:
 * 1. Blocks if WWE2K26_x64.exe is running.
 * 2. Warns if steam.exe is running (or closes Steam cleanly if closeSteamFirst is true).
 * 3. Extracts to a temp folder first and verifies every file's SHA-256 against backup-manifest.json.
 * 4. Creates an unpruned pre-restore safety backup of the live 3717070\ folder.
 * 5. Replaces 3717070\ cleanly so stale leftover files cannot remain inside remote\.
 */
export async function restoreSaveBackup(
  userdataSavePath: string | null,
  backupsPath: string,
  backupId?: string,
  options?: RestoreBackupOptions
): Promise<ActionResult<BackupEntry> & { steamRunning?: boolean; gameRunning?: boolean }> {
  if (!userdataSavePath) {
    return {
      ok: false,
      message: 'No WWE 2K26 save folder is configured.',
    };
  }

  // 1. Block restore if game is running
  if (isProcessRunning('WWE2K26_x64.exe')) {
    return {
      ok: false,
      gameRunning: true,
      message: 'Cannot restore while WWE 2K26 is running. Close the game first.',
    };
  }

  // 2. Check Steam
  if (isProcessRunning('steam.exe')) {
    if (options?.closeSteamFirst) {
      const closed = await closeSteamProcess();
      if (!closed) {
        return {
          ok: false,
          steamRunning: true,
          message: 'Could not close Steam automatically. Please exit Steam manually and retry.',
        };
      }
    } else {
      return {
        ok: false,
        steamRunning: true,
        message:
          'Steam is currently running and may lock or overwrite remote\\ and remotecache.vdf. Close Steam before restoring.',
      };
    }
  }

  const backups = listBackups(backupsPath);
  if (backups.length === 0) {
    return {
      ok: false,
      message: 'No save backups found yet.',
    };
  }

  const target = backupId ? backups.find((b) => b.id === backupId) : backups[0];
  if (!target || !fs.existsSync(target.filePath)) {
    return {
      ok: false,
      message: 'Selected backup file could not be found.',
    };
  }

  const tempExtractDir = path.join(os.tmpdir(), `gorilla-restore-${Date.now()}`);

  try {
    // 3. Extract to temp folder first and verify SHA-256 against backup-manifest.json
    fs.mkdirSync(tempExtractDir, { recursive: true });
    const zip = new AdmZip(target.filePath);
    zip.extractAllTo(tempExtractDir, true);

    const manifestPath = path.join(tempExtractDir, MANIFEST_FILENAME);
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BackupManifest;
      for (const expected of manifest.files) {
        const extractedFile = path.join(tempExtractDir, expected.relativePath);
        if (!fs.existsSync(extractedFile)) {
          return {
            ok: false,
            message: `Restore aborted: missing ${expected.relativePath} in backup archive.`,
          };
        }
        const actualSha = sha256Buffer(fs.readFileSync(extractedFile));
        if (actualSha !== expected.sha256) {
          return {
            ok: false,
            message: `Restore aborted: SHA-256 mismatch on ${expected.relativePath}.`,
          };
        }
      }
      fs.unlinkSync(manifestPath);
    }

    // 4. Create an unpruned pre-restore safety backup of the live 3717070\ folder
    if (fs.existsSync(userdataSavePath)) {
      const preRestoreRes = createSaveBackup(userdataSavePath, backupsPath, 'pre-restore', {
        steamId: options?.steamId,
        buildId: options?.buildId,
      });
      if (!preRestoreRes.ok) {
        return {
          ok: false,
          message: `Restore aborted because pre-restore safety backup failed: ${preRestoreRes.message}`,
        };
      }
    } else {
      fs.mkdirSync(userdataSavePath, { recursive: true });
    }

    // 5. Replace 3717070\ cleanly so stale leftover files cannot remain inside remote\
    clearDirectoryContents(userdataSavePath);
    copyDirRecursive(tempExtractDir, userdataSavePath);

    return {
      ok: true,
      message: `Verified & restored full save (${target.fileCount} files) from ${new Date(target.createdAt).toLocaleString()}.`,
      data: target,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Restore failed: ${(err as Error).message}`,
    };
  } finally {
    try {
      if (fs.existsSync(tempExtractDir)) {
        fs.rmSync(tempExtractDir, { recursive: true, force: true });
      }
    } catch {
      // Ignore temp cleanup errors
    }
  }
}
