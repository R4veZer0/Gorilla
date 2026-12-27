import { execFile } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import yauzl from 'yauzl';
import { ActionResult, StagedModManifest } from '../types';
import { ModScanReport } from './modScannerRules';

const execFileAsync = promisify(execFile);

const FOREIGN_EXEC_EXT = /\.(dll|exe|bat|cmd|ps1|asi|ftrib|dlp)$/i;
const SIDECAR_EXT = /\.(arenaprofile|propmaps|booth)$/i;

export function getStagedModsRoot(): string {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const dir = path.join(appData, 'gorilla-studio', 'staged-mods');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Explicit write guard: never allow staging/enabling operations to touch stock bakedfile*.cak
 * or Gorilla's own mods_override.cak.
 */
export function assertSafeModWriteTarget(destPath: string, allowedRoot: string): void {
  const resolvedDest = path.resolve(destPath);
  const resolvedRoot = path.resolve(allowedRoot);
  const base = path.basename(resolvedDest).toLowerCase();
  if (/^bakedfile\d*\.cak$/i.test(base) || base === 'rs.cak' || base === 'mods_override.cak') {
    throw new Error(`Write guard blocked modifying protected archive: ${base}`);
  }
  if (!resolvedDest.toLowerCase().startsWith(resolvedRoot.toLowerCase())) {
    throw new Error(`Write guard blocked path outside ${resolvedRoot}: ${resolvedDest}`);
  }
}

export function classifySafeCopyDestination(
  relPath: string
): 'quarantine' | 'sidecar' | 'asset' {
  const norm = relPath.replace(/\\/g, '/').toLowerCase();
  if (FOREIGN_EXEC_EXT.test(norm) || /(^|\/)(dinput8\.dll|plugins\/)/i.test(norm)) {
    return 'quarantine';
  }
  if (SIDECAR_EXT.test(norm) || /(^|\/)arena (profiles|props)\//i.test(norm)) {
    return 'sidecar';
  }
  return 'asset';
}

function sha256FileSync(p: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(p));
  return hash.digest('hex').toUpperCase();
}

function isUnsafeRel(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, '/');
  return norm.startsWith('/') || /^[a-zA-Z]:/.test(norm) || norm.split('/').includes('..');
}

function stripDetectedRoot(relPath: string, detectedRoot: string | null): string {
  const norm = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (detectedRoot && detectedRoot !== '/' && norm.toLowerCase().startsWith(detectedRoot.toLowerCase())) {
    return norm.slice(detectedRoot.length).replace(/^\/+/, '');
  }
  return norm;
}

async function extractZipSafely(zipPath: string, destDir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err || !zipfile) {
        reject(err || new Error('Failed to open zip.'));
        return;
      }
      zipfile.on('error', reject);
      zipfile.on('end', () => resolve());
      zipfile.on('entry', (entry: yauzl.Entry) => {
        if (/\/$/.test(entry.fileName) || isUnsafeRel(entry.fileName)) {
          zipfile.readEntry();
          return;
        }
        const outPath = path.join(destDir, entry.fileName);
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        zipfile.openReadStream(entry, (sErr, readStream) => {
          if (sErr || !readStream) {
            reject(sErr || new Error('Stream error'));
            return;
          }
          const ws = fs.createWriteStream(outPath);
          readStream.pipe(ws);
          ws.on('finish', () => zipfile.readEntry());
          ws.on('error', reject);
        });
      });
      zipfile.readEntry();
    });
  });
}

function copyDirFlat(srcDir: string, outDir: string): void {
  fs.mkdirSync(outDir, { recursive: true });
  for (const e of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const s = path.join(srcDir, e.name);
    const d = path.join(outDir, e.name);
    if (e.isDirectory()) copyDirFlat(s, d);
    else if (e.isFile()) fs.copyFileSync(s, d);
  }
}

