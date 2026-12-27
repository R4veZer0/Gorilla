export type ScannerVerdict = 'compatible' | 'fixable' | 'incompatible';
export type FindingSeverity = 'error' | 'warning' | 'info';
export type ModSourceFormat = 'zip' | '7z' | 'rar' | 'folder' | 'cak' | 'unknown';

export interface ScanInputEntry {
  relativePath: string;
  size: number;
  magicHex?: string;
  isSymlink?: boolean;
  encrypted?: boolean;
  mtimeMs?: number | null;
}

export interface ModFinding {
  severity: FindingSeverity;
  code: string;
  message: string;
  affectedPaths: string[];
  suggestedAction: string;
}

export interface ExternalToolSidecar {
  relativePath: string;
  kind: 'tribute-arenaprofile' | 'tribute-propmaps' | 'boothlab-booth';
  valid: boolean;
  summary: string;
  metadata: Record<string, string | number | boolean | null>;
}

export interface CakInspectionSummary {
  archiveName: string;
  archiveSize: number;
  entryCount: number;
  resolvedCount: number;
  unresolvedCount: number;
  hasTexturesTdb: boolean;
  duplicatePaths: string[];
  zeroByteEntries: string[];
  keyRecovered: boolean;
  warnings: string[];
  sharedTables: string[];
  sampleVirtualPaths: string[];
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
  externalToolSidecars: ExternalToolSidecar[];
  cakInspections: CakInspectionSummary[];
  sampleEntries: Array<{ relativePath: string; size: number; mtimeIso?: string | null }>;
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
  cakInspections?: CakInspectionSummary[];
  extraFindings?: ModFinding[];
  externalToolSidecars?: ExternalToolSidecar[];
}

export const PRE_FLIGHT_CONFIDENCE_NOTE =
  'Pre-flight check only — confirms structure and conflicts, not live in-game stability.';

// WWE 2K26 Steam Build 27225470 release date (2026-12-16 UTC)
export const BUILD_27225470_UTC_MS = Date.UTC(2026, 11, 16, 0, 0, 0);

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

const MOUNTABLE_ASSET_EXT = /\.(cak|bk2|bik|dds|wem|pck|mcd|mtls|hkt|hpl|ycl|jmtl|tdb|jsfb|adefs|sdb|mskinfo)$/i;
const SAFE_ISOLATED_EXT = /\.(bk2|bik|dds|wem|pck|mcd|mtls|hkt|hpl|ycl|jmtl|tdb|mskinfo)$/i;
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
 * Pure CSV parser for Tribute 26 .arenaprofile (ProfileStart,...;)
 * Field 1 = slotId, Field 2 = base template/brand, Field 3 = display name.
 */
export function parseArenaProfileSidecar(
  relativePath: string,
  text: string
): { sidecar: ExternalToolSidecar; finding: ModFinding } {
  const trimmed = text.trim();
  if (!trimmed.startsWith('ProfileStart') || !trimmed.endsWith(';')) {
    return {
      sidecar: {
        relativePath,
        kind: 'tribute-arenaprofile',
        valid: false,
        summary: 'Malformed .arenaprofile (expected ProfileStart ... ;)',
        metadata: { slotId: null, brandTemplate: null, displayName: null },
      },
      finding: {
        severity: 'warning',
        code: 'EXTERNAL_TOOL_TRIBUTE_PROFILE',
        message: `Tribute 26 arena profile (${relativePath}) could not be parsed cleanly.`,
        affectedPaths: [relativePath],
        suggestedAction: 'Import manually in Tribute 26 if valid, or verify file format.',
      },
    };
  }

  const fields = trimmed.slice(0, -1).split(',').map((s) => s.trim());
  const slotId = fields[1] || null;
  const brandTemplate = fields[2] || null;
  const displayName = fields[3] || null;

  return {
    sidecar: {
      relativePath,
      kind: 'tribute-arenaprofile',
      valid: true,
      summary: `Tribute 26 Arena Profile: Slot ${slotId ?? '?'} | ${brandTemplate ?? '?'} | ${displayName ?? '?'}`,
      metadata: { slotId, brandTemplate, displayName },
    },
    finding: {
      severity: 'warning',
      code: 'EXTERNAL_TOOL_TRIBUTE_PROFILE',
      message: `Requires Tribute 26 arena-slot import: Slot ${slotId ?? '?'} (${brandTemplate ?? '?'} — ${displayName ?? '?'}).`,
      affectedPaths: [relativePath],
      suggestedAction: 'Copying .cak alone does not assign the arena slot; import this profile in Tribute 26.',
    },
  };
}

