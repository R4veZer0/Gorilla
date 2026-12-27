import { execFile, execFileSync } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import { shell } from 'electron';
import { getBackupsDir, getCustomImagesDir, getLogsDir, resolveBundledBinary } from './appPaths';

const execFileAsync = promisify(execFile);

export function getBackupSavesRoot(): string {
  return getBackupsDir();
}
export function getBatchDdsOutDir(): string {
  const dir = path.join(getCustomImagesDir(), 'dds');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
export const BACKUP_SAVES_ROOT = 'Backup Saves';
export const BATCH_DDS_OUT_DIR = 'custom-images/dds';

export interface FolderBackupMeta {
  folderName: string;
  folderPath: string;
  timestamp: string;
  reason: string;
  steamId: string;
  fileCount: number;
  remotePath: string;
}

export interface BatchDdsItem {
  filePath: string;
  category: string;
  width: number;
  height: number;
  ddsFormat: 'BC7_UNORM' | 'BC3_UNORM';
}

export interface BatchDdsResultItem {
  sourcePath: string;
  outputPath: string | null;
  category: string;
  width: number;
  height: number;
  ddsBytes: number;
  ok: boolean;
  message: string;
}

function appendLog(line: string): void {
  try {
    const logDir = getLogsDir();
    fs.appendFileSync(
      path.join(logDir, 'emulator_traffic.log'),
      `[${new Date().toISOString()}] ${line}\n`,
      'utf-8'
    );
  } catch {
    // Non-fatal
  }
}

function formatFolderTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

function resolveTexconvPath(): string | null {
  return resolveBundledBinary('texconv.exe');
}

/**
 * Resolves the active Steam 3717070\remote save directory and SteamID.
 */
export function resolveRemoteSaveFolder(userdataSavePath?: string | null): {
  remotePath: string | null;
  steamId: string;
} {
  const tryCandidate = (p: string): { remotePath: string; steamId: string } | null => {
    if (!p || !fs.existsSync(p)) return null;
    const remoteDir = path.basename(p).toLowerCase() === 'remote' ? p : path.join(p, 'remote');
    if (!fs.existsSync(remoteDir)) return null;
    const m = remoteDir.replace(/\\/g, '/').match(/userdata\/([^/]+)\/3717070\/remote$/i);
    return { remotePath: remoteDir, steamId: m ? m[1] : 'unknown' };
  };

  if (userdataSavePath) {
    const hit = tryCandidate(userdataSavePath);
    if (hit) return hit;
  }

  const steamRoots = [
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Steam', 'userdata'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Steam', 'userdata'),
  ];
  for (const root of steamRoots) {
    if (!fs.existsSync(root)) continue;
    try {
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const candidate = path.join(root, entry.name, '3717070', 'remote');
        const hit = tryCandidate(candidate);
        if (hit) return hit;
      }
    } catch {
      // Skip unreadable directory
    }
  }

  return { remotePath: null, steamId: 'unknown' };
}

/**
 * Checks whether WWE2K26_x64.exe is currently running.
 */
export function isWwe2k26Running(): boolean {
  try {
    const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq WWE2K26_x64.exe', '/NH'], {
      encoding: 'utf-8',
      windowsHide: true,
    });
    return /WWE2K26_x64\.exe/i.test(out);
  } catch {
    return false;
  }
}

function copyDirRecursive(srcDir: string, destDir: string, excludeNames: Set<string> = new Set()): number {
  fs.mkdirSync(destDir, { recursive: true });
  let count = 0;
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (excludeNames.has(entry.name)) continue;
    const src = path.join(srcDir, entry.name);
    const dst = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      count += copyDirRecursive(src, dst, excludeNames);
    } else if (entry.isFile()) {
      fs.copyFileSync(src, dst);
      count++;
    }
  }
  return count;
}

/**
 * Copies all files from Steam\userdata\<SteamID>\3717070\remote into
 * D:\Gorilla\Backup Saves\YYYY-MM-DD_HH-mm-ss\ and writes backup-meta.json.
 */
