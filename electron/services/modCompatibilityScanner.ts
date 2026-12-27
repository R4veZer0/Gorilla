import { execFile, execFileSync } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import yauzl from 'yauzl';
import {
  classifyModEntries,
  ModScanReport,
  ModSourceFormat,
  ScanInputEntry,
} from './modScannerRules';

const execFileAsync = promisify(execFile);

const MAX_FOLDER_FILES = 20000;
const MAX_UNCOMPRESSED_BYTES = 20 * 1024 * 1024 * 1024; // 20 GiB zip-bomb guard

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

async function readZipEntriesStreaming(zipPath: string): Promise<ScanInputEntry[]> {
  return new Promise((resolve, reject) => {
    const entries: ScanInputEntry[] = [];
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
      zipfile.on('end', () => resolve(entries));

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

        entries.push({
          relativePath: entry.fileName,
          size: entry.uncompressedSize,
          isSymlink,
          encrypted,
        });

        zipfile.readEntry();
      });

      zipfile.readEntry();
    });
  });
}

async function read7zSltEntries(
  sevenZipExe: string,
  archivePath: string
): Promise<ScanInputEntry[]> {
  const { stdout } = await execFileAsync(sevenZipExe, ['l', '-slt', archivePath], {
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });

  const entries: ScanInputEntry[] = [];
  const blocks = stdout.split(/\r?\n\r?\n/);
  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    let p = '';
    let size = 0;
    let isFolder = false;
    let encrypted = false;
    let isSymlink = false;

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
    }

    if (p && !isFolder && path.normalize(p) !== path.normalize(archivePath)) {
      entries.push({
        relativePath: p,
        size,
        encrypted,
        isSymlink,
      });
    }
  }
  return entries;
}

function walkFolderReadOnly(rootDir: string): ScanInputEntry[] {
  const entries: ScanInputEntry[] = [];
  const walk = (dir: string) => {
    if (entries.length >= MAX_FOLDER_FILES) return;
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entries.length >= MAX_FOLDER_FILES) return;
      const full = path.join(dir, d.name);
      if (d.isSymbolicLink()) {
        entries.push({
          relativePath: path.relative(rootDir, full).replace(/\\/g, '/'),
          size: 0,
          isSymlink: true,
        });
      } else if (d.isDirectory()) {
        walk(full);
      } else if (d.isFile()) {
        const stat = fs.statSync(full);
        entries.push({
          relativePath: path.relative(rootDir, full).replace(/\\/g, '/'),
          size: stat.size,
        });
      }
    }
  };
  walk(rootDir);
  return entries;
}

export async function scanModInput(targetPath: string): Promise<ModScanReport> {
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
  if (stat.isDirectory()) {
    try {
      const entries = walkFolderReadOnly(resolved);
      return classifyModEntries({
        targetPath: resolved,
        targetName,
        format: 'folder',
        sha256: null,
        entries,
      });
    } catch (err) {
      return classifyModEntries({
        targetPath: resolved,
        targetName,
        format: 'folder',
        sha256: null,
        entries: [],
        readError: (err as Error).message,
      });
    }
  }

  const ext = path.extname(resolved).toLowerCase();
  const sha256 = await computeFileSha256(resolved);

  if (ext === '.zip') {
    try {
      const entries = await readZipEntriesStreaming(resolved);
      return classifyModEntries({
        targetPath: resolved,
        targetName,
        format: 'zip',
        sha256,
        entries,
      });
    } catch (err) {
      return classifyModEntries({
        targetPath: resolved,
        targetName,
        format: 'zip',
        sha256,
        entries: [],
        readError: (err as Error).message,
      });
    }
  }

  if (ext === '.7z' || ext === '.rar') {
    const format: ModSourceFormat = ext === '.7z' ? '7z' : 'rar';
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
    try {
      const entries = await read7zSltEntries(sevenZip, resolved);
      return classifyModEntries({
        targetPath: resolved,
        targetName,
        format,
        sha256,
        entries,
      });
    } catch (err) {
      return classifyModEntries({
        targetPath: resolved,
        targetName,
        format,
        sha256,
        entries: [],
        readError: (err as Error).message,
      });
    }
  }

  if (ext === '.cak') {
    const magicHex = readFirstBytesHex(resolved, 16);
    return classifyModEntries({
      targetPath: resolved,
      targetName,
      format: 'cak',
      sha256,
      entries: [
        {
          relativePath: targetName,
          size: stat.size,
          magicHex,
        },
      ],
    });
  }

  return classifyModEntries({
    targetPath: resolved,
    targetName,
    format: 'unknown',
    sha256,
    entries: [{ relativePath: targetName, size: stat.size }],
  });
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
      if (r.detectedRoot) md.push(`- **Detected Root:** \`${r.detectedRoot}\``);
      for (const f of r.findings) {
        md.push(`- **[${f.severity.toUpperCase()}] ${f.code}:** ${f.message} — *${f.suggestedAction}*`);
      }
      md.push('');
    }
  }

  fs.writeFileSync(path.join(outDir, 'latest-report.md'), md.join('\n'), 'utf8');
  return summary;
}
