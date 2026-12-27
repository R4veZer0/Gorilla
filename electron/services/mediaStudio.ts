import * as fs from 'fs';
import * as https from 'https';
import * as path from 'path';
import { execFile, execFileSync, spawn } from 'child_process';
import { promisify } from 'util';
import {
  buildElevatedStartProcessCommand,
  classifyRadInstallerError,
  isValidPeExecutable,
} from './radInstallHelpers';
import { app } from 'electron';
import { SteamDiscoveryResult } from '../types';
import { appendModTrafficLog, applyModsAndBake } from './modManager';
import {
  extractStockEntryFromBakedCak,
  extractStockFileFromBakedCak,
  syncAuroraModManifest,
} from './permanentUnlocker';

const execFileAsync = promisify(execFile);
const RAD_TOOLS_URL = 'https://www.radgametools.com/down/Bink/RADTools.exe';

export interface CustomMusicTrack {
  slotIndex: number; // 0..2499 -> Music Track 3000 + slotIndex
  wemId: number; // 1080000000 + slotIndex
  label: string;
  sourceFileName: string;
  wemPath: string;
  durationSeconds?: number;
  updatedAt: string;
}

export interface CustomMusicState {
  tracks: CustomMusicTrack[];
  pckPath: string | null;
  pckBytes: number;
  ffmpegPath: string | null;
  loaderLine: string | null;
}

export interface VideoInjectResult {
  ok: boolean;
  message: string;
  targetRelativePath: string;
  overrideCakPath: string | null;
}

export type VideoCategory =
  | 'titantron'
  | 'stage_ramp'
  | 'banner'
  | 'barricade'
  | 'ring_apron'
  | 'ring_post';

export type VideoScalingMode = 'smart-fill' | 'letterbox' | 'stretch';

export interface VideoChannelSpec {
  id: VideoCategory;
  label: string;
  bk2Filename: string;
  movieCategoryId: 1 | 2 | 3 | 4 | 5;
  width: number;
  height: number;
  recommendedRes: string;
}

function makeEvenDimension(n: number, fallback: number): number {
  if (!Number.isFinite(n) || n < 2) return fallback & ~1;
  const rounded = Math.floor(n) & ~1;
  return rounded >= 2 ? rounded : fallback & ~1;
}

/**
 * Reads native width (uint32 LE at 0x14) and height (uint32 LE at 0x18) from a Bink2 (.bk2) header.
 */
export function readBk2Dimensions(bufOrPath: Buffer | string): { width: number; height: number } | null {
  try {
    let header: Buffer;
    if (Buffer.isBuffer(bufOrPath)) {
      header = bufOrPath.subarray(0, 0x20);
    } else {
      if (!fs.existsSync(bufOrPath)) return null;
      const fd = fs.openSync(bufOrPath, 'r');
      try {
        header = Buffer.alloc(0x20);
        const bytesRead = fs.readSync(fd, header, 0, 0x20, 0);
        if (bytesRead < 0x1c) return null;
      } finally {
        fs.closeSync(fd);
      }
    }
    if (header.length < 0x1c) return null;
    const magic = header.toString('ascii', 0, 3);
    if (magic !== 'KB2' && magic !== 'BIK') return null;
    const width = header.readUInt32LE(0x14);
    const height = header.readUInt32LE(0x18);
    if (width < 2 || height < 2 || width > 16384 || height > 16384) return null;
    return { width, height };
  } catch {
    return null;
  }
}

export function buildScaleFilter(width: number, height: number, mode: VideoScalingMode = 'smart-fill'): string {
  const w = makeEvenDimension(width, 2048);
  const h = makeEvenDimension(height, 1024);
  if (mode === 'letterbox') {
    return `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2`;
  }
  if (mode === 'stretch') {
    return `scale=${w}:${h}`;
  }
  return `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`;
}

export const VIDEO_CHANNEL_SPEC: Record<VideoCategory, VideoChannelSpec> = {
  titantron: {
    id: 'titantron',
    label: 'Titantron',
    bk2Filename: 'Titantron.bk2',
    movieCategoryId: 1,
    width: 2048,
    height: 1024,
    recommendedRes: '2048x1024',
  },
  stage_ramp: {
    id: 'stage_ramp',
    label: 'Stage & Ramp',
    bk2Filename: 'Stage.bk2',
    movieCategoryId: 3,
    width: 2048,
    height: 2048,
    recommendedRes: '2048x2048',
  },
  banner: {
    id: 'banner',
    label: 'Banner',
    bk2Filename: 'Banner.bk2',
    movieCategoryId: 2,
    width: 2048,
    height: 64,
    recommendedRes: '2048x64',
  },
  barricade: {
    id: 'barricade',
    label: 'Barricade',
    bk2Filename: 'Barricade.bk2',
    movieCategoryId: 5,
    width: 3174,
    height: 120,
    recommendedRes: '3174x120',
  },
  ring_apron: {
    id: 'ring_apron',
    label: 'Ring Apron',
    bk2Filename: 'Apron.bk2',
    movieCategoryId: 4,
    width: 660,
    height: 240,
    recommendedRes: '660x240',
  },
  ring_post: {
    id: 'ring_post',
    label: 'Ring Post',
    bk2Filename: 'Apron.bk2',
    movieCategoryId: 4,
    width: 660,
    height: 240,
    recommendedRes: '660x240',
  },
};

export function inferVideoCategoryFromRel(relPath: string): VideoCategory {
  const file = path.basename(relPath || '').toLowerCase();
  if (file === 'stage.bk2' || file === 'ramp.bk2') return 'stage_ramp';
  if (file === 'banner.bk2') return 'banner';
  if (file === 'barricade.bk2') return 'barricade';
  if (file === 'apron.bk2' || file === 'ringpost.bk2') return 'ring_apron';
  return 'titantron';
}

export interface CustomVideoEntry {
  id: string;
  displayName: string;
  targetRelativePath: string;
  modDir: string;
  sizeBytes: number;
  mode: 'create-new' | 'replace-existing';
  videoCategory?: VideoCategory;
  muteAudio: boolean;
  updatedAt: string;
}

