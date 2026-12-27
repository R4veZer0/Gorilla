import { execFile, execFileSync } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import yauzl from 'yauzl';
import { inspectCakFileReadOnly } from './cakInspector';
import {
  CakInspectionSummary,
  classifyModEntries,
  ExternalToolSidecar,
  ModFinding,
  ModScanReport,
  ModSourceFormat,
  parseArenaProfileSidecar,
  parseBoothSidecar,
  parsePropMapsSidecar,
  ScanInputEntry,
  scanReadmeHints,
} from './modScannerRules';
import { evaluateStockAndModConflicts, loadStockPathIndex } from './stockPathIndex';

const execFileAsync = promisify(execFile);

const MAX_FOLDER_FILES = 20000;
const MAX_UNCOMPRESSED_BYTES = 20 * 1024 * 1024 * 1024;
const MAX_SIDECAR_BYTES = 256 * 1024;
const MAX_README_BYTES = 64 * 1024;

export function detect7ZipExe(): string | null {
  const candidates = [
    'C:\\Program Files\\7-Zip\\7z.exe',
    'C:\\Program Files (x86)\\7-Zip\\7z.exe',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  try {
    const out = execFileSync('where.exe', ['7z'], { windowsHide: true, encoding: 'utf8' });
    const first = out.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
    if (first && fs.existsSync(first)) return first;
  } catch {
    // Not on PATH
  }
  return null;
}

export async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex').toUpperCase()));
    stream.on('error', reject);
  });
}

function readFirstBytesHex(filePath: string, count = 16): string | undefined {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(count);
      const n = fs.readSync(fd, buf, 0, count, 0);
      return buf.subarray(0, n).toString('hex').toUpperCase();
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return undefined;
  }
}

function isSidecarPath(rel: string): boolean {
  return /\.(arenaprofile|propmaps|booth)$/i.test(rel);
}

function isReadmePath(rel: string): boolean {
  return /\.(txt|md)$/i.test(rel);
}

function readStreamLimited(stream: NodeJS.ReadableStream, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let done = false;
    stream.on('data', (chunk: Buffer) => {
      if (done) return;
      const remain = maxBytes - total;
      if (remain <= 0) {
        done = true;
        resolve(Buffer.concat(chunks));
        return;
      }
      const slice = chunk.length > remain ? chunk.subarray(0, remain) : chunk;
      chunks.push(slice);
      total += slice.length;
    });
    stream.on('end', () => {
      if (!done) resolve(Buffer.concat(chunks));
    });
    stream.on('error', reject);
  });
}

function streamEntryToFile(stream: NodeJS.ReadableStream, destPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const ws = fs.createWriteStream(destPath);
    stream.pipe(ws);
    ws.on('finish', () => resolve());
    ws.on('error', reject);
    stream.on('error', reject);
  });
}

interface ArchiveReadPayload {
  entries: ScanInputEntry[];
  smallBuffers: Map<string, Buffer>;
  extractedCakPaths: string[];
}