export function createFolderSaveBackup(
  reason: string,
  userdataSavePath?: string | null
): { ok: boolean; message: string; backup?: FolderBackupMeta } {
  const backupRoot = getBackupSavesRoot();
  fs.mkdirSync(backupRoot, { recursive: true });
  const { remotePath, steamId } = resolveRemoteSaveFolder(userdataSavePath);
  if (!remotePath) {
    return {
      ok: false,
      message: 'WWE 2K26 Steam remote save folder (3717070\\remote) was not found.',
    };
  }

  const now = new Date();
  const baseName = formatFolderTimestamp(now);
  let folderName = baseName;
  let folderPath = path.join(backupRoot, folderName);
  let suffix = 1;
  while (fs.existsSync(folderPath)) {
    folderName = `${baseName}-${suffix}`;
    folderPath = path.join(backupRoot, folderName);
    suffix++;
  }

  try {
    const fileCount = copyDirRecursive(remotePath, folderPath);
    const meta: FolderBackupMeta = {
      folderName,
      folderPath,
      timestamp: now.toISOString(),
      reason: reason || 'Manual Backup',
      steamId,
      fileCount,
      remotePath,
    };
    fs.writeFileSync(path.join(folderPath, 'backup-meta.json'), JSON.stringify(meta, null, 2), 'utf-8');
    appendLog(`[SAVE_BACKUP_CREATED] folder="${folderPath}" reason="${meta.reason}" steamId=${steamId} files=${fileCount}`);
    return {
      ok: true,
      message: `Backed up ${fileCount} save file(s) to ${folderPath}.`,
      backup: meta,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Save backup failed: ${(err as Error).message}`,
    };
  }
}

/**
 * Lists all folder backups in D:\Gorilla\Backup Saves sorted newest-first.
 */
export function listFolderSaveBackups(): FolderBackupMeta[] {
  const backupRoot = getBackupSavesRoot();
  fs.mkdirSync(backupRoot, { recursive: true });
  const out: FolderBackupMeta[] = [];
  for (const entry of fs.readdirSync(backupRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const folderPath = path.join(backupRoot, entry.name);
    const metaPath = path.join(folderPath, 'backup-meta.json');
    try {
      if (fs.existsSync(metaPath)) {
        const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as FolderBackupMeta;
        out.push({
          ...parsed,
          folderName: entry.name,
          folderPath,
        });
      } else {
        const stat = fs.statSync(folderPath);
        const files = fs.readdirSync(folderPath).filter((f) => f !== 'backup-meta.json');
        out.push({
          folderName: entry.name,
          folderPath,
          timestamp: stat.mtime.toISOString(),
          reason: 'Snapshot',
          steamId: 'unknown',
          fileCount: files.length,
          remotePath: '',
        });
      }
    } catch {
      // Skip unreadable backup folder
    }
  }
  return out.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
}

/**
 * Restores a backup folder from D:\Gorilla\Backup Saves into 3717070\remote
 * after verifying WWE2K26_x64.exe is not running and taking a Pre-Restore snapshot.
 */
export function restoreFolderSaveBackup(
  folderName: string,
  userdataSavePath?: string | null
): { ok: boolean; message: string } {
  if (isWwe2k26Running()) {
    return {
      ok: false,
      message: 'WWE2K26_x64.exe is currently running. Close the game before restoring a save backup.',
    };
  }

  const backupFolder = path.join(getBackupSavesRoot(), path.basename(folderName));
  if (!fs.existsSync(backupFolder) || !fs.statSync(backupFolder).isDirectory()) {
    return { ok: false, message: `Backup folder not found: ${folderName}` };
  }

  const { remotePath } = resolveRemoteSaveFolder(userdataSavePath);
  if (!remotePath) {
    return {
      ok: false,
      message: 'WWE 2K26 Steam remote save folder (3717070\\remote) was not found.',
    };
  }

  const safety = createFolderSaveBackup('Pre-Restore', userdataSavePath);
  if (!safety.ok) {
    return { ok: false, message: `Safety backup before restore failed: ${safety.message}` };
  }

  try {
    const restoredCount = copyDirRecursive(backupFolder, remotePath, new Set(['backup-meta.json']));
    appendLog(`[SAVE_BACKUP_RESTORED] from="${backupFolder}" to="${remotePath}" files=${restoredCount}`);
    return {
      ok: true,
      message: `Restored ${restoredCount} save file(s) from ${folderName} (Pre-Restore safety snapshot created).`,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Restore failed: ${(err as Error).message}`,
    };
  }
}

