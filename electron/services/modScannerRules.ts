export type ScannerVerdict = 'compatible' | 'fixable' | 'incompatible';
export type FindingSeverity = 'error' | 'warning' | 'info';
export type ModSourceFormat = 'zip' | '7z' | 'rar' | 'folder' | 'cak' | 'unknown';

export interface ScanInputEntry {
  relativePath: string;
  size: number;
  magicHex?: string;
  isSymlink?: boolean;
  encrypted?: boolean;
}

export interface ModFinding {
  severity: FindingSeverity;
  code: string;
  message: string;
  affectedPaths: string[];
  suggestedAction: string;
}

export interface ModScanReport {
  targetPath: string;
  targetName: string;
  verdict: ScannerVerdict;
  verdictLabel: string;
  confidenceNote: string;
  detectedRoot: string | null;
  format: ModSourceFormat;
  sha256: string | null;
  counts: {
    totalFiles: number;
    totalBytes: number;
    errors: number;
    warnings: number;
  };
  findings: ModFinding[];
  quarantineCandidates: string[];
  sharedTablePaths: string[];
  scannedAt: string;
}

export interface ClassifyOptions {
  targetPath: string;
  targetName: string;
  format: ModSourceFormat;
  sha256: string | null;
  entries: ScanInputEntry[];
  readError?: string | null;
  sevenZipMissing?: boolean;
}

export const PRE_FLIGHT_CONFIDENCE_NOTE =
  'Pre-flight check only — confirms structure and conflicts, not live in-game stability.';

const RECOGNIZED_ROOTS = new Set([
  'characters',
  'movies',
  'sound',
  'ui',
  'roster',
  'cas',
  'orion',
  'arena',
  'mods',
  'props',
  'environment',
  'movedata',
  'global',
  'matchmake',
  'sharedgameplay',
  'hide',
  'logo',
  'sdb',
]);

const MOUNTABLE_ASSET_EXT = /\.(cak|bk2|bik|dds|wem|pck|mcd|jmtl|tdb|jsfb|adefs|sdb|hkt|mskinfo)$/i;
const SAFE_ISOLATED_EXT = /\.(bk2|bik|dds|wem|pck|mcd|jmtl|tdb|hkt|mskinfo)$/i;
const FOREIGN_EXEC_EXT = /\.(dll|exe|bat|cmd|ps1|asi|ftrib|dlp)$/i;
const RAW_MEDIA_EXT = /\.(png|jpe?g|webp|bmp|tga|mp3|wav|flac|ogg|mp4|mkv|mov|avi|webm)$/i;
const SHARED_TABLE_EXT = /\.(jsfb|adefs)$/i;
const SHARED_TABLE_ROOTS = new Set(['roster', 'cas', 'orion', 'hide', 'matchmake', 'global']);

function isUnsafePath(rawPath: string): boolean {
  const norm = rawPath.replace(/\\/g, '/');
  if (norm.startsWith('/') || /^[a-zA-Z]:/.test(norm)) return true;
  const segments = norm.split('/');
  return segments.some((s) => s === '..');
}

function isRecognizedRootSegment(seg: string): boolean {
  const lower = seg.toLowerCase();
  if (RECOGNIZED_ROOTS.has(lower)) return true;
  if (/^bakedfile\d*\.cak$/i.test(lower) || lower === 'mods_override.cak') return true;
  return false;
}

/**
 * Pure, side-effect-free classifier for mod archives, folders, and .cak files.
 */