async function readZipPayload(zipPath: string, tempDir: string): Promise<ArchiveReadPayload> {
  return new Promise((resolve, reject) => {
    const entries: ScanInputEntry[] = [];
    const smallBuffers = new Map<string, Buffer>();
    const extractedCakPaths: string[] = [];
    let totalUncompressed = 0;

    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err || !zipfile) {
        reject(err || new Error('Failed to open zip archive.'));
        return;
      }

      const fail = (e: Error) => {
        try {
          zipfile.close();
        } catch {
          // Ignore
        }
        reject(e);
      };

      zipfile.on('error', fail);
      zipfile.on('end', () => resolve({ entries, smallBuffers, extractedCakPaths }));

      zipfile.on('entry', (entry: yauzl.Entry) => {
        if (/\/$/.test(entry.fileName)) {
          zipfile.readEntry();
          return;
        }

        totalUncompressed += entry.uncompressedSize;
        if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
          fail(new Error('Archive exceeds 20 GiB uncompressed safety limit.'));
          return;
        }
        if (
          entry.compressedSize > 0 &&
          entry.uncompressedSize > 100 * 1024 * 1024 &&
          entry.uncompressedSize / entry.compressedSize > 100
        ) {
          fail(new Error(`Suspicious compression ratio on ${entry.fileName}.`));
          return;
        }

        const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
        const isSymlink = unixMode === 0o120000;
        const encrypted = (entry.generalPurposeBitFlag & 0x1) !== 0;
        let mtimeMs: number | null = null;
        try {
          mtimeMs = entry.getLastModDate()?.getTime() ?? null;
        } catch {
          mtimeMs = null;
        }

        entries.push({
          relativePath: entry.fileName,
          size: entry.uncompressedSize,
          isSymlink,
          encrypted,
          mtimeMs,
        });

        const norm = entry.fileName.replace(/\\/g, '/');
        const isUnsafe = norm.startsWith('/') || /^[a-zA-Z]:/.test(norm) || norm.split('/').includes('..');
        const shouldPeek =
          !encrypted &&
          !isSymlink &&
          !isUnsafe &&
          ((isSidecarPath(norm) && entry.uncompressedSize <= MAX_SIDECAR_BYTES) ||
            (isReadmePath(norm) && entry.uncompressedSize <= MAX_README_BYTES));
        const shouldExtractCak =
          !encrypted && !isSymlink && !isUnsafe && /\.cak$/i.test(norm);

        if (shouldPeek) {
          zipfile.openReadStream(entry, async (sErr, rs) => {
            if (!sErr && rs) {
              try {
                const limit = isSidecarPath(norm) ? MAX_SIDECAR_BYTES : MAX_README_BYTES;
                smallBuffers.set(norm, await readStreamLimited(rs, limit));
              } catch {
                // Ignore individual peek read error
              }
            }
            zipfile.readEntry();
          });
        } else if (shouldExtractCak) {
          const outCak = path.join(tempDir, path.basename(norm));
          zipfile.openReadStream(entry, async (sErr, rs) => {
            if (!sErr && rs) {
              try {
                await streamEntryToFile(rs, outCak);
                extractedCakPaths.push(outCak);
              } catch {
                // Ignore individual extract error
              }
            }
            zipfile.readEntry();
          });
        } else {
          zipfile.readEntry();
        }
      });

      zipfile.readEntry();
    });
  });
}

async function read7zPayload(
  sevenZipExe: string,
  archivePath: string,
  tempDir: string
): Promise<ArchiveReadPayload> {
  const { stdout } = await execFileAsync(sevenZipExe, ['l', '-slt', archivePath], {
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });

  const entries: ScanInputEntry[] = [];
  const smallBuffers = new Map<string, Buffer>();
  const extractedCakPaths: string[] = [];
  const toExtractTargets: string[] = [];

  const blocks = stdout.split(/\r?\n\r?\n/);
  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    let p = '';
    let size = 0;
    let isFolder = false;
    let encrypted = false;
    let isSymlink = false;
    let mtimeMs: number | null = null;

    for (const line of lines) {
      const idx = line.indexOf(' = ');
      if (idx === -1) continue;
      const key = line.slice(0, idx).trim();
      const val = line.slice(idx + 3).trim();
      if (key === 'Path') p = val;
      else if (key === 'Size') size = Number(val) || 0;
      else if (key === 'Folder' && val === '+') isFolder = true;
      else if (key === 'Encrypted' && val === '+') encrypted = true;
      else if (key === 'Attributes' && /L/i.test(val)) isSymlink = true;
      else if (key === 'Modified' && val) {
        const parsed = Date.parse(val.replace(' ', 'T') + 'Z');
        if (!Number.isNaN(parsed)) mtimeMs = parsed;
      }
    }

    if (p && !isFolder && path.normalize(p) !== path.normalize(archivePath)) {
      const norm = p.replace(/\\/g, '/');
      entries.push({ relativePath: norm, size, encrypted, isSymlink, mtimeMs });
      const isUnsafe = norm.startsWith('/') || /^[a-zA-Z]:/.test(norm) || norm.split('/').includes('..');
      if (
        !encrypted &&
        !isSymlink &&
        !isUnsafe &&
        (/\.cak$/i.test(norm) ||
          (isSidecarPath(norm) && size <= MAX_SIDECAR_BYTES) ||
          (isReadmePath(norm) && size <= MAX_README_BYTES))
      ) {
        toExtractTargets.push(p);
      }
    }
  }

  if (toExtractTargets.length > 0) {
    await execFileAsync(sevenZipExe, ['x', archivePath, `-o${tempDir}`, '-y', ...toExtractTargets], {
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
    });
    for (const rel of toExtractTargets) {
      const extracted = path.join(tempDir, rel);
      if (!fs.existsSync(extracted) || !fs.statSync(extracted).isFile()) continue;
      const norm = rel.replace(/\\/g, '/');
      if (/\.cak$/i.test(norm)) {
        // Rename preserving exact basename if nested
        const flatTarget = path.join(tempDir, '_caks', path.basename(norm));
        fs.mkdirSync(path.dirname(flatTarget), { recursive: true });
        if (path.resolve(extracted) !== path.resolve(flatTarget)) {
          fs.copyFileSync(extracted, flatTarget);
        }
        extractedCakPaths.push(flatTarget);
      } else {
        smallBuffers.set(norm, fs.readFileSync(extracted));
      }
    }
  }

  return { entries, smallBuffers, extractedCakPaths };
}