/**
 * Pure JSON parser for BoothLab .booth files.
 */
export function parseBoothSidecar(
  relativePath: string,
  text: string
): { sidecar: ExternalToolSidecar; finding: ModFinding } {
  try {
    const data = JSON.parse(text) as {
      format?: string;
      version?: number | string;
      name?: string;
      layout?: { name?: string; table?: string; props?: unknown[] };
    };
    const isBoothLab = data?.format === 'BoothLab booth';
    const propsCount = Array.isArray(data?.layout?.props) ? data.layout!.props!.length : null;
    if (!isBoothLab) {
      return {
        sidecar: {
          relativePath,
          kind: 'boothlab-booth',
          valid: false,
          summary: `Unexpected .booth format (${String(data?.format ?? 'unknown')})`,
          metadata: {
            format: data?.format ?? null,
            version: data?.version ?? null,
            name: data?.name ?? null,
            layoutName: data?.layout?.name ?? null,
            layoutTable: data?.layout?.table ?? null,
            propsCount,
          },
        },
        finding: {
          severity: 'warning',
          code: 'EXTERNAL_TOOL_BOOTHLAB',
          message: `BoothLab sidecar (${relativePath}) has unexpected format "${String(data?.format ?? 'unknown')}".`,
          affectedPaths: [relativePath],
          suggestedAction: 'Assign commentary booth manually in BoothLab if compatible.',
        },
      };
    }

    return {
      sidecar: {
        relativePath,
        kind: 'boothlab-booth',
        valid: true,
        summary: `BoothLab v${data.version ?? '?'}: "${data.name ?? '?'}" (Layout: ${data.layout?.name ?? '?'}, ${propsCount ?? 0} props)`,
        metadata: {
          format: data.format ?? null,
          version: data.version ?? null,
          name: data.name ?? null,
          layoutName: data.layout?.name ?? null,
          layoutTable: data.layout?.table ?? null,
          propsCount,
        },
      },
      finding: {
        severity: 'warning',
        code: 'EXTERNAL_TOOL_BOOTHLAB',
        message: `Requires BoothLab assignment: "${data.name ?? relativePath}" (${propsCount ?? 0} props).`,
        affectedPaths: [relativePath],
        suggestedAction: 'Assign this commentary booth in BoothLab alongside your arena .cak.',
      },
    };
  } catch {
    return {
      sidecar: {
        relativePath,
        kind: 'boothlab-booth',
        valid: false,
        summary: 'Invalid JSON in .booth sidecar',
        metadata: {},
      },
      finding: {
        severity: 'warning',
        code: 'EXTERNAL_TOOL_BOOTHLAB',
        message: `BoothLab sidecar (${relativePath}) contains invalid JSON.`,
        affectedPaths: [relativePath],
        suggestedAction: 'Check the .booth file before importing into BoothLab.',
      },
    };
  }
}

/**
 * Pure FlatBuffers ("Asse") header validator for Tribute 26 .propmaps binaries.
 */