export async function stripAndStageMod(
  sourcePath: string,
  report: ModScanReport,
  sevenZipExe: string | null
): Promise<ActionResult<StagedModManifest>> {
  if (report.verdict === 'incompatible') {
    return {
      ok: false,
      message: 'Cannot stage a Non-Compatible mod package. Review findings first.',
    };
  }

  const resolvedSource = path.resolve(sourcePath);
  if (!fs.existsSync(resolvedSource)) {
    return { ok: false, message: 'Source path no longer exists.' };
  }

  const stagingRoot = getStagedModsRoot();
  const slug = path
    .basename(resolvedSource, path.extname(resolvedSource))
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .slice(0, 40);
  const id = `${slug}_${Date.now()}`;
  const stagedDir = path.join(stagingRoot, id);
  const assetsDir = path.join(stagedDir, 'assets');
  const quarantineDir = path.join(stagedDir, '_quarantined');
  const sidecarsDir = path.join(stagedDir, '_sidecars');
  const unmappedDir = path.join(stagedDir, '_unmapped');
  const hasUnmappedLoose = report.findings.some((f) => f.code === 'UNMAPPED_LOOSE_ASSETS');
  const tempExtract = path.join(os.tmpdir(), `gorilla-stage-${Date.now()}`);

  const quarantinedFiles: string[] = [];
  const cakFiles: string[] = [];
  let unmappedCount = 0;

  try {
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.mkdirSync(tempExtract, { recursive: true });

    const ext = path.extname(resolvedSource).toLowerCase();
    if (fs.statSync(resolvedSource).isDirectory()) {
      copyDirFlat(resolvedSource, tempExtract);
    } else if (ext === '.zip') {
      await extractZipSafely(resolvedSource, tempExtract);
    } else if (ext === '.7z' || ext === '.rar') {
      if (!sevenZipExe) {
        return { ok: false, message: `7-Zip (7z.exe) is required to unpack .${ext} for staging.` };
      }
      await execFileAsync(sevenZipExe, ['x', resolvedSource, `-o${tempExtract}`, '-y'], {
        windowsHide: true,
      });
    } else if (ext === '.cak') {
      fs.copyFileSync(resolvedSource, path.join(tempExtract, path.basename(resolvedSource)));
    } else {
      return { ok: false, message: `Unsupported format for safe staging: ${ext || 'unknown'}` };
    }

    const walkAndSort = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walkAndSort(full);
          continue;
        }
        if (!entry.isFile()) continue;

        const rawRel = path.relative(tempExtract, full).replace(/\\/g, '/');
        if (isUnsafeRel(rawRel)) continue;
        const rel = stripDetectedRoot(rawRel, report.detectedRoot);
        if (!rel) continue;

        const bucket = classifySafeCopyDestination(rawRel);
        if (bucket === 'quarantine') {
          const dst = path.join(quarantineDir, rel);
          fs.mkdirSync(path.dirname(dst), { recursive: true });
          fs.copyFileSync(full, dst);
          quarantinedFiles.push(rel);
        } else if (bucket === 'sidecar') {
          const dst = path.join(sidecarsDir, rel);
          fs.mkdirSync(path.dirname(dst), { recursive: true });
          fs.copyFileSync(full, dst);
        } else if (hasUnmappedLoose && !/\.cak$/i.test(rel)) {
          const dst = path.join(unmappedDir, rel);
          fs.mkdirSync(path.dirname(dst), { recursive: true });
          fs.copyFileSync(full, dst);
          unmappedCount++;
        } else {
          // Preserve exact original .cak filename
          const dstRel = ext === '.cak' || /\.cak$/i.test(rel) ? path.basename(rel) : rel;
          const dst = path.join(assetsDir, dstRel);
          assertSafeModWriteTarget(dst, assetsDir);
          fs.mkdirSync(path.dirname(dst), { recursive: true });
          const srcHash = sha256FileSync(full);
          fs.copyFileSync(full, dst);
          if (sha256FileSync(dst) !== srcHash) {
            throw new Error(`Post-copy SHA-256 verification failed for ${dstRel}`);
          }
          if (/\.cak$/i.test(dstRel)) {
            cakFiles.push(dstRel);
          }
        }
      }
    };

    walkAndSort(tempExtract);

    const touchedVirtualPaths = report.cakInspections.flatMap((c) => c.sampleVirtualPaths);
    const hasTexturesTdb = report.cakInspections.some((c) => c.hasTexturesTdb);

    const manifest: StagedModManifest = {
      id,
      originalFilename: path.basename(resolvedSource),
      sha256: report.sha256,
      verdict: report.verdict,
      stagedAt: new Date().toISOString(),
      enabled: false,
      stagedDir,
      quarantinedFiles,
      externalToolSidecars: report.externalToolSidecars,
      touchedVirtualPaths,
      hasTexturesTdb,
      cakFiles,
      unmappedCount,
      runtimeStatus: report.verdict === 'compatible' ? 'pre-flight-passed' : 'fixable-review',
    };

    fs.writeFileSync(path.join(stagedDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

    return {
      ok: true,
      message: `Staged safely (${cakFiles.length} .cak, ${quarantinedFiles.length} quarantined, ${report.externalToolSidecars.length} sidecar(s) held aside).`,
      data: manifest,
    };
  } catch (err) {
    fs.rmSync(stagedDir, { recursive: true, force: true });
    return { ok: false, message: `Staging failed: ${(err as Error).message}` };
  } finally {
    fs.rmSync(tempExtract, { recursive: true, force: true });
  }
}