function readFolderPayload(rootDir: string): ArchiveReadPayload {
  const entries: ScanInputEntry[] = [];
  const smallBuffers = new Map<string, Buffer>();
  const extractedCakPaths: string[] = [];

  const walk = (dir: string) => {
    if (entries.length >= MAX_FOLDER_FILES) return;
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entries.length >= MAX_FOLDER_FILES) return;
      const full = path.join(dir, d.name);
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      if (d.isSymbolicLink()) {
        entries.push({ relativePath: rel, size: 0, isSymlink: true });
      } else if (d.isDirectory()) {
        walk(full);
      } else if (d.isFile()) {
        const stat = fs.statSync(full);
        entries.push({ relativePath: rel, size: stat.size, mtimeMs: stat.mtimeMs });
        if (/\.cak$/i.test(rel)) {
          extractedCakPaths.push(full);
        } else if (
          (isSidecarPath(rel) && stat.size <= MAX_SIDECAR_BYTES) ||
          (isReadmePath(rel) && stat.size <= MAX_README_BYTES)
        ) {
          try {
            smallBuffers.set(rel, fs.readFileSync(full));
          } catch {
            // Ignore read error
          }
        }
      }
    }
  };
  walk(rootDir);
  return { entries, smallBuffers, extractedCakPaths };
}

function evaluateSidecarsAndReadmes(
  smallBuffers: Map<string, Buffer>,
  actualCakNames: string[]
): { sidecars: ExternalToolSidecar[]; findings: ModFinding[] } {
  const sidecars: ExternalToolSidecar[] = [];
  const findings: ModFinding[] = [];

  for (const [rel, buf] of smallBuffers.entries()) {
    const lower = rel.toLowerCase();
    if (lower.endsWith('.arenaprofile')) {
      const res = parseArenaProfileSidecar(rel, buf.toString('utf8'));
      sidecars.push(res.sidecar);
      findings.push(res.finding);
    } else if (lower.endsWith('.booth')) {
      const res = parseBoothSidecar(rel, buf.toString('utf8'));
      sidecars.push(res.sidecar);
      findings.push(res.finding);
    } else if (lower.endsWith('.propmaps')) {
      const res = parsePropMapsSidecar(rel, buf);
      sidecars.push(res.sidecar);
      findings.push(res.finding);
    } else if (isReadmePath(lower)) {
      findings.push(...scanReadmeHints(rel, buf.toString('utf8'), actualCakNames));
    }
  }

  return { sidecars, findings };
}