function resolveRefPath(relPath: string): string | null {
  const candidates = [
    path.join(app.getAppPath(), 'reference-schemas', relPath),
    path.join(process.cwd(), 'reference-schemas', relPath),
    path.join(process.resourcesPath || '', 'reference-schemas', relPath),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

export function resolveFfprobePath(ffmpegPath: string | null): string | null {
  const candidates: string[] = [];
  if (ffmpegPath && path.isAbsolute(ffmpegPath)) {
    candidates.push(path.join(path.dirname(ffmpegPath), 'ffprobe.exe'));
  }
  const userHome = process.env.USERPROFILE || process.env.HOME || '';
  if (userHome) {
    candidates.push(path.join(userHome, 'ffmpeg', 'bin', 'ffprobe.exe'));
    candidates.push(path.join(userHome, 'scoop', 'shims', 'ffprobe.exe'));
  }
  candidates.push('C:\\ffmpeg\\bin\\ffprobe.exe');
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  try {
    const out = execFileSync('where', ['ffprobe'], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    if (out && fs.existsSync(out)) return out;
  } catch {
    // Not on PATH
  }
  return null;
}

export function probeVideoDimensions(
  filePath: string,
  ffmpegPath: string | null
): { width: number; height: number } | null {
  if (filePath.toLowerCase().endsWith('.bk2')) {
    const bk2Dims = readBk2Dimensions(filePath);
    if (bk2Dims) return bk2Dims;
  }
  const ffprobePath = resolveFfprobePath(ffmpegPath);
  if (ffprobePath) {
    try {
      const out = execFileSync(
        ffprobePath,
        ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', filePath],
        { encoding: 'utf-8', timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'] }
      ).trim();
      const m = /(\d+)\s*x\s*(\d+)/i.exec(out);
      if (m) {
        return { width: Number(m[1]), height: Number(m[2]) };
      }
    } catch {
      // Fall through
    }
  }
  return null;
}

export async function extractVideoPreviewFrame(
  sourcePath: string
): Promise<{ ok: boolean; dataUrl?: string; width?: number; height?: number; message?: string }> {
  try {
    if (!sourcePath || !fs.existsSync(sourcePath)) {
      return { ok: false, message: 'Video file not found.' };
    }
    const ffmpegPath = resolveFfmpegPath();
    const dims = probeVideoDimensions(sourcePath, ffmpegPath);
    if (!ffmpegPath) {
      return {
        ok: false,
        width: dims?.width,
        height: dims?.height,
        message: 'FFmpeg not found for preview frame extraction.',
      };
    }
    const extractPng = (seekSec: string): Buffer =>
      execFileSync(
        ffmpegPath,
        ['-y', '-ss', seekSec, '-i', sourcePath, '-frames:v', '1', '-vf', 'scale=960:-2', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1'],
        { timeout: 15000, maxBuffer: 10 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }
      );

    let pngBuf: Buffer = Buffer.alloc(0);
    try {
      pngBuf = extractPng('00:00:01');
    } catch {
      pngBuf = Buffer.alloc(0);
    }
    if (pngBuf.length === 0) {
      pngBuf = extractPng('00:00:00');
    }
    if (pngBuf.length === 0) {
      return {
        ok: false,
        width: dims?.width,
        height: dims?.height,
        message: 'Could not extract a preview frame from this video.',
      };
    }
    return {
      ok: true,
      dataUrl: `data:image/png;base64,${pngBuf.toString('base64')}`,
      width: dims?.width,
      height: dims?.height,
    };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

const channelSpecCache = new Map<string, Record<VideoCategory, VideoChannelSpec>>();

/**
 * Auto-detects native .bk2 dimensions (0x14 width, 0x18 height) from stock bakedfile*.cak
 * for all 6 entrance screen channels, ensuring even dimensions divisible by 2.
 */
export function detectVideoChannelSpecs(
  discovery: SteamDiscoveryResult | null | undefined
): Record<VideoCategory, VideoChannelSpec> {
  const cloneFallback = (): Record<VideoCategory, VideoChannelSpec> => ({
    titantron: { ...VIDEO_CHANNEL_SPEC.titantron },
    stage_ramp: { ...VIDEO_CHANNEL_SPEC.stage_ramp },
    banner: { ...VIDEO_CHANNEL_SPEC.banner },
    barricade: { ...VIDEO_CHANNEL_SPEC.barricade },
    ring_apron: { ...VIDEO_CHANNEL_SPEC.ring_apron },
    ring_post: { ...VIDEO_CHANNEL_SPEC.ring_post },
  });

  if (!discovery?.gameInstallPath || !fs.existsSync(discovery.gameInstallPath)) {
    return cloneFallback();
  }

  const cacheKey = discovery.gameInstallPath.toLowerCase();
  const memHit = channelSpecCache.get(cacheKey);
  if (memHit) return memHit;

  const diskCachePath = discovery.stagingPath
    ? path.join(discovery.stagingPath, 'video_channel_specs_v1.json')
    : null;
  if (diskCachePath && fs.existsSync(diskCachePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(diskCachePath, 'utf-8')) as Record<VideoCategory, VideoChannelSpec>;
      if (parsed?.titantron?.width && parsed?.banner?.height) {
        channelSpecCache.set(cacheKey, parsed);
        return parsed;
      }
    } catch {
      // Re-detect
    }
  }

  const detected = cloneFallback();
  const seenByFile = new Map<string, { width: number; height: number }>();

  for (const cat of Object.keys(detected) as VideoCategory[]) {
    const spec = detected[cat];
    const fileLower = spec.bk2Filename.toLowerCase();
    let dims = seenByFile.get(fileLower) ?? null;

    if (!dims) {
      const stockCandidates = [
        `Movies/SS/100_THE_ROCK_2025/${spec.bk2Filename}`,
        `Movies/SS/101_STONE_COLD_STEVE_AUSTIN_2019/${spec.bk2Filename}`,
      ];
      for (const rel of stockCandidates) {
        const buf = extractStockFileFromBakedCak(discovery, rel);
        if (buf) {
          dims = readBk2Dimensions(buf);
          if (dims) break;
        }
      }
      if (!dims) {
        const targets = listVideoTargets(discovery);
        const firstMatch = targets.find((t) => t.toLowerCase().endsWith(`/${fileLower}`));
        if (firstMatch) {
          const buf = extractStockFileFromBakedCak(discovery, firstMatch);
          if (buf) dims = readBk2Dimensions(buf);
        }
      }
      if (dims) {
        seenByFile.set(fileLower, dims);
      }
    }

    if (dims) {
      const w = makeEvenDimension(dims.width, spec.width);
      const h = makeEvenDimension(dims.height, spec.height);
      spec.width = w;
      spec.height = h;
      spec.recommendedRes = `${w}x${h}`;
    }
  }

  channelSpecCache.set(cacheKey, detected);
  if (diskCachePath) {
    try {
      fs.mkdirSync(path.dirname(diskCachePath), { recursive: true });
      fs.writeFileSync(diskCachePath, JSON.stringify(detected, null, 2), 'utf-8');
    } catch {
      // Non-fatal
    }
  }
  return detected;
}

import { getRadToolsDir, resolveBundledBinary } from './appPaths';
import { readGorillaPathsConfig } from './steamDiscovery';

export function resolveFfmpegPath(): string | null {
  const bundled = resolveBundledBinary('ffmpeg.exe');
  if (bundled) return bundled;
  const userHome = process.env.USERPROFILE || process.env.HOME || '';
  const candidates = [
    process.env.AURORA_FFMPEG || '',
    userHome ? path.join(userHome, 'ffmpeg', 'bin', 'ffmpeg.exe') : '',
    'C:\\ffmpeg\\bin\\ffmpeg.exe',
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  try {
    const out = execFileSync('where.exe', ['ffmpeg'], { encoding: 'utf-8', windowsHide: true });
    const first = out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first && fs.existsSync(first)) return first;
  } catch {
    // Not on PATH
  }
  return null;
}

export type RadToolsSource = 'manual' | 'managed' | 'system' | 'path' | 'registry';

export interface RadToolsDetectionResult {
  status: 'installed' | 'missing';
  executablePath: string | null;
  source: RadToolsSource | null;
  manualWarning: string | null;
}

function getLocalRadDir(): string {
  return getRadToolsDir();
}

function findRadExeInDir(dir: string): string | null {
  if (!dir || !fs.existsSync(dir)) return null;
  for (const exe of ['radvideo64.exe', 'radvideo32.exe', 'binkc.exe']) {
    const candidate = path.join(dir, exe);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function findRadInUninstallRegistry(): string | null {
  const regKeys = [
    'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  ];
  for (const rootKey of regKeys) {
    try {
      const out = execFileSync('reg', ['query', rootKey, '/s', '/f', 'RAD Video Tools', '/d'], {
        encoding: 'utf-8',
        windowsHide: true,
        timeout: 4000,
      });
      const subkeys = out
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.startsWith('HKEY_'));
      for (const sk of subkeys) {
        try {
          const detail = execFileSync('reg', ['query', sk], {
            encoding: 'utf-8',
            windowsHide: true,
            timeout: 3000,
          });
          const locMatch = detail.match(/InstallLocation\s+REG_SZ\s+([^\r\n]+)/i);
          if (locMatch && locMatch[1]) {
            const hit = findRadExeInDir(locMatch[1].trim().replace(/^"|"$/g, ''));
            if (hit) return hit;
          }
          const uninstMatch = detail.match(/UninstallString\s+REG_SZ\s+([^\r\n]+)/i);
          if (uninstMatch && uninstMatch[1]) {
            const raw = uninstMatch[1].trim().replace(/^"([^"]+)".*$/, '$1');
            const hit = findRadExeInDir(path.dirname(raw));
            if (hit) return hit;
          }
        } catch {
          // Skip subkey
        }
      }
    } catch {
      // Registry query had no match
    }
  }
  return null;
}

export function detectRadVideoTools(): RadToolsDetectionResult {
  let manualWarning: string | null = null;
  try {
    const cfg = readGorillaPathsConfig();
    if (cfg.radToolsPath) {
      if (fs.existsSync(cfg.radToolsPath)) {
        return {
          status: 'installed',
          executablePath: cfg.radToolsPath,
          source: 'manual',
          manualWarning: null,
        };
      }
      manualWarning = `Saved RAD Video Tools path no longer exists: ${cfg.radToolsPath}`;
    }
  } catch {
    // Non-fatal
  }

  const managedHit = findRadExeInDir(getLocalRadDir());
  if (managedHit) {
    return { status: 'installed', executablePath: managedHit, source: 'managed', manualWarning };
  }

  for (const sysDir of ['C:\\Program Files (x86)\\RADVideo', 'C:\\Program Files\\RADVideo']) {
    const sysHit = findRadExeInDir(sysDir);
    if (sysHit) {
      return { status: 'installed', executablePath: sysHit, source: 'system', manualWarning };
    }
  }

  for (const exeName of ['radvideo64.exe', 'radvideo32.exe', 'binkc.exe']) {
    try {
      const out = execFileSync('where.exe', [exeName], {
        encoding: 'utf-8',
        windowsHide: true,
        timeout: 3000,
      });
      const first = out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
      if (first && fs.existsSync(first)) {
        return { status: 'installed', executablePath: first, source: 'path', manualWarning };
      }
    } catch {
      // Not on PATH
    }
  }

  const regHit = findRadInUninstallRegistry();
  if (regHit) {
    return { status: 'installed', executablePath: regHit, source: 'registry', manualWarning };
  }

  return { status: 'missing', executablePath: null, source: null, manualWarning };
}

export function resolveRadBinkCli(): string | null {
  return detectRadVideoTools().executablePath;
}

function downloadFileWithRedirects(url: string, destPath: string, redirectsLeft = 5): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, (res) => {
      if (
        res.statusCode &&
        res.statusCode >= 300 &&
        res.statusCode < 400 &&
        res.headers.location &&
        redirectsLeft > 0
      ) {
        res.resume();
        downloadFileWithRedirects(res.headers.location, destPath, redirectsLeft - 1).then(
          resolve,
          reject
        );
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode} downloading ${url}`));
        return;
      }
      const out = fs.createWriteStream(destPath);
      res.pipe(out);
      out.on('finish', () => {
        out.close(() => resolve());
      });
      out.on('error', (err) => {
        fs.rmSync(destPath, { force: true });
        reject(err);
      });
    });
    req.on('error', reject);
  });
}

export async function ensureRadVideoTools(
  onProgress?: (status: string) => void
): Promise<string> {
  const existing = resolveRadBinkCli();
  if (existing) return existing;

  const radDir = getLocalRadDir();
  fs.mkdirSync(radDir, { recursive: true });
  const installerPath = path.join(radDir, 'RADTools.exe');

  let needsDownload = !fs.existsSync(installerPath);
  if (!needsDownload) {
    const preCheck = isValidPeExecutable(installerPath);
    if (!preCheck.ok) {
      fs.rmSync(installerPath, { force: true });
      needsDownload = true;
    }
  }

  if (needsDownload) {
    onProgress?.('Downloading official RAD Video Tools (RADTools.exe)...');
    await downloadFileWithRedirects(RAD_TOOLS_URL, installerPath);
  }

  const peCheck = isValidPeExecutable(installerPath);
  if (!peCheck.ok) {
    throw new Error(
      `RADTools.exe is invalid (${peCheck.reason ?? 'unknown'}). Remove ${installerPath} and retry.`
    );
  }

  onProgress?.('Requesting elevation (UAC) to install RAD Video Tools into tools\\rad...');
  const psExe = path.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  );
  const psCommand = buildElevatedStartProcessCommand(installerPath, ['/S', `/D=${radDir}`]);

  try {
    const { stdout } = await execFileAsync(
      psExe,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psCommand],
      { windowsHide: true, timeout: 180000 }
    );
    const trimmed = (stdout || '').trim();
    const parsedExit = trimmed ? Number(trimmed.split(/\r?\n/).pop()?.trim()) : 0;
    if (!Number.isNaN(parsedExit) && parsedExit !== 0) {
      const classified = classifyRadInstallerError({ exitCode: parsedExit }, radDir);
      throw new Error(classified.message);
    }
  } catch (err) {
    const e = err as { code?: number | string; stderr?: Buffer | string; message?: string };
    const classified = classifyRadInstallerError(
      {
        code: e.code,
        message: e.message,
        stderr: e.stderr ? e.stderr.toString() : undefined,
      },
      radDir
    );
    throw new Error(classified.message);
  }

  const installed = resolveRadBinkCli();
  if (!installed) {
    throw new Error(
      `RADTools.exe completed but radvideo64.exe was not found in ${radDir} or Program Files\\RADVideo.`
    );
  }
  return installed;
}

function fnv1a64(input: string): bigint {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  const buf = Buffer.from(input, 'utf-8');
  for (let i = 0; i < buf.length; i++) {
    hash ^= BigInt(buf[i]);
    hash = (hash * prime) & mask;
  }
  return hash;
}

function upsertStagingMod(
  stagingPath: string,
  entry: Record<string, unknown> & { id: string }
): void {
  const manifestPath = path.join(stagingPath, 'mods', 'mods-manifest.json');
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  let modsList: Array<Record<string, unknown>> = [];
  if (fs.existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
      if (Array.isArray(parsed)) modsList = parsed;
    } catch {
      modsList = [];
    }
  }
  const idx = modsList.findIndex((m) => m.id === entry.id);
  if (idx >= 0) {
    modsList[idx] = { ...modsList[idx], ...entry, enabled: true };
  } else {
    modsList.push({ ...entry, enabled: true });
  }
  fs.writeFileSync(manifestPath, JSON.stringify(modsList, null, 2), 'utf-8');
}

function removeStagingMod(stagingPath: string, modId: string): void {
  const manifestPath = path.join(stagingPath, 'mods', 'mods-manifest.json');
  if (fs.existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
      if (Array.isArray(parsed)) {
        const next = parsed.filter((m) => m?.id !== modId);
        fs.writeFileSync(manifestPath, JSON.stringify(next, null, 2), 'utf-8');
      }
    } catch {
      // Ignore malformed manifest
    }
  }
  const modDir = path.join(stagingPath, 'mods', modId);
  if (fs.existsSync(modDir)) {
    fs.rmSync(modDir, { recursive: true, force: true });
  }
}

function getMusicDir(stagingPath: string): string {
  const dir = path.join(stagingPath, 'custom_music');
  fs.mkdirSync(path.join(dir, 'wem'), { recursive: true });
  return dir;
}

function loadTracksManifest(stagingPath: string): CustomMusicTrack[] {
  const file = path.join(getMusicDir(stagingPath), 'tracks.json');
  if (!fs.existsSync(file)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return Array.isArray(parsed) ? (parsed as CustomMusicTrack[]) : [];
  } catch {
    return [];
  }
}

function saveTracksManifest(stagingPath: string, tracks: CustomMusicTrack[]): void {
  const file = path.join(getMusicDir(stagingPath), 'tracks.json');
  fs.writeFileSync(file, JSON.stringify(tracks, null, 2), 'utf-8');
}

export function getCustomMusicState(discovery: SteamDiscoveryResult): CustomMusicState {
  const tracks = loadTracksManifest(discovery.stagingPath).filter((t) => fs.existsSync(t.wemPath));
  const gameDir = discovery.gameInstallPath;
  const pckPath = gameDir ? path.join(gameDir, 'sound', 'Custom_Music.pck') : null;
  const pckBytes = pckPath && fs.existsSync(pckPath) ? fs.statSync(pckPath).size : 0;

  let loaderLine: string | null = null;
  if (gameDir) {
    const dclLog = path.join(gameDir, 'DataCtrlLink.log');
    if (fs.existsSync(dclLog)) {
      try {
        const lines = fs.readFileSync(dclLog, 'utf-8').split(/\r?\n/);
        for (let i = lines.length - 1; i >= 0; i--) {
          if (/Custom Music Loader|Custom_Music\.pck/i.test(lines[i])) {
            loaderLine = lines[i];
            break;
          }
        }
      } catch {
        loaderLine = null;
      }
    }
  }

  return {
    tracks,
    pckPath: pckBytes > 0 ? pckPath : null,
    pckBytes,
    ffmpegPath: resolveFfmpegPath(),
    loaderLine,
  };
}

function rebuildCustomMusicPck(discovery: SteamDiscoveryResult, tracks: CustomMusicTrack[]): string | null {
  const gameDir = discovery.gameInstallPath;
  if (!gameDir || !fs.existsSync(gameDir)) {
    throw new Error('WWE 2K26 game folder is not configured.');
  }

  const soundDir = path.join(gameDir, 'sound');
  fs.mkdirSync(soundDir, { recursive: true });
  const pckPath = path.join(soundDir, 'Custom_Music.pck');
  const modsDir = path.join(gameDir, 'mods');
  fs.mkdirSync(modsDir, { recursive: true });

  const validTracks = tracks
    .filter((t) => fs.existsSync(t.wemPath))
    .sort((a, b) => a.slotIndex - b.slotIndex);

  if (validTracks.length === 0) {
    if (fs.existsSync(pckPath)) {
      fs.rmSync(pckPath, { force: true });
    }
    syncAuroraModManifest(modsDir, gameDir);
    return null;
  }

  const buildPckPath = resolveRefPath(path.join('animation', 'tools', 'build-music-pck.js'));
  if (!buildPckPath) {
    throw new Error('build-music-pck.js was not found in /reference-schemas.');
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { buildMusicPck } = require(buildPckPath);
  const { buffer } = buildMusicPck({
    entries: validTracks.map((t) => ({ id: t.wemId, path: t.wemPath })),
  });
  fs.writeFileSync(pckPath, buffer);
  syncAuroraModManifest(modsDir, gameDir);
  return pckPath;
}

function syncCustomMusicListJsfb(
  discovery: SteamDiscoveryResult,
  tracks: CustomMusicTrack[]
): { ok: boolean; count: number; message?: string } {
  const validTracks = tracks
    .filter((t) => fs.existsSync(t.wemPath))
    .sort((a, b) => a.slotIndex - b.slotIndex);

  const modId = 'custom_music_list';
  if (validTracks.length === 0) {
    removeStagingMod(discovery.stagingPath, modId);
    const bakeRes = applyModsAndBake(discovery);
    return { ok: bakeRes.ok, count: 0, message: bakeRes.message };
  }

  const editMusicPath = resolveRefPath(path.join('animation', 'tools', 'edit-2k25-music-list.js'));
  if (!editMusicPath) {
    return { ok: false, count: 0, message: 'edit-2k25-music-list.js not found in /reference-schemas.' };
  }

  const stockMusicBuf = extractStockFileFromBakedCak(discovery, 'Audio/MusicList.jsfb');
  if (!stockMusicBuf) {
    return { ok: false, count: 0, message: 'Could not extract Audio/MusicList.jsfb from bakedfile*.cak.' };
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { appendMusicRows } = require(editMusicPath);
  const rows = validTracks.map((t) => ({
    musicId: 3000 + t.slotIndex,
    starName: t.label,
    trackTitle: t.label,
    type: 4,
    cuePoint: 0,
  }));
  const patchedMusicBuf: Buffer = appendMusicRows(stockMusicBuf, rows);

  const modRoot = path.join(discovery.stagingPath, 'mods', modId);
  const outJsfb = path.join(modRoot, 'Audio', 'MusicList.jsfb');
  fs.mkdirSync(path.dirname(outJsfb), { recursive: true });
  fs.writeFileSync(outJsfb, patchedMusicBuf);

  upsertStagingMod(discovery.stagingPath, {
    id: modId,
    name: `Custom Music List (${rows.length} track${rows.length === 1 ? '' : 's'})`,
    category: 'Audio',
    format: 'native',
    sourcePath: outJsfb,
    stagingDir: modRoot,
    allocatedSlotId: null,
    slotType: null,
    fileCount: 1,
    sizeBytes: patchedMusicBuf.length,
    addedAt: new Date().toISOString(),
    notes: 'Appends standalone Music Track 3000+ entries to Audio/MusicList.jsfb',
  });

  const bakeRes = applyModsAndBake(discovery);
  return { ok: bakeRes.ok, count: rows.length, message: bakeRes.message };
}

export function installCustomMusicTrack(
  discovery: SteamDiscoveryResult,
  payload: { sourcePath: string; slotIndex: number; label: string; gainDb?: number }
): { ok: boolean; message: string; state: CustomMusicState } {
  let normalizedWav: string | null = null;
  try {
    const slotIndex = Math.max(0, Math.min(2499, Math.floor(Number(payload.slotIndex) || 0)));
    const gainDb = Math.max(0, Math.min(12, Number.isFinite(Number(payload.gainDb)) ? Number(payload.gainDb) : 6));
    const wemId = 1080000000 + slotIndex;
    const ext = path.extname(payload.sourcePath).toLowerCase();
    const wemOutPath = path.join(getMusicDir(discovery.stagingPath), 'wem', `${wemId}.wem`);

    let durationSeconds: number | undefined;
    if (ext === '.wem') {
      fs.copyFileSync(payload.sourcePath, wemOutPath);
    } else {
      const ffmpegPath = resolveFfmpegPath();
      if (!ffmpegPath) {
        return {
          ok: false,
          message: 'ffmpeg.exe was not found on PATH or in %USERPROFILE%\\ffmpeg\\bin. Install FFmpeg or import a .wem file.',
          state: getCustomMusicState(discovery),
        };
      }
      const buildWemPath = resolveRefPath(path.join('animation', 'tools', 'build-wem.js'));
      if (!buildWemPath) {
        return {
          ok: false,
          message: 'build-wem.js was not found in /reference-schemas.',
          state: getCustomMusicState(discovery),
        };
      }
      normalizedWav = path.join(getMusicDir(discovery.stagingPath), 'wem', `_norm_${wemId}.wav`);
      execFileSync(
        ffmpegPath,
        [
          '-y',
          '-i',
          payload.sourcePath,
          '-af',
          `loudnorm=I=-8:TP=-1.0:LRA=7,volume=${gainDb}dB`,
          '-ar',
          '48000',
          '-ac',
          '2',
          '-c:a',
          'pcm_s16le',
          normalizedWav,
        ],
        { windowsHide: true, timeout: 120000 }
      );
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { wemFromAudio } = require(buildWemPath);
      const built = wemFromAudio(normalizedWav, { ffmpeg: ffmpegPath });
      fs.writeFileSync(wemOutPath, built.buffer);
      durationSeconds = built.durationSeconds;
    }

    const tracks = loadTracksManifest(discovery.stagingPath).filter((t) => t.slotIndex !== slotIndex);
    tracks.push({
      slotIndex,
      wemId,
      label: payload.label.trim() || path.basename(payload.sourcePath, ext),
      sourceFileName: path.basename(payload.sourcePath),
      wemPath: wemOutPath,
      durationSeconds,
      updatedAt: new Date().toISOString(),
    });
    saveTracksManifest(discovery.stagingPath, tracks);

    const pckPath = rebuildCustomMusicPck(discovery, tracks);
    const jsfbRes = syncCustomMusicListJsfb(discovery, tracks);
    if (!jsfbRes.ok) {
      return {
        ok: false,
        message: `Built ${pckPath ? path.basename(pckPath) : 'Custom_Music.pck'}, but Audio/MusicList.jsfb bake failed: ${jsfbRes.message}`,
        state: getCustomMusicState(discovery),
      };
    }
    return {
      ok: true,
      message: `Installed "${payload.label || path.basename(payload.sourcePath)}" to Music Track ${3000 + slotIndex} (WEM ${wemId}) in ${pckPath ? path.basename(pckPath) : 'Custom_Music.pck'} + Audio/MusicList.jsfb inside mods\\mods_override.cak (all unlocks preserved).`,
      state: getCustomMusicState(discovery),
    };
  } catch (err) {
    return {
      ok: false,
      message: `Custom music install failed: ${(err as Error).message}`,
      state: getCustomMusicState(discovery),
    };
  } finally {
    if (normalizedWav && fs.existsSync(normalizedWav)) {
      fs.rmSync(normalizedWav, { force: true });
    }
  }
}

export function removeCustomMusicTrack(
  discovery: SteamDiscoveryResult,
  slotIndex: number
): { ok: boolean; message: string; state: CustomMusicState } {
  try {
    const tracks = loadTracksManifest(discovery.stagingPath);
    const removed = tracks.find((t) => t.slotIndex === slotIndex);
    if (removed && fs.existsSync(removed.wemPath)) {
      fs.rmSync(removed.wemPath, { force: true });
    }
    const next = tracks.filter((t) => t.slotIndex !== slotIndex);
    saveTracksManifest(discovery.stagingPath, next);
    rebuildCustomMusicPck(discovery, next);
    syncCustomMusicListJsfb(discovery, next);
    return {
      ok: true,
      message: `Removed Music Track ${3000 + slotIndex} and rebuilt Custom_Music.pck + Audio/MusicList.jsfb.`,
      state: getCustomMusicState(discovery),
    };
  } catch (err) {
    return {
      ok: false,
      message: `Failed to remove track: ${(err as Error).message}`,
      state: getCustomMusicState(discovery),
    };
  }
}

/**
 * Scans stock bakedfile*.cak archives for Superstar & Arena .bk2 video paths
 * (cached in _GorillaStaging/video_targets_v1.json).
 */
export function listVideoTargets(discovery: SteamDiscoveryResult): string[] {
  const cachePath = path.join(discovery.stagingPath, 'video_targets_v1.json');
  if (fs.existsSync(cachePath)) {
    try {
      const cached = JSON.parse(fs.readFileSync(cachePath, 'utf-8'));
      if (Array.isArray(cached) && cached.length > 0) return cached as string[];
    } catch {
      // Rebuild cache
    }
  }

  const gameDir = discovery.gameInstallPath;
  if (!gameDir || !fs.existsSync(gameDir)) return [];

  const cakReaderPath = resolveRefPath(path.join('cak-foundry', 'electron', 'cak-reader.js'));
  if (!cakReaderPath) return [];
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { openArchive, buildNativeDictionary } = require(cakReaderPath);

  const cakFiles = fs
    .readdirSync(gameDir)
    .filter((f) => /^bakedfile\d+\.cak$/i.test(f))
    .sort((a, b) => Number(a.match(/\d+/)?.[1] ?? 0) - Number(b.match(/\d+/)?.[1] ?? 0))
    .map((f) => path.join(gameDir, f));

  if (cakFiles.length === 0) return [];
  const dict = buildNativeDictionary(cakFiles);
  const targets = new Set<string>();

  for (const cak of cakFiles) {
    try {
      const s = openArchive(cak, dict);
      for (const f of s.files) {
        if (!f.name || !/\.bk2$/i.test(f.name)) continue;
        const rel = String(f.name).replace(/\\/g, '/');
        const lower = rel.toLowerCase();
        if (
          lower.startsWith('movies/ss/') ||
          lower.startsWith('movies/arena/') ||
          lower.startsWith('movies/titantron/') ||
          lower.startsWith('movies/entarnce_arena/')
        ) {
          targets.add(rel);
        }
      }
    } catch {
      // Skip unreadable archive
    }
  }

  const sorted = Array.from(targets).sort();
  if (sorted.length > 0) {
    fs.mkdirSync(discovery.stagingPath, { recursive: true });
    fs.writeFileSync(cachePath, JSON.stringify(sorted), 'utf-8');
  }
  return sorted;
}

function spawnAsync(
  exe: string,
  args: string[],
  options: { timeoutMs?: number; onLine?: (line: string) => void } = {}
): Promise<{ stdout: string; stderr: string }> {
  const timeoutMs = options.timeoutMs ?? 600000;
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore kill error
      }
      reject(new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    const handleChunk = (chunk: Buffer, isErr: boolean) => {
      const text = chunk.toString('utf-8');
      if (isErr) stderr += text;
      else stdout += text;
      if (options.onLine) {
        const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        const last = lines[lines.length - 1];
        if (last) options.onLine(last);
      }
    };

    child.stdout?.on('data', (d: Buffer) => handleChunk(d, false));
    child.stderr?.on('data', (d: Buffer) => handleChunk(d, true));

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const detail = [stderr.trim(), stdout.trim()].filter(Boolean).join(' | ');
        reject(new Error(`Exited with code ${code}${detail ? `: ${detail}` : ''}`));
      }
    });
  });
}

export function allocateNewVideoPath(
  stagingPath: string,
  customTitle: string,
  videoCategory: VideoCategory = 'titantron'
): { targetRel: string; displayName: string; videoCategory: VideoCategory } {
  const spec = VIDEO_CHANNEL_SPEC[videoCategory] || VIDEO_CHANNEL_SPEC.titantron;
  const displayName = customTitle.trim() || `Custom ${spec.label}`;
  const sanitized =
    displayName
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32) || 'CUSTOM_VIDEO';

  const modsDir = path.join(stagingPath, 'mods');
  let maxSlot = 9000;
  if (fs.existsSync(modsDir)) {
    for (const entry of fs.readdirSync(modsDir)) {
      const m = /^custom_video_Movies_SS_(\d+)_/i.exec(entry);
      if (m) {
        const n = Number(m[1]);
        if (n > maxSlot) maxSlot = n;
      }
    }
  }
  const slotId = maxSlot + 1;
  return {
    targetRel: `Movies/SS/${slotId}_${sanitized}/${spec.bk2Filename}`,
    displayName,
    videoCategory: spec.id,
  };
}

/**
 * Stages a custom .bk2 video (either as a brand-new Movies/SS/9001_<NAME>/Titantron.bk2
 * with a new Sdb/ENG.sdb + Movies/MovieDataTable.jsfb entry, or overriding an existing
 * .bk2 path) into Gorilla's active mod staging and re-bakes mods_override.cak WITH all
 * permanent unlocks preserved.
 */
function getCustomVideosManifestPath(stagingPath: string): string {
  return path.join(stagingPath, 'custom_videos.json');
}

function loadCustomVideosManifest(stagingPath: string): CustomVideoEntry[] {
  const file = getCustomVideosManifestPath(stagingPath);
  if (!fs.existsSync(file)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return Array.isArray(parsed) ? (parsed as CustomVideoEntry[]) : [];
  } catch {
    return [];
  }
}

function saveCustomVideosManifest(stagingPath: string, entries: CustomVideoEntry[]): void {
  fs.mkdirSync(stagingPath, { recursive: true });
  fs.writeFileSync(getCustomVideosManifestPath(stagingPath), JSON.stringify(entries, null, 2), 'utf-8');
}

function findFirstBk2Relative(rootDir: string, currentDir = rootDir): { rel: string; size: number } | null {
  if (!fs.existsSync(currentDir)) return null;
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      const hit = findFirstBk2Relative(rootDir, full);
      if (hit) return hit;
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.bk2')) {
      return {
        rel: path.relative(rootDir, full).replace(/\\/g, '/'),
        size: fs.statSync(full).size,
      };
    }
  }
  return null;
}

function inferDisplayNameFromRel(rel: string): string {
  const m = /Movies\/SS\/\d+_([^/]+)\//i.exec(rel);
  if (m && m[1]) {
    return m[1].replace(/_/g, ' ').trim();
  }
  return path.basename(rel, path.extname(rel));
}

export function listCustomVideos(discovery: SteamDiscoveryResult): CustomVideoEntry[] {
  const stored = loadCustomVideosManifest(discovery.stagingPath).filter((v) => {
    const bk2Full = path.join(v.modDir, ...v.targetRelativePath.split('/'));
    return fs.existsSync(bk2Full);
  });

  const byId = new Map<string, CustomVideoEntry>();
  for (const v of stored) {
    byId.set(v.id, {
      ...v,
      videoCategory: v.videoCategory || inferVideoCategoryFromRel(v.targetRelativePath),
    });
  }

  // Auto-discover any existing custom_video_* folders staged under mods/
  const modsDir = path.join(discovery.stagingPath, 'mods');
  if (fs.existsSync(modsDir)) {
    for (const dirName of fs.readdirSync(modsDir)) {
      if (!dirName.startsWith('custom_video_') || dirName === 'custom_video_table') continue;
      const modDir = path.join(modsDir, dirName);
      if (!fs.statSync(modDir).isDirectory()) continue;
      const found = findFirstBk2Relative(modDir);
      if (!found) continue;
      if (!byId.has(dirName)) {
        const isCreateNew = /^Movies\/SS\/9\d{3,}_/i.test(found.rel);
        byId.set(dirName, {
          id: dirName,
          displayName: inferDisplayNameFromRel(found.rel),
          targetRelativePath: found.rel,
          modDir,
          sizeBytes: found.size,
          mode: isCreateNew ? 'create-new' : 'replace-existing',
          videoCategory: inferVideoCategoryFromRel(found.rel),
          muteAudio: true,
          updatedAt: fs.statSync(modDir).mtime.toISOString(),
        });
      }
    }
  }

  const list = Array.from(byId.values()).sort((a, b) => a.targetRelativePath.localeCompare(b.targetRelativePath));
  saveCustomVideosManifest(discovery.stagingPath, list);
  return list;
}

export function syncCustomVideoRegistryTables(
  discovery: SteamDiscoveryResult,
  videos: CustomVideoEntry[]
): { appendedMediaIds: number[]; appendedNameIds: number[] } {
  const tableModId = 'custom_video_table';
  const createNewVideos = videos.filter((v) => v.mode === 'create-new');

  if (createNewVideos.length === 0) {
    removeStagingMod(discovery.stagingPath, tableModId);
    return { appendedMediaIds: [], appendedNameIds: [] };
  }

  const appendMoviePath = resolveRefPath(path.join('animation', 'tools', 'append-movie-gfx-records.js'));
  if (!appendMoviePath) {
    return { appendedMediaIds: [], appendedNameIds: [] };
  }

  const stockMovieBuf = extractStockFileFromBakedCak(discovery, 'Movies/MovieDataTable.jsfb');
  if (!stockMovieBuf) {
    return { appendedMediaIds: [], appendedNameIds: [] };
  }

  const tableModRoot = path.join(discovery.stagingPath, 'mods', tableModId);
  const tableOutPath = path.join(tableModRoot, 'Movies', 'MovieDataTable.jsfb');
  const sdbOutPath = path.join(tableModRoot, 'Sdb', 'ENG.sdb');

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { getNextAvailableIds, appendMovieGfxRecords, parseGraph } = require(appendMoviePath);
  const fbLibPath = resolveRefPath(path.join('animation', 'tools', 'jsfb-append-lib.js'));
  let fallbackNameId = 1906255046;
  if (fbLibPath) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fb = require(fbLibPath);
    const g = parseGraph(stockMovieBuf);
    for (const off of g.vectors[0].tables) {
      const t = fb.tableAt(stockMovieBuf, off);
      const catF = fb.fieldByIndex(t, 1);
      const nameF = fb.fieldByIndex(t, 3);
      if (catF && nameF && stockMovieBuf.readUInt8(catF.at) === 1) {
        const nid = stockMovieBuf.readUInt32LE(nameF.at);
        if (nid > 0) {
          fallbackNameId = nid;
          break;
        }
      }
    }
  }

  // Rebuild Sdb/ENG.sdb from stock bakedfile03.cak + all active create-new video display names
  const sdbReadPath = resolveRefPath(path.join('animation', 'tools', 'sdb-read.js'));
  const sdbAppendPath = resolveRefPath(path.join('animation', 'tools', 'append_2k26_sdb_string.js'));
  const sdbContainerPath = resolveRefPath(path.join('animation', 'tools', 'sdb-container-2k26.js'));
  const nameIdByVideoId = new Map<string, number>();
  const appendedNameIds: number[] = [];
  let sdbUpdated = false;

  if (sdbReadPath && sdbAppendPath && sdbContainerPath) {
    const rawEntry = extractStockEntryFromBakedCak(discovery, 'Sdb/ENG.sdb', { raw: true });
    if (rawEntry) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { decodeContainer } = require(sdbContainerPath);
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { readSdbRecords } = require(sdbReadPath);
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { appendSdbStrings } = require(sdbAppendPath);
      const stockSdbBuf = decodeContainer(rawEntry.buffer, {
        archiveKey: rawEntry.archiveKey,
        offset: rawEntry.offset,
        storedSize: rawEntry.storedSize,
      });
      const records: Array<{ id: number }> = readSdbRecords(stockSdbBuf);
      let maxId = 0;
      for (const rec of records) {
        const uid = rec.id >>> 0;
        if (uid > maxId && uid < 0xffffffff) maxId = uid;
      }
      const sdbEntries: Array<{ id: number; text: string }> = [];
      for (const v of createNewVideos) {
        maxId += 1;
        sdbEntries.push({ id: maxId, text: v.displayName || inferDisplayNameFromRel(v.targetRelativePath) });
        nameIdByVideoId.set(v.id, maxId);
        appendedNameIds.push(maxId);
      }
      const sdbRes = appendSdbStrings(stockSdbBuf, sdbEntries) as { buffer: Buffer };
      fs.mkdirSync(path.dirname(sdbOutPath), { recursive: true });
      fs.writeFileSync(sdbOutPath, sdbRes.buffer);
      sdbUpdated = true;
    }
  }

  let movieBuf: Buffer = stockMovieBuf;
  const appendedMediaIds: number[] = [];
  for (const v of createNewVideos) {
    const ids: number[] = getNextAvailableIds(movieBuf);
    const mediaId = ids[0];
    appendedMediaIds.push(mediaId);
    const bk2Hash = fnv1a64(v.targetRelativePath.toLowerCase());
    const nameId = nameIdByVideoId.get(v.id) ?? fallbackNameId;
    const categoryKey = v.videoCategory || inferVideoCategoryFromRel(v.targetRelativePath);
    const targetMovieCat = (VIDEO_CHANNEL_SPEC[categoryKey] || VIDEO_CHANNEL_SPEC.titantron).movieCategoryId;
    const movieRes = appendMovieGfxRecords(
      movieBuf,
      ([1, 2, 3, 4, 5] as const).map((cat) =>
        cat === targetMovieCat
          ? { mediaId, category: cat, nameId, bk2Hash }
          : { mediaId: 0, category: cat, nameId: 0, bk2Hash: 0n }
      )
    ) as { buffer: Buffer };
    movieBuf = movieRes.buffer;
  }

  fs.mkdirSync(path.dirname(tableOutPath), { recursive: true });
  fs.writeFileSync(tableOutPath, movieBuf);
  const totalSize = movieBuf.length + (sdbUpdated && fs.existsSync(sdbOutPath) ? fs.statSync(sdbOutPath).size : 0);
  upsertStagingMod(discovery.stagingPath, {
    id: tableModId,
    name: `Custom Video Titantron Registry (${createNewVideos.length} video${createNewVideos.length === 1 ? '' : 's'})`,
    category: 'Arena/Show GFX',
    format: 'native',
    sourcePath: tableOutPath,
    stagingDir: tableModRoot,
    allocatedSlotId: null,
    slotType: null,
    fileCount: sdbUpdated ? 2 : 1,
    sizeBytes: totalSize,
    addedAt: new Date().toISOString(),
    notes: `${createNewVideos.length} custom Titantron row(s) in MovieDataTable.jsfb${sdbUpdated ? ' + ENG.sdb' : ''}`,
  });

  return { appendedMediaIds, appendedNameIds };
}

export function deleteCustomVideo(
  discovery: SteamDiscoveryResult,
  idOrPath: string
): { ok: boolean; message: string; videos: CustomVideoEntry[] } {
  try {
    const current = listCustomVideos(discovery);
    const target = current.find(
      (v) => v.id === idOrPath || v.targetRelativePath.toLowerCase() === idOrPath.toLowerCase()
    );
    if (!target) {
      return { ok: false, message: `Custom video "${idOrPath}" was not found.`, videos: current };
    }

    removeStagingMod(discovery.stagingPath, target.id);
    const remaining = current.filter((v) => v.id !== target.id);
    saveCustomVideosManifest(discovery.stagingPath, remaining);
    syncCustomVideoRegistryTables(discovery, remaining);

    const bakeRes = applyModsAndBake(discovery);
    return {
      ok: bakeRes.ok,
      message: bakeRes.ok
        ? `Deleted "${target.displayName}" (${target.targetRelativePath}) and re-baked mods_override.cak (all permanent unlocks preserved).`
        : bakeRes.message,
      videos: listCustomVideos(discovery),
    };
  } catch (err) {
    return {
      ok: false,
      message: `Failed to delete custom video: ${(err as Error).message}`,
      videos: listCustomVideos(discovery),
    };
  }
}

export async function injectCustomVideo(
  discovery: SteamDiscoveryResult,
  payload: {
    sourcePath: string;
    targetRelativePath?: string;
    customTitle?: string;
    mode?: 'create-new' | 'replace-existing';
    videoCategory?: VideoCategory;
    scalingMode?: VideoScalingMode;
    muteAudio?: boolean;
  },
  onProgress?: (status: string) => void
): Promise<VideoInjectResult> {
  const mode = payload.mode || (payload.customTitle?.trim() ? 'create-new' : 'replace-existing');
  const scalingMode: VideoScalingMode = payload.scalingMode || 'smart-fill';
  let targetRel = (payload.targetRelativePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  let displayName = (payload.customTitle || '').trim();
  let videoCategory: VideoCategory = payload.videoCategory || inferVideoCategoryFromRel(targetRel);

  if (mode === 'create-new') {
    const baseName = displayName || path.basename(payload.sourcePath || 'Custom_Video', path.extname(payload.sourcePath || ''));
    const allocated = allocateNewVideoPath(discovery.stagingPath, baseName, videoCategory);
    targetRel = allocated.targetRel;
    displayName = allocated.displayName;
    videoCategory = allocated.videoCategory;
  } else if (!targetRel.toLowerCase().endsWith('.bk2')) {
    return {
      ok: false,
      message: 'Target path inside mods_override.cak must end with .bk2 (e.g. Movies/SS/100_THE_ROCK_2025/Titantron.bk2).',
      targetRelativePath: targetRel,
      overrideCakPath: null,
    };
  }
  const channelSpecs = detectVideoChannelSpecs(discovery);
  const channelSpec = channelSpecs[videoCategory] || VIDEO_CHANNEL_SPEC[videoCategory] || VIDEO_CHANNEL_SPEC.titantron;
  const targetW = makeEvenDimension(channelSpec.width, 2048);
  const targetH = makeEvenDimension(channelSpec.height, 1024);

  if (!payload.sourcePath || !fs.existsSync(payload.sourcePath)) {
    return {
      ok: false,
      message: 'Selected video file does not exist.',
      targetRelativePath: targetRel,
      overrideCakPath: null,
    };
  }

  const ext = path.extname(payload.sourcePath).toLowerCase();
  const ffmpegPath = resolveFfmpegPath();
  const sourceDims = probeVideoDimensions(payload.sourcePath, ffmpegPath);
  const sourceResStr = sourceDims ? `${sourceDims.width}x${sourceDims.height}` : 'unknown';
  const alreadyExactBk2 =
    ext === '.bk2' &&
    sourceDims !== null &&
    sourceDims.width === targetW &&
    sourceDims.height === targetH;
  const needsTranscode = !alreadyExactBk2;

  let bk2Source = payload.sourcePath;
  let tempDir: string | null = null;

  try {
    if (needsTranscode) {
      if (!ffmpegPath) {
        return {
          ok: false,
          message: 'ffmpeg.exe was not found on PATH or in %USERPROFILE%\\ffmpeg\\bin. Install FFmpeg to pre-scale videos for Bink.',
          targetRelativePath: targetRel,
          overrideCakPath: null,
        };
      }
      const radCli = await ensureRadVideoTools(onProgress);
      tempDir = path.join(discovery.stagingPath, '_bk2_tmp');
      fs.mkdirSync(tempDir, { recursive: true });
      const stagedInput = path.join(tempDir, `temp_input${ext || '.mp4'}`);
      const binkReadyAvi = path.join(tempDir, 'temp_bink_ready.avi');
      const outBk2 = path.join(tempDir, 'temp_out.bk2');
      fs.copyFileSync(payload.sourcePath, stagedInput);

      const muteAudio = payload.muteAudio !== false;
      const scaleFilter = buildScaleFilter(targetW, targetH, scalingMode);
      onProgress?.(
        `Auto-scaling ${path.basename(payload.sourcePath)} (${sourceResStr}) -> ${channelSpec.label} (${targetW}x${targetH}, ${scalingMode}, ${muteAudio ? 'muted' : 'with audio'}) via FFmpeg...`
      );
      try {
        const ffmpegArgs = muteAudio
          ? [
              '-y',
              '-i',
              stagedInput,
              '-f',
              'lavfi',
              '-i',
              'anullsrc=channel_layout=stereo:sample_rate=48000',
              '-map',
              '0:v:0',
              '-map',
              '1:a:0',
              '-shortest',
              '-vf',
              scaleFilter,
              '-r',
              '30',
              '-c:v',
              'mjpeg',
              '-q:v',
              '3',
              '-c:a',
              'pcm_s16le',
              '-ar',
              '48000',
              '-ac',
              '2',
              binkReadyAvi,
            ]
          : [
              '-y',
              '-i',
              stagedInput,
              '-vf',
              scaleFilter,
              '-r',
              '30',
              '-c:v',
              'mjpeg',
              '-q:v',
              '3',
              '-c:a',
              'pcm_s16le',
              '-ar',
              '48000',
              '-ac',
              '2',
              binkReadyAvi,
            ];
        await spawnAsync(
          ffmpegPath,
          ffmpegArgs,
          {
            timeoutMs: 600000,
            onLine: (line) => {
              if (/frame=|time=/i.test(line)) onProgress?.(`FFmpeg: ${line.slice(0, 90)}`);
            },
          }
        );
      } catch (err) {
        return {
          ok: false,
          message: `FFmpeg pre-conversion failed: ${(err as Error).message}`,
          targetRelativePath: targetRel,
          overrideCakPath: null,
        };
      }
      if (!fs.existsSync(binkReadyAvi) || fs.statSync(binkReadyAvi).size === 0) {
        return {
          ok: false,
          message: 'FFmpeg did not produce a non-empty temp_bink_ready.avi file.',
          targetRelativePath: targetRel,
          overrideCakPath: null,
        };
      }

      onProgress?.(`Encoding temp_bink_ready.avi -> .bk2 via RAD Bink CLI...`);
      try {
        await spawnAsync(radCli, ['binkc', binkReadyAvi, outBk2, '/o', '/#'], {
          timeoutMs: 600000,
          onLine: (line) => onProgress?.(`RAD Bink: ${line.slice(0, 90)}`),
        });
      } catch (err) {
        return {
          ok: false,
          message: `RAD Bink CLI failed: ${(err as Error).message}`,
          targetRelativePath: targetRel,
          overrideCakPath: null,
        };
      }
      if (!fs.existsSync(outBk2) || fs.statSync(outBk2).size === 0) {
        return {
          ok: false,
          message: 'RAD Bink CLI did not produce a non-empty .bk2 file.',
          targetRelativePath: targetRel,
          overrideCakPath: null,
        };
      }
      bk2Source = outBk2;
    }

    const finalDims = readBk2Dimensions(bk2Source);
    if (!finalDims || finalDims.width !== targetW || finalDims.height !== targetH) {
      const actualStr = finalDims ? `${finalDims.width}x${finalDims.height}` : 'unreadable';
      return {
        ok: false,
        message: `Output .bk2 resolution verification failed: expected ${targetW}x${targetH} for ${channelSpec.label}, got ${actualStr}.`,
        targetRelativePath: targetRel,
        overrideCakPath: null,
      };
    }

    appendModTrafficLog(
      `[VIDEO_AUTOSCALE] channel=${channelSpec.id} target=${targetRel} sourceRes=${sourceResStr} targetRes=${targetW}x${targetH} mode=${scalingMode} transcoded=${needsTranscode}`
    );

    onProgress?.(`Merging ${targetRel} (${targetW}x${targetH}) + Movies/MovieDataTable.jsfb + all permanent unlocks into mods_override.cak...`);

    // Stage .bk2 into active Gorilla mod folder so applyModsAndBake merges it WITH unlocks
    const modId = `custom_video_${targetRel.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 40)}`;
    const modRoot = path.join(discovery.stagingPath, 'mods', modId);
    const destBk2 = path.join(modRoot, ...targetRel.split('/'));
    fs.mkdirSync(path.dirname(destBk2), { recursive: true });
    fs.copyFileSync(bk2Source, destBk2);

    upsertStagingMod(discovery.stagingPath, {
      id: modId,
      name: `Custom Video (${path.basename(targetRel)})`,
      category: 'Arena/Show GFX',
      format: 'native',
      sourcePath: payload.sourcePath,
      stagingDir: modRoot,
      allocatedSlotId: null,
      slotType: null,
      fileCount: 1,
      sizeBytes: fs.statSync(destBk2).size,
      addedAt: new Date().toISOString(),
      notes: `Injected into ${targetRel}`,
    });

    const existingVideos = listCustomVideos(discovery).filter((v) => v.id !== modId);
    existingVideos.push({
      id: modId,
      displayName: displayName || inferDisplayNameFromRel(targetRel),
      targetRelativePath: targetRel,
      modDir: modRoot,
      sizeBytes: fs.statSync(destBk2).size,
      mode,
      videoCategory,
      muteAudio: payload.muteAudio !== false,
      updatedAt: new Date().toISOString(),
    });
    saveCustomVideosManifest(discovery.stagingPath, existingVideos);

    const { appendedMediaIds, appendedNameIds } = syncCustomVideoRegistryTables(discovery, existingVideos);
    const appendedMediaId = appendedMediaIds.length > 0 ? appendedMediaIds[appendedMediaIds.length - 1] : null;
    const appendedNameId = appendedNameIds.length > 0 ? appendedNameIds[appendedNameIds.length - 1] : null;

    const bakeRes = applyModsAndBake(discovery);
    return {
      ok: bakeRes.ok,
      message: bakeRes.ok
        ? `Injected ${targetRel}${appendedMediaId !== null ? ` ("${displayName}", ${channelSpec.label} ID ${appendedMediaId}, SDB ${appendedNameId ?? 'fallback'})` : ''} into mods_override.cak (all permanent unlocks preserved).`
        : bakeRes.message,
      targetRelativePath: targetRel,
      overrideCakPath: bakeRes.outputPath,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Custom video injection failed: ${(err as Error).message}`,
      targetRelativePath: targetRel,
      overrideCakPath: null,
    };
  } finally {
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }
}