export function listStagedMods(): StagedModManifest[] {
  const root = getStagedModsRoot();
  const results: StagedModManifest[] = [];
  for (const d of fs.readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const mPath = path.join(root, d.name, 'manifest.json');
    if (!fs.existsSync(mPath)) continue;
    try {
      results.push(JSON.parse(fs.readFileSync(mPath, 'utf8')) as StagedModManifest);
    } catch {
      // Ignore malformed manifest
    }
  }
  return results.sort((a, b) => new Date(b.stagedAt).getTime() - new Date(a.stagedAt).getTime());
}

export function enableStagedMod(id: string, gameDir: string | null): ActionResult {
  if (!gameDir || !fs.existsSync(gameDir)) {
    return { ok: false, message: 'WWE 2K26 game folder is not configured.' };
  }
  const stagedDir = path.join(getStagedModsRoot(), id);
  const mPath = path.join(stagedDir, 'manifest.json');
  if (!fs.existsSync(mPath)) return { ok: false, message: 'Staged mod manifest not found.' };

  const manifest = JSON.parse(fs.readFileSync(mPath, 'utf8')) as StagedModManifest;
  const modsDir = path.join(gameDir, 'mods');
  fs.mkdirSync(modsDir, { recursive: true });

  const assetsDir = path.join(stagedDir, 'assets');
  const deployedFiles: string[] = [];

  for (const file of fs.readdirSync(assetsDir, { withFileTypes: true })) {
    if (!file.isFile() || !/\.cak$/i.test(file.name)) continue;
    const src = path.join(assetsDir, file.name);
    const dst = path.join(modsDir, file.name);
    assertSafeModWriteTarget(dst, modsDir);
    if (fs.existsSync(dst)) {
      return {
        ok: false,
        message: `Cannot enable: ${file.name} already exists in <GameDir>\\mods\\. Remove or rename it first.`,
      };
    }
    fs.copyFileSync(src, dst);
    deployedFiles.push(dst);
  }

  if (deployedFiles.length === 0) {
    return {
      ok: false,
      message:
        'No mountable .cak files in assets\\ (unmapped loose files are held in _unmapped\\ and require path mapping + .cak baking first).',
    };
  }

  fs.writeFileSync(
    path.join(stagedDir, 'rollback.json'),
    JSON.stringify({ deployedFiles, enabledAt: new Date().toISOString() }, null, 2),
    'utf8'
  );
  manifest.enabled = true;
  fs.writeFileSync(mPath, JSON.stringify(manifest, null, 2), 'utf8');

  return {
    ok: true,
    message: `Enabled ${manifest.originalFilename} (${deployedFiles.length} .cak copied to mods\\).`,
  };
}

export function disableStagedMod(id: string): ActionResult {
  const stagedDir = path.join(getStagedModsRoot(), id);
  const mPath = path.join(stagedDir, 'manifest.json');
  const rPath = path.join(stagedDir, 'rollback.json');
  if (!fs.existsSync(mPath)) return { ok: false, message: 'Staged mod manifest not found.' };

  const manifest = JSON.parse(fs.readFileSync(mPath, 'utf8')) as StagedModManifest;
  if (fs.existsSync(rPath)) {
    try {
      const rb = JSON.parse(fs.readFileSync(rPath, 'utf8')) as { deployedFiles?: string[] };
      for (const f of rb.deployedFiles ?? []) {
        const base = path.basename(f).toLowerCase();
        if (/^bakedfile\d*\.cak$/i.test(base) || base === 'mods_override.cak') continue;
        if (fs.existsSync(f)) fs.unlinkSync(f);
      }
      fs.unlinkSync(rPath);
    } catch {
      // Ignore rollback read error
    }
  }
  manifest.enabled = false;
  fs.writeFileSync(mPath, JSON.stringify(manifest, null, 2), 'utf8');
  return { ok: true, message: `Disabled ${manifest.originalFilename} cleanly.` };
}

export function removeStagedMod(id: string): ActionResult {
  disableStagedMod(id);
  const stagedDir = path.join(getStagedModsRoot(), id);
  if (fs.existsSync(stagedDir)) {
    fs.rmSync(stagedDir, { recursive: true, force: true });
  }
  return { ok: true, message: 'Removed staged mod.' };
}