export async function openBackupSavesFolder(): Promise<{ ok: boolean; path: string }> {
  const backupRoot = getBackupSavesRoot();
  fs.mkdirSync(backupRoot, { recursive: true });
  await shell.openPath(backupRoot);
  return { ok: true, path: backupRoot };
}

/**
 * Batch-converts .png/.jpg/.jpeg/.webp/.dds images to WWE 2K26 DDS using texconv.exe.
 */
export async function batchConvertImagesToDds(
  items: BatchDdsItem[],
  stagingPath: string
): Promise<{
  ok: boolean;
  message: string;
  outputDir: string;
  results: BatchDdsResultItem[];
}> {
  const outDir = getBatchDdsOutDir();
  const texconvPath = resolveTexconvPath();
  if (!texconvPath) {
    return {
      ok: false,
      message: 'texconv.exe was not found in bundled resources.',
      outputDir: outDir,
      results: [],
    };
  }

  fs.mkdirSync(outDir, { recursive: true });
  const tmpDir = path.join(stagingPath, '_batch_dds_tmp');
  fs.mkdirSync(tmpDir, { recursive: true });

  const results: BatchDdsResultItem[] = [];
  try {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item.filePath || !fs.existsSync(item.filePath)) {
        results.push({
          sourcePath: item.filePath,
          outputPath: null,
          category: item.category,
          width: item.width,
          height: item.height,
          ddsBytes: 0,
          ok: false,
          message: 'Source file not found.',
        });
        continue;
      }

      const ext = path.extname(item.filePath).toLowerCase();
      const base =
        path.basename(item.filePath, ext).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || `image_${i}`;
      const jobDir = path.join(tmpDir, `job_${i}`);
      fs.mkdirSync(jobDir, { recursive: true });
      const stagedInput = path.join(jobDir, `input${ext || '.png'}`);
      const expectedDds = path.join(jobDir, 'input.dds');
      fs.copyFileSync(item.filePath, stagedInput);

      try {
        await execFileAsync(
          texconvPath,
          [
            '-f',
            item.ddsFormat,
            '-w',
            String(item.width),
            '-h',
            String(item.height),
            '-m',
            '1',
            '-y',
            '-o',
            jobDir,
            stagedInput,
          ],
          { windowsHide: true }
        );
        if (!fs.existsSync(expectedDds)) {
          throw new Error('texconv.exe produced no DDS output.');
        }
        const finalOut = path.join(outDir, `${base}_${item.width}x${item.height}.dds`);
        fs.copyFileSync(expectedDds, finalOut);
        const ddsBytes = fs.statSync(finalOut).size;
        results.push({
          sourcePath: item.filePath,
          outputPath: finalOut,
          category: item.category,
          width: item.width,
          height: item.height,
          ddsBytes,
          ok: true,
          message: `Converted to ${item.width}x${item.height} ${item.ddsFormat}`,
        });
      } catch (err) {
        results.push({
          sourcePath: item.filePath,
          outputPath: null,
          category: item.category,
          width: item.width,
          height: item.height,
          ddsBytes: 0,
          ok: false,
          message: (err as Error).message,
        });
      }
    }

    const okCount = results.filter((r) => r.ok).length;
    appendLog(`[DDS_BATCH_CONVERT] total=${items.length} converted=${okCount} outDir="${outDir}"`);
    return {
      ok: okCount > 0,
      message: `Converted ${okCount} of ${items.length} image(s) to DDS in ${outDir}.`,
      outputDir: outDir,
      results,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