export function parsePropMapsSidecar(
  relativePath: string,
  buf: Buffer
): { sidecar: ExternalToolSidecar; finding: ModFinding } {
  const fail = (reason: string): { sidecar: ExternalToolSidecar; finding: ModFinding } => ({
    sidecar: {
      relativePath,
      kind: 'tribute-propmaps',
      valid: false,
      summary: `Invalid/corrupt .propmaps (${reason})`,
      metadata: { valid: false, reason, entryCount: null },
    },
    finding: {
      severity: 'warning',
      code: 'EXTERNAL_TOOL_TRIBUTE_PROPMAPS',
      message: `Tribute 26 prop-map (${relativePath}) failed FlatBuffers check: ${reason}.`,
      affectedPaths: [relativePath],
      suggestedAction: 'Verify this .propmaps file before importing in Tribute 26.',
    },
  });

  if (!buf || buf.length < 16) return fail(`length ${buf?.length ?? 0} < 16`);
  const magic = buf.subarray(4, 8).toString('ascii');
  if (magic !== 'Asse') return fail(`expected magic "Asse", got "${magic}"`);

  const rootOffset = buf.readUInt32LE(0);
  if (rootOffset < 8 || rootOffset + 4 > buf.length) {
    return fail(`rootOffset ${rootOffset} out of bounds`);
  }

  const vtableDelta = buf.readInt32LE(rootOffset);
  const vtablePos = rootOffset - vtableDelta;
  if (vtablePos < 0 || vtablePos + 4 > buf.length) {
    return fail(`vtablePos ${vtablePos} out of bounds`);
  }

  const vtableSize = buf.readUInt16LE(vtablePos);
  const objectSize = buf.readUInt16LE(vtablePos + 2);
  if (vtableSize < 4 || vtablePos + vtableSize > buf.length || rootOffset + objectSize > buf.length) {
    return fail('vtableSize/objectSize out of bounds');
  }

  let entryCount: number | null = null;
  if (vtableSize >= 6) {
    const field0Rel = buf.readUInt16LE(vtablePos + 4);
    if (field0Rel >= 4 && rootOffset + field0Rel + 4 <= buf.length) {
      const vecRel = buf.readUInt32LE(rootOffset + field0Rel);
      const vecPos = rootOffset + field0Rel + vecRel;
      if (vecPos >= 0 && vecPos + 4 <= buf.length) {
        entryCount = buf.readUInt32LE(vecPos);
      }
    }
  }

  return {
    sidecar: {
      relativePath,
      kind: 'tribute-propmaps',
      valid: true,
      summary: `FlatBuffers (Asse) valid${entryCount !== null ? ` • ${entryCount} entry/entries` : ''}`,
      metadata: { valid: true, magic: 'Asse', entryCount },
    },
    finding: {
      severity: 'warning',
      code: 'EXTERNAL_TOOL_TRIBUTE_PROPMAPS',
      message: `Requires Tribute 26 prop-map import (${relativePath}: FlatBuffers "Asse" valid${entryCount !== null ? `, ${entryCount} entries` : ''}).`,
      affectedPaths: [relativePath],
      suggestedAction: 'Import this .propmaps file via Tribute 26.',
    },
  };
}

/**
 * Pure scanner for README / install instruction text (*.txt, *.md).
 */
export function scanReadmeHints(
  relativePath: string,
  text: string,
  actualCakNames: string[]
): ModFinding[] {
  const findings: ModFinding[] = [];
  const toolMatches = text.match(/\b(Tribute\s*26|Tribute|BoothLab|CakeView|CakeHook|Sound\s*Factory|Patreon|Patron)\b/gi);
  if (toolMatches && toolMatches.length > 0) {
    const uniqueTools = Array.from(new Set(toolMatches.map((t) => t.trim()))).slice(0, 8);
    findings.push({
      severity: 'info',
      code: 'README_EXTERNAL_TOOL_HINT',
      message: `${relativePath} mentions external tools/notes: ${uniqueTools.join(', ')}.`,
      affectedPaths: [relativePath],
      suggestedAction: 'Review the included README for any external tool setup steps.',
    });
  }

  const cakRefs = text.match(/[A-Za-z0-9_.-]+\.cak\b/gi);
  if (cakRefs && cakRefs.length > 0 && actualCakNames.length > 0) {
    const actualLower = new Set(actualCakNames.map((n) => n.toLowerCase()));
    const mismatched = Array.from(new Set(cakRefs)).filter((r) => !actualLower.has(r.toLowerCase()));
    if (mismatched.length > 0) {
      findings.push({
        severity: 'warning',
        code: 'README_CAK_NAME_MISMATCH',
        message: `${relativePath} references .cak name(s) (${mismatched.join(', ')}) that do not match packaged .cak file(s) (${actualCakNames.join(', ')}).`,
        affectedPaths: [relativePath, ...actualCakNames],
        suggestedAction: 'Keep the actual .cak filename on disk intact (WWE 2K26 FDIR v9.9 keys depend on filename).',
      });
    }
  }

  return findings;
}

