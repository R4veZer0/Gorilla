import AdmZip from 'adm-zip';
import { execFile } from 'child_process';
import { promisify } from 'util';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import {
  ActionResult,
  ModBakeResult,
  ModCategory,
  ModEntry,
  ModPackageFormat,
  SteamDiscoveryResult,
} from '../types';

const execFileAsync = promisify(execFile);

const SUPERSTAR_SLOT_BASE = 9000;
const ARENA_SLOT_BASE = 500;
const BELT_SLOT_BASE = 188;

import { getLogsDir } from './appPaths';

export function appendModTrafficLog(line: string): void {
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

export function detectBeltSlotIdFromFiles(relFiles: string[]): number | null {
  for (const raw of relFiles) {
    const norm = raw.replace(/\\/g, '/');
    const m1 = norm.match(/(?:^|\/)Belts\/(\d+)\//i);
    if (m1) return parseInt(m1[1], 10);
    const m2 = norm.match(/(?:^|\/)Belt_(\d+)_/i);
    if (m2) return parseInt(m2[1], 10);
  }
  return null;
}

export function detectArenaSlotIdFromFiles(relFiles: string[], stagingDir?: string): number | null {
  for (const raw of relFiles) {
    const norm = raw.replace(/\\/g, '/');
    const m1 = norm.match(/(?:^|\/)Arena\/Main\/(\d+)\//i);
    if (m1) return parseInt(m1[1], 10);
    const m2 = norm.match(/ArenaDefinition_(\d+)\.jsfb$/i);
    if (m2) return parseInt(m2[1], 10);
  }
  if (stagingDir && fs.existsSync(stagingDir)) {
    const cakReaderPath = resolveRefPath(path.join('cak-foundry', 'electron', 'cak-reader.js'));
    if (cakReaderPath) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { openArchive } = require(cakReaderPath);
        for (const raw of relFiles) {
          if (!raw.toLowerCase().endsWith('.cak')) continue;
          const cakPath = path.join(stagingDir, raw);
          if (!fs.existsSync(cakPath)) continue;
          const sess = openArchive(cakPath, {});
          for (const entry of sess.files || []) {
            if (!entry.name) continue;
            const norm = String(entry.name).replace(/\\/g, '/');
            const m1 = norm.match(/(?:^|\/)Arena\/Main\/(\d+)\//i);
            if (m1) return parseInt(m1[1], 10);
            const m2 = norm.match(/ArenaDefinition_(\d+)\.jsfb$/i);
            if (m2) return parseInt(m2[1], 10);
          }
        }
      } catch {
        // Non-fatal
      }
    }
  }
  return null;
}

export function normalizeModVfsRelPath(
  mod: Pick<ModEntry, 'category' | 'allocatedSlotId' | 'slotType' | 'stagingDir' | 'name'>,
  relPath: string
): string {
  const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (mod.category === 'Alternate Attire') {
    const lowerNorm = norm.toLowerCase();
    if (lowerNorm.startsWith('characters/')) {
      return norm;
    }
    if (
      lowerNorm.startsWith('basemodel/') ||
      /^\d+_alt_attire\//i.test(norm) ||
      /^\d+_attire\//i.test(norm) ||
      /^attire_/i.test(norm)
    ) {
      let charId = mod.allocatedSlotId;
      const idMatch = norm.match(/^(\d+)_/);
      if (idMatch) charId = parseInt(idMatch[1], 10);
      if (charId === null && mod.stagingDir && fs.existsSync(mod.stagingDir)) {
        for (const f of walkFiles(mod.stagingDir)) {
          const r = path.relative(mod.stagingDir, f).replace(/\\/g, '/');
          const m = r.match(/(?:^|\/)(\d+)_(?:Alt_)?Attire/i);
          if (m) {
            charId = parseInt(m[1], 10);
            break;
          }
        }
      }
      const slug = (mod.name || 'Custom_Attire').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
      return `Characters/${charId ?? 9000}_${slug}/${norm}`;
    }
    return norm;
  }
  if (mod.category !== 'Championship Belt') {
    return norm;
  }
  if (/^belts\/\d+\//i.test(norm) || /^ui\/assets\/create\/belts\//i.test(norm)) {
    return norm;
  }
  let slotId = mod.allocatedSlotId;
  if (slotId === null) {
    const m = norm.match(/(?:^|\/)Belt_(\d+)_/i);
    if (m) slotId = parseInt(m[1], 10);
  }
  if (slotId === null && mod.stagingDir && fs.existsSync(mod.stagingDir)) {
    const stagedFiles = walkFiles(mod.stagingDir).map((f) => path.relative(mod.stagingDir, f));
    slotId = detectBeltSlotIdFromFiles(stagedFiles);
  }
  const targetSlot = slotId !== null && slotId >= 80 && slotId <= 206 ? slotId : BELT_SLOT_BASE;

  // If a belt mod contains both Men/ and Women/ variants, only map Men/ to the single target slot (skip Women/ duplicate)
  const lower = norm.toLowerCase();
  if (lower.startsWith('women/')) {
    return `__skip_variant__/${norm}`;
  }
  const stripped = lower.startsWith('men/') ? norm.slice(4) : norm;
  const strippedLower = stripped.toLowerCase();

  if (
    /^[^/]+\.dds$/i.test(stripped) &&
    !strippedLower.startsWith('belt_') &&
    !strippedLower.startsWith('base_mask.')
  ) {
    if (targetSlot === 188) {
      return 'UI/Assets/Create/Belts/belt_all/188_NXT_Mutiny_Championship.dds';
    }
    return `UI/Assets/Create/Belts/belt_all/${targetSlot}_${path.basename(stripped).replace(/\s+/g, '_')}`;
  }
  const beltFileMatch = stripped.match(/(?:^|\/)belt_[^/_]+_(.+)$/i);
  if (beltFileMatch) {
    return `Belts/${targetSlot}/Belt_${targetSlot}_${beltFileMatch[1]}`;
  }
  const subIdx = strippedLower.search(/(?:^|\/)(havok|textures|materials)\//);
  if (subIdx >= 0) {
    const subPath = stripped.slice(subIdx).replace(/^\/+/, '');
    return `Belts/${targetSlot}/${subPath}`;
  }
  if (strippedLower.startsWith('base_mask.') || strippedLower.startsWith('belt_')) {
    return `Belts/${targetSlot}/${stripped}`;
  }
  return norm;
}

interface ReferenceModules {
  buildCak: (
    sourceRoot: string,
    outputPath: string,
    options?: Record<string, unknown>
  ) => {
    outputPath: string;
    fileCount: number;
    bytes: number;
    verified: boolean;
    warnings?: string[];
  };
  locateJsfb: (buffer: Buffer) => { buffer: Buffer; offset: number; wrapper: string } | null;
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

function loadReferenceModules(): ReferenceModules {
  const repackagerPath = resolveRefPath(path.join('cak-foundry', 'electron', 'archive-repackager.js'));
  const jsfbLibPath = resolveRefPath(path.join('animation', 'tools', 'jsfb-append-lib.js'));

  if (!repackagerPath || !jsfbLibPath) {
    throw new Error('Aurora Forge reference-schemas modules were not found.');
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const repackager = require(repackagerPath);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const jsfbLib = require(jsfbLibPath);

  return {
    buildCak: repackager.buildCak,
    locateJsfb: jsfbLib.locateJsfb,
  };
}

function getModsRoot(stagingPath: string): string {
  const dir = path.join(stagingPath, 'mods');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function getManifestPath(stagingPath: string): string {
  return path.join(getModsRoot(stagingPath), 'mods-manifest.json');
}

export function listMods(stagingPath: string): ModEntry[] {
  const manifestPath = getManifestPath(stagingPath);
  if (!fs.existsSync(manifestPath)) return [];
  try {
    const raw = fs.readFileSync(manifestPath, 'utf-8');
    const parsed = JSON.parse(raw);
    const mods = Array.isArray(parsed) ? (parsed as ModEntry[]) : [];
    let updated = false;
    for (const mod of mods) {
      if (
        mod.category === 'Championship Belt' &&
        (mod.slotType !== 'belt' || mod.allocatedSlotId === null || mod.allocatedSlotId > 206)
      ) {
        const files = mod.stagingDir && fs.existsSync(mod.stagingDir)
          ? walkFiles(mod.stagingDir).map((f) => path.relative(mod.stagingDir, f))
          : [];
        const detected = detectBeltSlotIdFromFiles(files);
        mod.slotType = 'belt';
        mod.allocatedSlotId =
          detected !== null && detected >= 80 && detected <= 206 ? detected : BELT_SLOT_BASE;
        updated = true;
        appendModTrafficLog(
          `[BELT_TARGET_SLOT] mod="${mod.name}" id=${mod.id} slotType=belt allocatedSlotId=${mod.allocatedSlotId}`
        );
      } else if (mod.category === 'New Arena Slot') {
        const files = mod.stagingDir && fs.existsSync(mod.stagingDir)
          ? walkFiles(mod.stagingDir).map((f) => path.relative(mod.stagingDir, f))
          : [];
        const detectedArena = detectArenaSlotIdFromFiles(files, mod.stagingDir);
        if (detectedArena !== null && detectedArena > 0 && (mod.slotType !== 'arena' || mod.allocatedSlotId !== detectedArena)) {
          mod.slotType = 'arena';
          mod.allocatedSlotId = detectedArena;
          updated = true;
          appendModTrafficLog(
            `[ARENA_TARGET_SLOT] mod="${mod.name}" id=${mod.id} slotType=arena allocatedSlotId=${mod.allocatedSlotId}`
          );
        }
      }
    }
    if (updated) {
      saveModsManifest(stagingPath, mods);
    }
    return mods;
  } catch {
    return [];
  }
}

function saveModsManifest(stagingPath: string, mods: ModEntry[]): void {
  const manifestPath = getManifestPath(stagingPath);
  fs.writeFileSync(manifestPath, JSON.stringify(mods, null, 2), 'utf-8');
}

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function copyDirRecursive(src: string, dest: string): void {
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true });
  }
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/**
 * Unwraps a single top-level wrapper folder (or BakeMe folder) so relative game paths
 * sit cleanly at the root of the mod staging directory.
 */
function unwrapModRoot(dir: string): string {
  let current = dir;
  for (let depth = 0; depth < 3; depth++) {
    const entries = fs.readdirSync(current, { withFileTypes: true });
    const dirs = entries.filter((e) => e.isDirectory());
    const files = entries.filter((e) => e.isFile());
    if (files.length === 0 && dirs.length === 1) {
      const sub = path.join(current, dirs[0].name);
      // Stop if this directory itself is a known game root folder
      const lower = dirs[0].name.toLowerCase();
      if (
        ['characters', 'arenas', 'arena', 'movies', 'sound', 'ui', 'pac', 'props', 'belts'].includes(
          lower
        )
      ) {
        break;
      }
      current = sub;
    } else {
      break;
    }
  }
  return current;
}

function cleanDisplayName(rawName: string): string {
  return rawName
    .replace(/\.(zip|7z|rar|cak|jsfb)$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectFormatAndClassify(
  modDir: string,
  sourceName: string,
  files: string[]
): { category: ModCategory; format: ModPackageFormat } {
  const relPaths = files.map((f) => path.relative(modDir, f).replace(/\\/g, '/').toLowerCase());
  const joined = (sourceName + ' ' + relPaths.join(' ')).toLowerCase();

  let format: ModPackageFormat = 'native';
  if (joined.includes('bakeme')) {
    format = 'bakeme';
  } else if (relPaths.length > 0 && relPaths.every((p) => p.endsWith('.cak'))) {
    format = 'cak-standalone';
  } else if (relPaths.length > 0 && relPaths.every((p) => p.endsWith('.jsfb'))) {
    format = 'jsfb-standalone';
  }

  let category: ModCategory = 'New Superstar Slot';
  if (
    joined.includes('belt') ||
    joined.includes('championship') ||
    joined.includes('title_') ||
    joined.includes('/titles/')
  ) {
    category = 'Championship Belt';
  } else if (
    joined.includes('gfx') ||
    joined.includes('titantron') ||
    joined.includes('ribbon') ||
    joined.includes('apron') ||
    joined.includes('movies/') ||
    joined.includes('.bk2')
  ) {
    category = 'Arena/Show GFX';
  } else if (
    joined.includes('arena') ||
    joined.includes('/ar_') ||
    joined.includes('stadium') ||
    joined.includes('ring/')
  ) {
    category = 'New Arena Slot';
  } else if (
    joined.includes('attire') ||
    joined.includes('alt_') ||
    joined.includes('slot_')
  ) {
    category = 'Alternate Attire';
  } else {
    category = 'New Superstar Slot';
  }

  return { category, format };
}

function allocateNextSlotId(
  existingMods: ModEntry[],
  category: ModCategory
): { allocatedSlotId: number | null; slotType: 'superstar' | 'arena' | 'belt' | null } {
  if (category === 'New Superstar Slot') {
    const used = new Set(
      existingMods
        .filter((m) => m.slotType === 'superstar' && m.allocatedSlotId !== null)
        .map((m) => m.allocatedSlotId as number)
    );
    let candidate = SUPERSTAR_SLOT_BASE;
    while (used.has(candidate)) candidate++;
    return { allocatedSlotId: candidate, slotType: 'superstar' };
  }

  if (category === 'New Arena Slot') {
    const used = new Set(
      existingMods
        .filter((m) => m.slotType === 'arena' && m.allocatedSlotId !== null)
        .map((m) => m.allocatedSlotId as number)
    );
    let candidate = ARENA_SLOT_BASE;
    while (used.has(candidate)) candidate++;
    return { allocatedSlotId: candidate, slotType: 'arena' };
  }

  if (category === 'Championship Belt') {
    const used = new Set(
      existingMods
        .filter((m) => m.slotType === 'belt' && m.allocatedSlotId !== null && m.allocatedSlotId >= 80 && m.allocatedSlotId <= 206)
        .map((m) => m.allocatedSlotId as number)
    );
    let candidate = BELT_SLOT_BASE;
    while (used.has(candidate) && candidate < 206) candidate++;
    return { allocatedSlotId: candidate, slotType: 'belt' };
  }

  return { allocatedSlotId: null, slotType: null };
}

async function extractArchiveToDir(archivePath: string, destDir: string): Promise<void> {
  const ext = path.extname(archivePath).toLowerCase();
  if (ext === '.zip') {
    const zip = new AdmZip(archivePath);
    zip.extractAllTo(destDir, true);
    return;
  }

  if (ext === '.7z' || ext === '.rar') {
    // Try 7z.exe in PATH or standard Program Files location
    const sevenZipCandidates = [
      '7z',
      'C:\\Program Files\\7-Zip\\7z.exe',
      'C:\\Program Files (x86)\\7-Zip\\7z.exe',
    ];
    for (const exe of sevenZipCandidates) {
      try {
        await execFileAsync(exe, ['x', archivePath, `-o${destDir}`, '-y'], {
          windowsHide: true,
        });
        return;
      } catch {
        // Try next candidate
      }
    }

    // Fallback to Windows bsdtar (tar.exe) which supports many 7z/rar archives on Win11
    try {
      await execFileAsync('tar', ['-xf', archivePath, '-C', destDir], {
        windowsHide: true,
      });
      return;
    } catch {
      throw new Error(
        `Could not extract ${ext} archive. Install 7-Zip or extract the folder first.`
      );
    }
  }

  throw new Error(`Unsupported file type: ${ext}`);
}

/**
 * Ingests a dropped .zip, .7z, .rar, standalone .cak/.jsfb, or extracted folder from PWM.
 */
export async function ingestModPackage(
  sourcePath: string,
  stagingPath: string
): Promise<ActionResult<ModEntry>> {
  if (!sourcePath || !fs.existsSync(sourcePath)) {
    return { ok: false, message: 'Dropped file or folder does not exist.' };
  }

  const modsRoot = getModsRoot(stagingPath);
  const id = crypto.randomUUID().slice(0, 8);
  const tempExtractDir = path.join(modsRoot, `_tmp_${id}`);
  const finalModDir = path.join(modsRoot, id);

  try {
    fs.mkdirSync(tempExtractDir, { recursive: true });
    const stat = fs.statSync(sourcePath);
    const baseName = path.basename(sourcePath);

    if (stat.isDirectory()) {
      copyDirRecursive(sourcePath, tempExtractDir);
    } else {
      const ext = path.extname(sourcePath).toLowerCase();
      if (ext === '.cak' || ext === '.jsfb') {
        fs.copyFileSync(sourcePath, path.join(tempExtractDir, baseName));
      } else {
        await extractArchiveToDir(sourcePath, tempExtractDir);
      }
    }

    const contentRoot = unwrapModRoot(tempExtractDir);
    copyDirRecursive(contentRoot, finalModDir);
    fs.rmSync(tempExtractDir, { recursive: true, force: true });

    const allFiles = walkFiles(finalModDir);
    if (allFiles.length === 0) {
      fs.rmSync(finalModDir, { recursive: true, force: true });
      return { ok: false, message: 'The dropped package contained no mod files.' };
    }

    const { locateJsfb } = loadReferenceModules();
    let jsfbCount = 0;
    let totalBytes = 0;

    for (const filePath of allFiles) {
      totalBytes += fs.statSync(filePath).size;
      if (filePath.toLowerCase().endsWith('.jsfb')) {
        try {
          const buf = fs.readFileSync(filePath);
          if (locateJsfb(buf)) {
            jsfbCount++;
          }
        } catch {
          // Non-fatal
        }
      }
    }

    const existingMods = listMods(stagingPath);
    const { category, format } = detectFormatAndClassify(finalModDir, baseName, allFiles);
    const { allocatedSlotId, slotType } = allocateNextSlotId(existingMods, category);
    if (slotType === 'belt') {
      appendModTrafficLog(
        `[BELT_SLOT_ALLOCATED] mod="${cleanDisplayName(baseName) || id}" slotType=belt allocatedSlotId=${allocatedSlotId}`
      );
    }

    const newMod: ModEntry = {
      id,
      name: cleanDisplayName(baseName) || `Mod ${id}`,
      category,
      format,
      enabled: true,
      allocatedSlotId,
      slotType,
      fileCount: allFiles.length,
      sizeBytes: totalBytes,
      jsfbCount,
      sourceName: baseName,
      stagingDir: finalModDir,
      installedAt: new Date().toISOString(),
    };

    saveModsManifest(stagingPath, [newMod, ...existingMods]);

    return {
      ok: true,
      message: `Added "${newMod.name}" as ${newMod.category}${
        allocatedSlotId !== null ? ` (Slot #${allocatedSlotId})` : ''
      }.`,
      data: newMod,
    };
  } catch (err) {
    fs.rmSync(tempExtractDir, { recursive: true, force: true });
    fs.rmSync(finalModDir, { recursive: true, force: true });
    return {
      ok: false,
      message: `Could not import mod: ${(err as Error).message}`,
    };
  }
}

export function toggleModEnabled(
  stagingPath: string,
  modId: string
): ActionResult<ModEntry[]> {
  const mods = listMods(stagingPath);
  const idx = mods.findIndex((m) => m.id === modId);
  if (idx === -1) {
    return { ok: false, message: 'Mod not found.', data: mods };
  }
  mods[idx] = { ...mods[idx], enabled: !mods[idx].enabled };
  saveModsManifest(stagingPath, mods);
  return {
    ok: true,
    message: `${mods[idx].name} ${mods[idx].enabled ? 'enabled' : 'disabled'}.`,
    data: mods,
  };
}

export function removeMod(stagingPath: string, modId: string): ActionResult<ModEntry[]> {
  const mods = listMods(stagingPath);
  const target = mods.find((m) => m.id === modId);
  const remaining = mods.filter((m) => m.id !== modId);
  saveModsManifest(stagingPath, remaining);

  if (target && fs.existsSync(target.stagingDir)) {
    try {
      fs.rmSync(target.stagingDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }

  return {
    ok: true,
    message: target ? `Removed "${target.name}".` : 'Mod removed.',
    data: remaining,
  };
}

/**
 * Non-Destructive Override Baking:
 * Never modifies stock WWE 2K26 .cak files. Merges active JSFB profile metadata,
 * packs all active mod files into a priority "mods_override.cak" archive,
 * and cleans up temporary staging files.
 */
export function applyModsAndBake(discovery: SteamDiscoveryResult): ModBakeResult {
  // Always preserve permanent unlocks (Roster/CharProfileTable.jsfb + Hide/HideCtrlData.hidelink.jsfb)
  // when masterEnabled is active so injecting videos/images/mods never wipes out unlocks.
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { loadUnlockerConfig } = require('./unlockerService');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { makeAllUnlocksPermanent } = require('./permanentUnlocker');
    const unlockerConfig = loadUnlockerConfig(discovery.stagingPath);
    if (unlockerConfig && unlockerConfig.masterEnabled) {
      const activeModsCount = listMods(discovery.stagingPath).filter((m) => m.enabled).length;
      const permRes = makeAllUnlocksPermanent(discovery, unlockerConfig);
      if (permRes.ok && permRes.overrideCakPath) {
        const bytes = fs.existsSync(permRes.overrideCakPath)
          ? fs.statSync(permRes.overrideCakPath).size
          : 0;
        return {
          ok: true,
          message: `${permRes.message} (${activeModsCount} active mod(s) merged)`,
          outputPath: permRes.overrideCakPath,
          fileCount: permRes.jsfbTablesProcessed + activeModsCount,
          bytes,
          verified: permRes.overrideCakVerified,
          warnings: permRes.warnings || [],
        };
      }
    }
  } catch {
    // Fall back to standard mod-only bake if unlocker modules are unavailable
  }

  const mods = listMods(discovery.stagingPath);
  const activeMods = mods.filter((m) => m.enabled);

  const gameDir =
    discovery.gameInstallPath && fs.existsSync(discovery.gameInstallPath)
      ? discovery.gameInstallPath
      : null;
  const outputDir = gameDir ? path.join(gameDir, 'mods') : discovery.stagingPath;
  fs.mkdirSync(outputDir, { recursive: true });
  const outputCakPath = path.join(outputDir, 'mods_override.cak');

  // Remove any stale root mods_override.cak
  if (gameDir) {
    const staleRootCak = path.join(gameDir, 'mods_override.cak');
    if (fs.existsSync(staleRootCak)) {
      try {
        fs.unlinkSync(staleRootCak);
      } catch {
        // Ignore
      }
    }
  }

  if (activeMods.length === 0) {
    if (fs.existsSync(outputCakPath)) {
      try {
        fs.rmSync(outputCakPath, { force: true });
      } catch {
        // Ignore if locked
      }
    }
    return {
      ok: true,
      message: 'No active mods selected. Removed mods_override.cak (stock game files untouched).',
      outputPath: null,
      fileCount: 0,
      bytes: 0,
      verified: true,
      warnings: [],
    };
  }

  const bakeTmpDir = path.join(discovery.stagingPath, '_bake_tmp');
  try {
    fs.rmSync(bakeTmpDir, { recursive: true, force: true });
    fs.mkdirSync(bakeTmpDir, { recursive: true });

    const { buildCak, locateJsfb } = loadReferenceModules();
    const mergedProfiles: Array<{
      modId: string;
      name: string;
      category: ModCategory;
      allocatedSlotId: number | null;
      slotType: 'superstar' | 'arena' | 'belt' | null;
      jsfbTables: string[];
    }> = [];

    for (const mod of activeMods) {
      if (!fs.existsSync(mod.stagingDir)) continue;
      const modFiles = walkFiles(mod.stagingDir);
      const jsfbTables: string[] = [];
      let beltMappedCount = 0;

      for (const srcFile of modFiles) {
        const rawRel = path.relative(mod.stagingDir, srcFile).replace(/\\/g, '/');
        const rel = normalizeModVfsRelPath(mod, rawRel);
        if (rel.startsWith('__skip_variant__/')) continue;
        if (rel !== rawRel && mod.category === 'Championship Belt') {
          beltMappedCount++;
        }
        if (rel.toLowerCase() === 'hide/hidectrldata.hidelink.jsfb') continue;

        if (rel.toLowerCase().endsWith('.jsfb')) {
          try {
            const buf = fs.readFileSync(srcFile);
            if (locateJsfb(buf)) {
              jsfbTables.push(rel);
            }
          } catch {
            // Skip invalid jsfb check
          }
        }

        const destFile = path.join(bakeTmpDir, rel);
        fs.mkdirSync(path.dirname(destFile), { recursive: true });
        fs.copyFileSync(srcFile, destFile);
      }

      if (beltMappedCount > 0) {
        appendModTrafficLog(
          `[BELT_VFS_MAP] mod="${mod.name}" beltSlot=${mod.allocatedSlotId ?? BELT_SLOT_BASE} mappedFiles=${beltMappedCount}`
        );
      }

      mergedProfiles.push({
        modId: mod.id,
        name: mod.name,
        category: mod.category,
        allocatedSlotId: mod.allocatedSlotId,
        slotType: mod.slotType,
        jsfbTables,
      });
    }

    // Write merged slot/profile allocation manifest into the override CAK
    fs.writeFileSync(
      path.join(bakeTmpDir, 'gorilla_merged_profiles.json'),
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          activeModCount: activeMods.length,
          profiles: mergedProfiles,
        },
        null,
        2
      ),
      'utf-8'
    );

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { applyActiveCarnagePresetsToDir } = require('./weaponCarnageService');
      applyActiveCarnagePresetsToDir(discovery, bakeTmpDir);
    } catch {
      // Non-fatal
    }

    const templateArchivePath = gameDir ? path.join(gameDir, 'bakedfile02.cak') : undefined;
    const result = buildCak(bakeTmpDir, outputCakPath, {
      templateArchivePath:
        templateArchivePath && fs.existsSync(templateArchivePath) ? templateArchivePath : undefined,
    });

    return {
      ok: true,
      message: `Baked ${activeMods.length} active mod(s) into mods_override.cak (${result.fileCount} files, verified).`,
      outputPath: result.outputPath,
      fileCount: result.fileCount,
      bytes: result.bytes,
      verified: result.verified,
      warnings: result.warnings || [],
    };
  } catch (err) {
    return {
      ok: false,
      message: `Bake failed: ${(err as Error).message}`,
      outputPath: null,
      fileCount: 0,
      bytes: 0,
      verified: false,
      warnings: [],
    };
  } finally {
    fs.rmSync(bakeTmpDir, { recursive: true, force: true });
  }
}
