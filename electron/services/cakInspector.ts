import * as fs from 'fs';
import * as path from 'path';
import {
  CakInspectionSummary,
  ModFinding,
} from './modScannerRules';

export interface CakVirtualFileEntry {
  name: string;
  expandedSize: number;
  storedSize: number;
  extractable: boolean;
  externalPayload?: boolean;
  nameResolved: boolean;
  hash?: string | number | bigint;
}

export interface CakSessionLike {
  archiveName: string;
  archiveSize: number;
  keyRecovered?: boolean;
  warnings?: string[];
  files: CakVirtualFileEntry[];
}

export function resolveCakReaderPath(): string | null {
  const candidates = [
    process.resourcesPath
      ? path.join(process.resourcesPath, 'reference-schemas', 'cak-foundry', 'electron', 'cak-reader.js')
      : '',
    path.join(process.cwd(), 'reference-schemas', 'cak-foundry', 'electron', 'cak-reader.js'),
    path.resolve(__dirname, '..', '..', 'reference-schemas', 'cak-foundry', 'electron', 'cak-reader.js'),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

const SHARED_TABLE_PATTERN = /(^|\/)(roster|cas|orion|hide|matchmake|global)\/|\.(jsfb|adefs)$/i;

/**
 * Pure analyzer over a parsed CAK session (testable without disk I/O).
 */
export function analyzeCakSession(session: CakSessionLike): {
  summary: CakInspectionSummary;
  findings: ModFinding[];
  virtualPaths: string[];
} {
  const findings: ModFinding[] = [];
  const seenLower = new Set<string>();
  const duplicatePaths: string[] = [];
  const zeroByteEntries: string[] = [];
  const sharedTables: string[] = [];
  const virtualPaths: string[] = [];

  let resolvedCount = 0;
  let unresolvedCount = 0;
  let hasTexturesTdb = false;

  for (const f of session.files) {
    const norm = (f.name || '').replace(/\\/g, '/');
    if (f.nameResolved) resolvedCount++;
    else unresolvedCount++;

    if (norm) {
      virtualPaths.push(norm);
      const lower = norm.toLowerCase();
      if (seenLower.has(lower)) duplicatePaths.push(norm);
      else seenLower.add(lower);

      if (lower.endsWith('_textures.tdb') || lower === 'textures.tdb') {
        hasTexturesTdb = true;
      }
      if (SHARED_TABLE_PATTERN.test(lower)) {
        sharedTables.push(norm);
      }
    }

    if ((f.extractable || f.externalPayload) && f.expandedSize === 0) {
      zeroByteEntries.push(norm || '(unnamed)');
    }
  }

  if (session.keyRecovered) {
    findings.push({
      severity: 'warning',
      code: 'CAK_FILENAME_KEY_MISMATCH',
      message: `${session.archiveName} required FDIR key recovery (filename may have been renamed from its original FDIR v9.9 name).`,
      affectedPaths: [session.archiveName],
      suggestedAction: 'Preserve the original .cak filename; WWE 2K26 derives FDIR v9.9 keys from the archive filename.',
    });
  }

  if (duplicatePaths.length > 0) {
    findings.push({
      severity: 'warning',
      code: 'CAK_DUPLICATE_INTERNAL_PATHS',
      message: `${session.archiveName} contains ${duplicatePaths.length} duplicate internal virtual path(s).`,
      affectedPaths: duplicatePaths.slice(0, 10),
      suggestedAction: 'Inspect internal entries before baking or mounting.',
    });
  }

  if (zeroByteEntries.length > 0) {
    findings.push({
      severity: 'warning',
      code: 'CAK_ZERO_BYTE_ENTRIES',
      message: `${session.archiveName} contains ${zeroByteEntries.length} zero-byte extractable entry/entries.`,
      affectedPaths: zeroByteEntries.slice(0, 10),
      suggestedAction: 'Verify the archive was not truncated during export.',
    });
  }

  if (hasTexturesTdb) {
    findings.push({
      severity: 'warning',
      code: 'CAK_TEXTURES_TDB_PRESENT',
      message: `${session.archiveName} includes _textures.tdb, which can conflict if another active .cak also overrides texture registries.`,
      affectedPaths: [session.archiveName],
      suggestedAction: 'Ensure no other active .cak in mods\\ modifies the same _textures.tdb provider.',
    });
  }

  if (session.warnings && session.warnings.length > 0) {
    findings.push({
      severity: 'info',
      code: 'CAK_FDIR_NOTES',
      message: `${session.archiveName}: ${session.warnings.join(' | ')}`,
      affectedPaths: [session.archiveName],
      suggestedAction: 'Review FDIR notes if assets fail to mount.',
    });
  }

  const summary: CakInspectionSummary = {
    archiveName: session.archiveName,
    archiveSize: session.archiveSize,
    entryCount: session.files.length,
    resolvedCount,
    unresolvedCount,
    hasTexturesTdb,
    duplicatePaths: duplicatePaths.slice(0, 20),
    zeroByteEntries: zeroByteEntries.slice(0, 20),
    keyRecovered: Boolean(session.keyRecovered),
    warnings: session.warnings ?? [],
    sharedTables: sharedTables.slice(0, 30),
    sampleVirtualPaths: virtualPaths.slice(0, 25),
  };

  return { summary, findings, virtualPaths };
}

/**
 * Opens a .cak archive strictly read-only via cak-reader.js without extracting multi-GB payloads.
 */
export function inspectCakFileReadOnly(
  cakPath: string,
  dictionary: Record<string, string> = {}
): {
  summary: CakInspectionSummary | null;
  findings: ModFinding[];
  virtualPaths: string[];
  hashes: Array<{ hash: string; virtualPath: string }>;
} {
  const readerPath = resolveCakReaderPath();
  if (!readerPath) {
    return {
      summary: null,
      findings: [
        {
          severity: 'warning',
          code: 'CAK_READER_MISSING',
          message: `Cannot deep-inspect ${path.basename(cakPath)}: cak-reader.js helper was not found.`,
          affectedPaths: [path.basename(cakPath)],
          suggestedAction: 'Ensure reference-schemas/cak-foundry/electron/cak-reader.js is available.',
        },
      ],
      virtualPaths: [],
      hashes: [],
    };
  }

  try {
    const cakReader = require(readerPath) as {
      openArchive: (p: string, dict?: Record<string, string>) => CakSessionLike;
    };
    const session = cakReader.openArchive(cakPath, dictionary);
    const analyzed = analyzeCakSession(session);
    const hashes: Array<{ hash: string; virtualPath: string }> = [];
    for (const f of session.files) {
      if (f.hash !== undefined && f.name) {
        hashes.push({ hash: String(f.hash), virtualPath: f.name.replace(/\\/g, '/') });
      }
    }
    return { ...analyzed, hashes };
  } catch (err) {
    return {
      summary: null,
      findings: [
        {
          severity: 'warning',
          code: 'CAK_FDIR_PARSE_ERROR',
          message: `Failed to parse .cak FDIR (${path.basename(cakPath)}): ${(err as Error).message}`,
          affectedPaths: [path.basename(cakPath)],
          suggestedAction: 'Verify the .cak file is a valid WWE 2K26 FDIR v9.9 archive.',
        },
      ],
      virtualPaths: [],
      hashes: [],
    };
  }
}