/**
 * Pure check for newest payload modification date vs Build 27225470 release date (2026-12-16).
 */
export function checkPreBuildTimestamp(entries: ScanInputEntry[]): ModFinding | null {
  let newestMs = -1;
  for (const e of entries) {
    if (typeof e.mtimeMs === 'number' && Number.isFinite(e.mtimeMs) && e.mtimeMs > newestMs) {
      newestMs = e.mtimeMs;
    }
  }
  if (newestMs > 0 && newestMs < BUILD_27225470_UTC_MS) {
    const iso = new Date(newestMs).toISOString().slice(0, 10);
    return {
      severity: 'info',
      code: 'PRE_BUILD_27225470_DATE',
      message: `Newest file timestamp (${iso}) is earlier than Build 27225470 (2026-12-16).`,
      affectedPaths: [],
      suggestedAction: 'Verify compatibility in an isolated offline Exhibition match.',
    };
  }
  return null;
}

/**
 * Pure, side-effect-free classifier for mod archives, folders, and .cak files.
 */
export function classifyModEntries(opts: ClassifyOptions): ModScanReport {
  const findings: ModFinding[] = [...(opts.extraFindings ?? [])];
  const quarantineSet = new Set<string>();
  const sharedTableSet = new Set<string>();
  const externalToolSidecars: ExternalToolSidecar[] = [...(opts.externalToolSidecars ?? [])];

  const verdictLabelFor = (v: ScannerVerdict): string => {
    if (v === 'compatible') return 'Compatible (Pre-Flight)';
    if (v === 'fixable') return 'Fixable / Review';
    return 'Non-Compatible';
  };

  const sampleEntries = opts.entries.slice(0, 25).map((e) => ({
    relativePath: e.relativePath,
    size: e.size,
    mtimeIso: typeof e.mtimeMs === 'number' && e.mtimeMs > 0 ? new Date(e.mtimeMs).toISOString() : null,
  }));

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
    externalToolSidecars,
    cakInspections: opts.cakInspections ?? [],
    sampleEntries,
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

  const sidecarPathsSeen = new Set(externalToolSidecars.map((s) => s.relativePath));

  for (const entry of opts.entries) {
    const norm = entry.relativePath.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!norm) continue;

    if (entry.isSymlink || isUnsafePath(norm)) unsafePaths.push(norm);
    if (entry.encrypted) encryptedPaths.push(norm);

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
    if (MOUNTABLE_ASSET_EXT.test(lower)) mountableAssets.push(norm);
    if (SAFE_ISOLATED_EXT.test(lower)) safeAssets.push(norm);
    if (/\.cak$/i.test(lower)) cakFiles.push(norm);

    if (FOREIGN_EXEC_EXT.test(lower) || /(^|\/)(dinput8\.dll|plugins\/)/i.test(lower)) {
      foreignExecs.push(norm);
      quarantineSet.add(norm);
    }
    if (RAW_MEDIA_EXT.test(lower)) rawMedia.push(norm);

    if (
      SHARED_TABLE_EXT.test(lower) ||
      parts.some((seg) => SHARED_TABLE_ROOTS.has(seg.toLowerCase()))
    ) {
      if (!/\.cak$/i.test(lower)) {
        sharedTableSet.add(norm);
      }
    }

    // Fallback detection if sidecar content wasn't pre-parsed
    if (!sidecarPathsSeen.has(norm)) {
      if (/\.arenaprofile$/i.test(lower) || /(^|\/)arena profiles\//i.test(lower)) {
        sidecarPathsSeen.add(norm);
        externalToolSidecars.push({
          relativePath: norm,
          kind: 'tribute-arenaprofile',
          valid: true,
          summary: 'Tribute 26 Arena Profile sidecar',
          metadata: {},
        });
        findings.push({
          severity: 'warning',
          code: 'EXTERNAL_TOOL_TRIBUTE_PROFILE',
          message: `Tribute 26 arena profile (${norm}) requires Tribute 26 arena-slot import.`,
          affectedPaths: [norm],
          suggestedAction: 'Copying .cak alone does not finish installation; import in Tribute 26.',
        });
      } else if (/\.propmaps$/i.test(lower) || /(^|\/)arena props\//i.test(lower)) {
        sidecarPathsSeen.add(norm);
        externalToolSidecars.push({
          relativePath: norm,
          kind: 'tribute-propmaps',
          valid: true,
          summary: 'Tribute 26 PropMaps sidecar',
          metadata: {},
        });
        findings.push({
          severity: 'warning',
          code: 'EXTERNAL_TOOL_TRIBUTE_PROPMAPS',
          message: `Tribute 26 prop-map (${norm}) requires Tribute 26 prop-map import.`,
          affectedPaths: [norm],
          suggestedAction: 'Import via Tribute 26.',
        });
      } else if (/\.booth$/i.test(lower)) {
        sidecarPathsSeen.add(norm);
        externalToolSidecars.push({
          relativePath: norm,
          kind: 'boothlab-booth',
          valid: true,
          summary: 'BoothLab commentary booth sidecar',
          metadata: {},
        });
        findings.push({
          severity: 'warning',
          code: 'EXTERNAL_TOOL_BOOTHLAB',
          message: `BoothLab sidecar (${norm}) requires BoothLab commentary booth assignment.`,
          affectedPaths: [norm],
          suggestedAction: 'Assign via BoothLab.',
        });
      }
    }
  }

  // Include shared tables discovered inside inspected .cak archives
  for (const cak of opts.cakInspections ?? []) {
    for (const st of cak.sharedTables) {
      sharedTableSet.add(`${cak.archiveName}:${st}`);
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

  // Only emit fallback warning if .cak files exist AND no cakInspection was provided
  const inspectedNames = new Set((opts.cakInspections ?? []).map((c) => c.archiveName.toLowerCase()));
  const uninspectedCaks = cakFiles.filter(
    (c) => !inspectedNames.has((c.split('/').pop() || c).toLowerCase())
  );
  if (uninspectedCaks.length > 0) {
    findings.push({
      severity: 'warning',
      code: 'CAK_INSPECT_UNAVAILABLE',
      message: `${uninspectedCaks.length} .cak archive(s) could not be deep-inspected.`,
      affectedPaths: uninspectedCaks.slice(0, 10),
      suggestedAction: 'Verify the .cak archive is valid and readable.',
    });
  }

  const tsFinding = checkPreBuildTimestamp(opts.entries);
  if (tsFinding) findings.push(tsFinding);

  const hasErrors = findings.some((f) => f.severity === 'error');
  const hasWarnings = findings.some((f) => f.severity === 'warning');

  if (hasErrors) {
    return makeReport('incompatible', detectedRoot, totalFiles, totalBytes);
  }

  // Detect unmapped loose assets (no .cak container and no recognized game-relative root)
  if (cakFiles.length === 0 && !detectedRoot && mountableAssets.length > 0) {
    findings.push({
      severity: 'warning',
      code: 'UNMAPPED_LOOSE_ASSETS',
      message: `Archive holds ${mountableAssets.length} loose source asset(s) without a game-relative root path or .cak container.`,
      affectedPaths: mountableAssets.slice(0, 12),
      suggestedAction:
        'Map to target WWE 2K26 virtual paths and bake into a .cak archive before mounting in mods\\.',
    });

    // Pure informational slot-ID cue detection
    const slotCues = new Set<string>();
    for (const p of mountableAssets) {
      const beltM = p.match(/Belt_(\d+)_/i);
      if (beltM) slotCues.add(`possible belt slot ${beltM[1]}`);
      const charM = p.match(/(?:^|\/)(\d{2,5})_Alt_Attire/i);
      if (charM) slotCues.add(`possible character/attire slot ${charM[1]}`);
    }
    if (slotCues.size > 0) {
      findings.push({
        severity: 'info',
        code: 'LOOSE_SLOT_CUE',
        message: `Detected filename slot cue(s): ${Array.from(slotCues).join(', ')} (informational only; verify exact virtual mount path).`,
        affectedPaths: [],
        suggestedAction: 'Confirm slot IDs before baking.',
      });
    }
    return makeReport('fixable', detectedRoot, totalFiles, totalBytes);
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