export async function scanModInput(
  targetPath: string,
  options?: { gameDir?: string | null }
): Promise<ModScanReport> {
  const resolved = path.resolve(targetPath);
  const targetName = path.basename(resolved);

  if (!fs.existsSync(resolved)) {
    return classifyModEntries({
      targetPath: resolved,
      targetName,
      format: 'unknown',
      sha256: null,
      entries: [],
      readError: 'Path does not exist.',
    });
  }

  const stat = fs.statSync(resolved);
  const tempDir = path.join(os.tmpdir(), `gorilla-scan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);

  try {
    let format: ModSourceFormat = 'unknown';
    let sha256: string | null = null;
    let payload: ArchiveReadPayload;

    if (stat.isDirectory()) {
      format = 'folder';
      payload = readFolderPayload(resolved);
    } else {
      const ext = path.extname(resolved).toLowerCase();
      sha256 = await computeFileSha256(resolved);

      if (ext === '.zip') {
        format = 'zip';
        fs.mkdirSync(tempDir, { recursive: true });
        payload = await readZipPayload(resolved, tempDir);
      } else if (ext === '.7z' || ext === '.rar') {
        format = ext === '.7z' ? '7z' : 'rar';
        const sevenZip = detect7ZipExe();
        if (!sevenZip) {
          return classifyModEntries({
            targetPath: resolved,
            targetName,
            format,
            sha256,
            entries: [],
            sevenZipMissing: true,
          });
        }
        fs.mkdirSync(tempDir, { recursive: true });
        payload = await read7zPayload(sevenZip, resolved, tempDir);
      } else if (ext === '.cak') {
        format = 'cak';
        const magicHex = readFirstBytesHex(resolved, 16);
        payload = {
          entries: [{ relativePath: targetName, size: stat.size, magicHex, mtimeMs: stat.mtimeMs }],
          smallBuffers: new Map(),
          extractedCakPaths: [resolved],
        };
      } else {
        return classifyModEntries({
          targetPath: resolved,
          targetName,
          format: 'unknown',
          sha256,
          entries: [{ relativePath: targetName, size: stat.size, mtimeMs: stat.mtimeMs }],
        });
      }
    }

    const stockIndex = loadStockPathIndex();
    const dictionary = stockIndex ? stockIndex.hashes : {};

    // Check mods_override.cak virtual paths if gameDir is available
    let modsOverridePaths: Set<string> | undefined;
    if (options?.gameDir) {
      const moPath = path.join(options.gameDir, 'mods', 'mods_override.cak');
      if (fs.existsSync(moPath)) {
        const moRes = inspectCakFileReadOnly(moPath, dictionary);
        modsOverridePaths = new Set(moRes.virtualPaths.map((p) => p.toLowerCase()));
      }
    }

    const cakInspections: CakInspectionSummary[] = [];
    const extraFindings: ModFinding[] = [];
    const inspectedArchives: Array<{ archiveName: string; virtualPaths: Set<string>; hasTexturesTdb: boolean }> = [];

    for (const cakPath of payload.extractedCakPaths) {
      const res = inspectCakFileReadOnly(cakPath, dictionary);
      extraFindings.push(...res.findings);
      if (res.summary) {
        cakInspections.push(res.summary);
        inspectedArchives.push({
          archiveName: res.summary.archiveName,
          virtualPaths: new Set(res.virtualPaths.map((p) => p.toLowerCase())),
          hasTexturesTdb: res.summary.hasTexturesTdb,
        });
      }
    }

    for (const arch of inspectedArchives) {
      extraFindings.push(
        ...evaluateStockAndModConflicts({
          virtualPaths: Array.from(arch.virtualPaths),
          targetArchiveName: arch.archiveName,
          hasTexturesTdb: arch.hasTexturesTdb,
          stockIndex,
          modsOverridePaths,
          otherModArchives: inspectedArchives,
        })
      );
    }

    const actualCakNames = payload.extractedCakPaths.map((p) => path.basename(p));
    const sidecarEval = evaluateSidecarsAndReadmes(payload.smallBuffers, actualCakNames);
    extraFindings.push(...sidecarEval.findings);

    return classifyModEntries({
      targetPath: resolved,
      targetName,
      format,
      sha256,
      entries: payload.entries,
      cakInspections,
      extraFindings,
      externalToolSidecars: sidecarEval.sidecars,
    });
  } catch (err) {
    return classifyModEntries({
      targetPath: resolved,
      targetName,
      format: 'unknown',
      sha256: null,
      entries: [],
      readError: (err as Error).message,
    });
  } finally {
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // Ignore cleanup errors
    }
  }
}

export interface BatchScanSummary {
  scannedAt: string;
  sevenZipExe: string | null;
  incomingCount: number;
  fixtureChecks: Array<{
    expectedVerdict: string;
    actualVerdict: string;
    match: boolean;
    targetName: string;
  }>;
  reports: ModScanReport[];
}

export async function scanDirectoryBatch(
  testModsRoot: string,
  reportsDir?: string
): Promise<BatchScanSummary> {
  const incomingDir = path.join(testModsRoot, 'incoming');
  const outDir = reportsDir ?? path.join(testModsRoot, 'reports');
  fs.mkdirSync(outDir, { recursive: true });

  const reports: ModScanReport[] = [];
  let incomingCount = 0;

  if (fs.existsSync(incomingDir)) {
    for (const item of fs.readdirSync(incomingDir)) {
      const full = path.join(incomingDir, item);
      reports.push(await scanModInput(full));
      incomingCount++;
    }
  }

  const fixtureChecks: BatchScanSummary['fixtureChecks'] = [];
  const expectedDirs: Array<[string, 'compatible' | 'fixable' | 'incompatible']> = [
    ['expected-compatible', 'compatible'],
    ['expected-fixable', 'fixable'],
    ['expected-incompatible', 'incompatible'],
  ];

  for (const [sub, expectedVerdict] of expectedDirs) {
    const dir = path.join(testModsRoot, sub);
    if (!fs.existsSync(dir)) continue;
    for (const item of fs.readdirSync(dir)) {
      const full = path.join(dir, item);
      const rep = await scanModInput(full);
      reports.push(rep);
      fixtureChecks.push({
        expectedVerdict,
        actualVerdict: rep.verdict,
        match: rep.verdict === expectedVerdict,
        targetName: rep.targetName,
      });
    }
  }

  const summary: BatchScanSummary = {
    scannedAt: new Date().toISOString(),
    sevenZipExe: detect7ZipExe(),
    incomingCount,
    fixtureChecks,
    reports,
  };

  fs.writeFileSync(
    path.join(outDir, 'latest-report.json'),
    JSON.stringify(summary, null, 2),
    'utf8'
  );

  const md: string[] = [
    '# Mod Compatibility Pre-Flight Scan Report',
    '',
    `- **Generated:** \`${summary.scannedAt}\``,
    `- **7-Zip (7z.exe):** \`${summary.sevenZipExe ?? 'Not detected (install 7-Zip for .7z/.rar inspection)'}\``,
    `- **Incoming Items Scanned:** \`${incomingCount}\``,
    `- **Fixture Checks:** \`${fixtureChecks.filter((f) => f.match).length}/${fixtureChecks.length}\` passed`,
    '',
    '> Pre-flight check only — confirms structure and conflicts, not live in-game stability.',
    '',
  ];

  if (reports.length === 0) {
    md.push('_No mod archives or folders found in `test-mods/incoming/`._');
  } else {
    for (const r of reports) {
      md.push(`## \`${r.targetName}\` — **${r.verdictLabel}**`);
      md.push(`- **Format:** \`${r.format}\` | **Files:** \`${r.counts.totalFiles}\` | **Bytes:** \`${r.counts.totalBytes.toLocaleString()}\``);
      if (r.sha256) md.push(`- **SHA-256:** \`${r.sha256}\``);
      md.push(`- **Detected Root:** \`${r.detectedRoot ?? '(none)'}\``);

      if (r.cakInspections.length > 0) {
        md.push('', '### Inside `.cak` Archives');
        for (const cak of r.cakInspections) {
          md.push(
            `- **\`${cak.archiveName}\`** (${cak.archiveSize.toLocaleString()} B): \`${cak.entryCount}\` entries (\`${cak.resolvedCount}\` resolved, \`${cak.unresolvedCount}\` unresolved), \`_textures.tdb\`: \`${cak.hasTexturesTdb}\`, \`keyRecovered\`: \`${cak.keyRecovered}\``
          );
          if (cak.sharedTables.length > 0) {
            md.push(`  - Shared tables: \`${cak.sharedTables.slice(0, 10).join(', ')}\``);
          }
        }
      }

      if (r.externalToolSidecars.length > 0) {
        md.push('', '### External Tool Sidecars');
        for (const sc of r.externalToolSidecars) {
          md.push(`- **\`${sc.relativePath}\`** (\`${sc.kind}\`, valid=\`${sc.valid}\`): ${sc.summary}`);
        }
      }

      if (r.quarantineCandidates.length > 0) {
        md.push('', `### Quarantine Candidates`, `- \`${r.quarantineCandidates.join('`, `')}\``);
      }

      md.push('', '### Findings');
      for (const f of r.findings) {
        md.push(`- **[${f.severity.toUpperCase()}] ${f.code}:** ${f.message} — *${f.suggestedAction}*`);
      }

      if (r.sampleEntries.length > 0) {
        md.push('', `### Entry Sample (First ${r.sampleEntries.length} of ${r.counts.totalFiles})`);
        for (const se of r.sampleEntries) {
          md.push(`- \`${se.relativePath}\` (${se.size.toLocaleString()} B${se.mtimeIso ? `, ${se.mtimeIso.slice(0, 10)}` : ''})`);
        }
      }
      md.push('');
    }
  }

  fs.writeFileSync(path.join(outDir, 'latest-report.md'), md.join('\n'), 'utf8');
  return summary;
}