export function classifyModEntries(opts: ClassifyOptions): ModScanReport {
  const findings: ModFinding[] = [];
  const quarantineSet = new Set<string>();
  const sharedTableSet = new Set<string>();

  const verdictLabelFor = (v: ScannerVerdict): string => {
    if (v === 'compatible') return 'Compatible (Pre-Flight)';
    if (v === 'fixable') return 'Fixable / Review';
    return 'Non-Compatible';
  };

  const makeReport = (
    verdict: ScannerVerdict,
    detectedRoot: string | null,
    totalFiles: number,
    totalBytes: number
  ): ModScanReport => ({
    targetPath: opts.targetPath,
    targetName: opts.targetName,
    verdict,
    verdictLabel: verdictLabelFor(verdict),
    confidenceNote: PRE_FLIGHT_CONFIDENCE_NOTE,
    detectedRoot,
    format: opts.format,
    sha256: opts.sha256,
    counts: {
      totalFiles,
      totalBytes,
      errors: findings.filter((f) => f.severity === 'error').length,
      warnings: findings.filter((f) => f.severity === 'warning').length,
    },
    findings,
    quarantineCandidates: Array.from(quarantineSet).sort(),
    sharedTablePaths: Array.from(sharedTableSet).sort(),
    scannedAt: new Date().toISOString(),
  });

  if (opts.readError) {
    findings.push({
      severity: 'error',
      code: 'CORRUPT_ARCHIVE',
      message: `Archive or input could not be read: ${opts.readError}`,
      affectedPaths: [opts.targetName],
      suggestedAction: 'Re-download or re-export the mod package and verify it opens cleanly.',
    });
    return makeReport('incompatible', null, 0, 0);
  }

  if (opts.sevenZipMissing) {
    findings.push({
      severity: 'warning',
      code: 'SEVEN_ZIP_MISSING',
      message: `Cannot inspect .${opts.format} archive because 7-Zip (7z.exe) was not detected on this PC.`,
      affectedPaths: [opts.targetName],
      suggestedAction: 'Install 7-Zip (C:\\Program Files\\7-Zip\\7z.exe) or extract to a folder/.zip and re-scan.',
    });
    return makeReport('fixable', null, 0, 0);
  }

  const totalFiles = opts.entries.length;
  const totalBytes = opts.entries.reduce((acc, e) => acc + Math.max(0, e.size), 0);

  if (totalFiles === 0 || totalBytes === 0) {
    findings.push({
      severity: 'error',
      code: 'EMPTY_PACKAGE',
      message: 'Package contains zero non-empty files.',
      affectedPaths: [opts.targetName],
      suggestedAction: 'Verify the archive or folder actually contains mod assets.',
    });
    return makeReport('incompatible', null, totalFiles, totalBytes);
  }

  // 1. Unsafe paths / Zip Slip / symlinks
  const unsafePaths: string[] = [];
  const encryptedPaths: string[] = [];
  const pacPaths: string[] = [];
  const mountableAssets: string[] = [];
  const safeAssets: string[] = [];
  const foreignExecs: string[] = [];
  const rawMedia: string[] = [];
  const cakFiles: string[] = [];
  const wrapperPrefixes = new Set<string>();
  let hasRootLevelRecognized = false;

  for (const entry of opts.entries) {
    const norm = entry.relativePath.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!norm) continue;

    if (entry.isSymlink || isUnsafePath(norm)) {
      unsafePaths.push(norm);
    }
    if (entry.encrypted) {
      encryptedPaths.push(norm);
    }

    const parts = norm.split('/').filter(Boolean);
    if (parts.length > 0) {
      if (isRecognizedRootSegment(parts[0])) {
        hasRootLevelRecognized = true;
      } else {
        for (let i = 1; i < parts.length; i++) {
          if (isRecognizedRootSegment(parts[i])) {
            wrapperPrefixes.add(parts.slice(0, i).join('/') + '/');
            break;
          }
        }
      }
    }

    const lower = norm.toLowerCase();
    if (/\.pac$/i.test(lower) || lower.startsWith('pac/') || lower.includes('/pac/')) {
      pacPaths.push(norm);
    }
    if (MOUNTABLE_ASSET_EXT.test(lower)) {
      mountableAssets.push(norm);
    }
    if (SAFE_ISOLATED_EXT.test(lower)) {
      safeAssets.push(norm);
    }
    if (/\.cak$/i.test(lower)) {
      cakFiles.push(norm);
    }
    if (
      FOREIGN_EXEC_EXT.test(lower) ||
      /(^|\/)(dinput8\.dll|plugins\/)/i.test(lower)
    ) {
      foreignExecs.push(norm);
      quarantineSet.add(norm);
    }
    if (RAW_MEDIA_EXT.test(lower)) {
      rawMedia.push(norm);
    }
    if (
      SHARED_TABLE_EXT.test(lower) ||
      parts.some((seg) => SHARED_TABLE_ROOTS.has(seg.toLowerCase()))
    ) {
      if (!/\.cak$/i.test(lower)) {
        sharedTableSet.add(norm);
      }
    }
  }

  const detectedRoot =
    !hasRootLevelRecognized && wrapperPrefixes.size === 1
      ? Array.from(wrapperPrefixes)[0]
      : hasRootLevelRecognized
      ? '/'
      : null;

  if (unsafePaths.length > 0) {
    findings.push({
      severity: 'error',
      code: 'ZIP_SLIP_OR_UNSAFE_PATH',
      message: `Unsafe path traversal or symlink detected (${unsafePaths.length} entry/entries).`,
      affectedPaths: unsafePaths.slice(0, 15),
      suggestedAction: 'Do not extract or stage this archive; repackage with relative paths only.',
    });
  }

  if (pacPaths.length > 0) {
    findings.push({
      severity: 'error',
      code: 'LEGACY_PAC_2K19_2K25',
      message: `Legacy WWE 2K19–2K25 .pac asset/layout detected (${pacPaths.length} file(s)).`,
      affectedPaths: pacPaths.slice(0, 15),
      suggestedAction: 'WWE 2K26 uses .cak archives and v47 .mcd/.jsfb assets; legacy .pac mods are incompatible.',
    });
  }

  if (foreignExecs.length > 0 && mountableAssets.length === 0) {
    findings.push({
      severity: 'error',
      code: 'COMPILED_LOADER_ONLY',
      message:
        'Package contains compiled loader/plugin binaries (.dll/.exe/.dlp/.ftrib) with no mountable game assets.',
      affectedPaths: foreignExecs.slice(0, 15),
      suggestedAction:
        'External loaders/plugins (such as Tribute 26 or CakeHook DLLs) cannot be baked into mods_override.cak.',
    });
  }

  if (encryptedPaths.length > 0) {
    findings.push({
      severity: 'warning',
      code: 'ENCRYPTED_ARCHIVE',
      message: `Password-protected / encrypted entries detected (${encryptedPaths.length} file(s)).`,
      affectedPaths: encryptedPaths.slice(0, 15),
      suggestedAction: 'Decrypt or extract the archive manually before staging.',
    });
  }

  if (!hasRootLevelRecognized && wrapperPrefixes.size > 0) {
    findings.push({
      severity: 'warning',
      code: 'EXTRA_WRAPPER_FOLDER',
      message: `Game assets are nested inside extra wrapper folder(s): ${Array.from(wrapperPrefixes).slice(0, 3).join(', ')}`,
      affectedPaths: Array.from(wrapperPrefixes).slice(0, 10),
      suggestedAction: 'Auto-unwrap the inner game root folder before staging into mods_override.cak.',
    });
  }

  if (foreignExecs.length > 0 && mountableAssets.length > 0) {
    findings.push({
      severity: 'warning',
      code: 'FOREIGN_LOADER_OR_EXE',
      message: `Bundled executable/loader files found alongside assets (${foreignExecs.length} file(s)).`,
      affectedPaths: foreignExecs.slice(0, 15),
      suggestedAction: 'Quarantine bundled .dll/.exe/.ftrib/Plugins files and stage only the game assets.',
    });
  }

  if (rawMedia.length > 0) {
    findings.push({
      severity: 'warning',
      code: 'RAW_UNCONVERTED_MEDIA',
      message: `Raw unconverted media files detected (${rawMedia.length} file(s), e.g. PNG/MP3/MP4).`,
      affectedPaths: rawMedia.slice(0, 15),
      suggestedAction: 'Convert raw images to .dds (Images & AI Face) or audio/video to .wem/.bk2 (Music & Video).',
    });
  }

  if (sharedTableSet.size > 0) {
    findings.push({
      severity: 'warning',
      code: 'SHARED_TABLE_OVERLAP',
      message: `Shared game table files (.jsfb / roster / cas / orion) detected (${sharedTableSet.size} file(s)).`,
      affectedPaths: Array.from(sharedTableSet).slice(0, 15),
      suggestedAction: 'Review before baking to avoid overwriting mods_override.cak or another mod’s table edits.',
    });
  }

  if (cakFiles.length > 0) {
    findings.push({
      severity: 'warning',
      code: 'CAK_SLICE2_PEEK_NEEDED',
      message: `Contains ${cakFiles.length} .cak archive(s); deep FDIR/JSFB table inspection is queued for Slice 2.`,
      affectedPaths: cakFiles.slice(0, 10),
      suggestedAction: 'Inspect internal .cak entries before merging with mods_override.cak.',
    });
  }

  const hasErrors = findings.some((f) => f.severity === 'error');
  const hasWarnings = findings.some((f) => f.severity === 'warning');

  if (hasErrors) {
    return makeReport('incompatible', detectedRoot, totalFiles, totalBytes);
  }
  if (hasWarnings) {
    return makeReport('fixable', detectedRoot, totalFiles, totalBytes);
  }

  if (safeAssets.length > 0 || mountableAssets.length > 0) {
    findings.push({
      severity: 'info',
      code: 'SAFE_ISOLATED_ASSETS',
      message: `Clean package structure with ${mountableAssets.length} mountable asset(s) and no detected conflicts.`,
      affectedPaths: mountableAssets.slice(0, 10),
      suggestedAction: 'Ready for pre-flight staging; verify in-game during an isolated offline Exhibition match.',
    });
  } else {
    findings.push({
      severity: 'warning',
      code: 'UNRECOGNIZED_ASSETS',
      message: 'No recognized WWE 2K26 asset extensions or folder roots were found.',
      affectedPaths: opts.entries.slice(0, 10).map((e) => e.relativePath),
      suggestedAction: 'Verify this package is intended for WWE 2K26.',
    });
    return makeReport('fixable', detectedRoot, totalFiles, totalBytes);
  }

  return makeReport('compatible', detectedRoot, totalFiles, totalBytes);
}
