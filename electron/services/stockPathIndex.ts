import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { resolveCakReaderPath } from './cakInspector';
import { ModFinding } from './modScannerRules';

export interface StockIndexCache {
  version: number;
  buildId: string | null;
  builtAt: string;
  archiveCount: number;
  indexedPathsCount: number;
  indexedHashesCount: number;
  /** Map from 64-bit FNV-1a hash string -> origin archive (e.g. bakedfile01.cak) */
  hashes: Record<string, string>;
  /** Lowercased resolved virtual paths -> origin archive */
  paths: Record<string, string>;
}

export interface StockIndexStatus {
  exists: boolean;
  cachePath: string;
  buildId: string | null;
  indexedPathsCount: number;
  indexedHashesCount: number;
  archiveCount: number;
  builtAt: string | null;
}

export function getStockIndexPath(): string {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'gorilla-studio', 'cache', 'stock-index-27225470.json');
}

export function loadStockPathIndex(): StockIndexCache | null {
  const p = getStockIndexPath();
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8')) as StockIndexCache;
  } catch {
    return null;
  }
}

export function getStockIndexStatus(): StockIndexStatus {
  const cachePath = getStockIndexPath();
  const cached = loadStockPathIndex();
  if (!cached) {
    return {
      exists: false,
      cachePath,
      buildId: null,
      indexedPathsCount: 0,
      indexedHashesCount: 0,
      archiveCount: 0,
      builtAt: null,
    };
  }
  return {
    exists: true,
    cachePath,
    buildId: cached.buildId,
    indexedPathsCount: cached.indexedPathsCount,
    indexedHashesCount: cached.indexedHashesCount,
    archiveCount: cached.archiveCount,
    builtAt: cached.builtAt,
  };
}

/**
 * Lazily builds a lightweight stock Build 27225470 path/hash cache from <GameDir>\bakedfile*.cak
 * strictly read-only (skips rs.cak and <GameDir>\mods\).
 */
export function buildStockPathIndex(
  gameDir: string | null,
  buildId: string | null = '27225470'
): StockIndexStatus {
  if (!gameDir || !fs.existsSync(gameDir)) {
    throw new Error('WWE 2K26 game folder is not configured.');
  }
  const readerPath = resolveCakReaderPath();
  if (!readerPath) {
    throw new Error('cak-reader.js helper was not found.');
  }

  const cakReader = require(readerPath) as {
    openArchive: (p: string, dict?: Record<string, string>) => {
      archiveName: string;
      files: Array<{ name: string; nameResolved: boolean; hash?: string | number | bigint }>;
    };
  };

  const hashes: Record<string, string> = {};
  const paths: Record<string, string> = {};
  let archiveCount = 0;

  const entries = fs.readdirSync(gameDir, { withFileTypes: true });
  const bakedCaks = entries
    .filter(
      (e) =>
        e.isFile() &&
        /^bakedfile\d+\.cak$/i.test(e.name) &&
        !/^rs\.cak$/i.test(e.name)
    )
    .map((e) => e.name)
    .sort();

  for (const name of bakedCaks) {
    const full = path.join(gameDir, name);
    try {
      const session = cakReader.openArchive(full, {});
      archiveCount++;
      for (const f of session.files) {
        if (f.hash !== undefined) {
          hashes[String(f.hash)] = name;
        }
        if (f.nameResolved && f.name) {
          paths[f.name.replace(/\\/g, '/').toLowerCase()] = name;
        }
      }
    } catch {
      // Skip unreadable archive without blocking others
    }
  }

  const cache: StockIndexCache = {
    version: 1,
    buildId,
    builtAt: new Date().toISOString(),
    archiveCount,
    indexedPathsCount: Object.keys(paths).length,
    indexedHashesCount: Object.keys(hashes).length,
    hashes,
    paths,
  };

  const outPath = getStockIndexPath();
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(cache), 'utf8');

  return getStockIndexStatus();
}

/**
 * Pure conflict evaluator against cached stock index and active/staged mod virtual paths.
 */
export function evaluateStockAndModConflicts(opts: {
  virtualPaths: string[];
  targetArchiveName: string;
  hasTexturesTdb: boolean;
  stockIndex: StockIndexCache | null;
  modsOverridePaths?: Set<string>;
  otherModArchives?: Array<{ archiveName: string; virtualPaths: Set<string>; hasTexturesTdb: boolean }>;
}): ModFinding[] {
  const findings: ModFinding[] = [];

  if (!opts.stockIndex) {
    findings.push({
      severity: 'info',
      code: 'INDEX_NOT_BUILT',
      message: 'Stock Build 27225470 path index has not been built yet (optional).',
      affectedPaths: [],
      suggestedAction: 'Click "Build Stock Index" on the Mods page to cross-check virtual paths against stock bakedfile*.cak.',
    });
  } else {
    const unknownPaths: string[] = [];
    for (const vp of opts.virtualPaths) {
      const lower = vp.replace(/\\/g, '/').toLowerCase();
      if (lower.startsWith('unresolved/')) continue;
      if (!opts.stockIndex.paths[lower]) {
        unknownPaths.push(vp);
      }
    }
    if (unknownPaths.length > 0 && opts.stockIndex.indexedPathsCount > 0) {
      findings.push({
        severity: 'info',
        code: 'UNKNOWN_VIRTUAL_PATH',
        message: `${unknownPaths.length} virtual path(s) do not match stock Build ${opts.stockIndex.buildId ?? '27225470'} paths (new custom slot or stale 2K24/2K25 path).`,
        affectedPaths: unknownPaths.slice(0, 12),
        suggestedAction: 'Confirm custom slot IDs are valid for WWE 2K26.',
      });
    }
  }

  if (opts.modsOverridePaths && opts.modsOverridePaths.size > 0) {
    const overlaps = opts.virtualPaths.filter((vp) =>
      opts.modsOverridePaths!.has(vp.replace(/\\/g, '/').toLowerCase())
    );
    if (overlaps.length > 0) {
      findings.push({
        severity: 'warning',
        code: 'CONFLICTS_WITH_MODS_OVERRIDE',
        message: `${opts.targetArchiveName} overlaps ${overlaps.length} path(s) already inside Gorilla's mods_override.cak.`,
        affectedPaths: overlaps.slice(0, 12),
        suggestedAction: 'Avoid mounting duplicate providers for the same virtual paths.',
      });
    }
  }

  if (opts.otherModArchives) {
    for (const other of opts.otherModArchives) {
      if (other.archiveName.toLowerCase() === opts.targetArchiveName.toLowerCase()) continue;
      const dupes = opts.virtualPaths.filter((vp) =>
        other.virtualPaths.has(vp.replace(/\\/g, '/').toLowerCase())
      );
      if (dupes.length > 0) {
        findings.push({
          severity: 'warning',
          code: 'CONFLICTS_WITH_STAGED_MOD',
          message: `Duplicate virtual path conflict between ${opts.targetArchiveName} and ${other.archiveName} (${dupes.length} path(s)).`,
          affectedPaths: dupes.slice(0, 12),
          suggestedAction: 'Disable one of the two conflicting mods to prevent single-provider mount collisions.',
        });
      }
      if (opts.hasTexturesTdb && other.hasTexturesTdb) {
        findings.push({
          severity: 'warning',
          code: 'CONFLICTS_WITH_STAGED_MOD',
          message: `Both ${opts.targetArchiveName} and ${other.archiveName} contain _textures.tdb.`,
          affectedPaths: [opts.targetArchiveName, other.archiveName],
          suggestedAction: 'Only keep one _textures.tdb provider active at a time.',
        });
      }
    }
  }

  return findings;
}
