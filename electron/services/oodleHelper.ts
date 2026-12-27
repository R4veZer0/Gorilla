import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';

export function resolveOodleDllPath(gameDir: string | null): string | null {
  if (!gameDir) return null;
  const candidate = path.join(gameDir, 'oo2core_9_win64.dll');
  return fs.existsSync(candidate) ? candidate : null;
}

export function resolveOodleHelperExe(): string | null {
  const candidates = [
    path.join(process.resourcesPath || '', 'native-unlocker', 'build', 'GorillaOodleHelper.exe'),
    path.join(app.getAppPath(), 'native-unlocker', 'build', 'GorillaOodleHelper.exe'),
    path.join(process.cwd(), 'native-unlocker', 'build', 'GorillaOodleHelper.exe'),
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

function runOodleHelper(
  helperExe: string,
  oodleDllPath: string,
  inPath: string,
  outPath: string,
  expandedSize: number
): void {
  try {
    execFileSync(helperExe, [oodleDllPath, inPath, outPath, String(expandedSize)], {
      windowsHide: true,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    const e = err as { stderr?: string | Buffer; stdout?: string | Buffer; message?: string };
    const stderr = e.stderr ? String(e.stderr).trim() : '';
    const stdout = e.stdout ? String(e.stdout).trim() : '';
    throw new Error(
      `GorillaOodleHelper failed: ${stderr || stdout || e.message || 'unknown error'}`
    );
  }
}

/**
 * Recovers and (if compressed) Oodle-decompresses a payload read from a WWE 2K26 .cak archive.
 */
export function recoverAndDecompressPayload(
  rawStored: Buffer,
  fileMeta: {
    protected: boolean;
    compressed: boolean;
    storedSize: number;
    expandedSize: number;
    offset: number | bigint;
    chunks?: Array<{ end: number }>;
  },
  archiveKey: number,
  oodleDllPath: string | null,
  helperExe: string | null,
  tempDir: string,
  derivePayloadKey: (key: number, storedSize: number, offset: number | bigint) => number,
  recoverPayload: (buf: Buffer, payloadKey: number) => Buffer
): Buffer {
  const unscrambled = fileMeta.protected
    ? recoverPayload(rawStored, derivePayloadKey(archiveKey, fileMeta.storedSize, fileMeta.offset))
    : rawStored;

  if (!fileMeta.compressed) {
    return unscrambled;
  }

  if (!oodleDllPath || !fs.existsSync(oodleDllPath)) {
    throw new Error('oo2core_9_win64.dll was not found in the WWE 2K26 game directory.');
  }
  if (!helperExe || !fs.existsSync(helperExe)) {
    throw new Error('GorillaOodleHelper.exe was not found.');
  }

  fs.mkdirSync(tempDir, { recursive: true });
  const inPath = path.join(tempDir, `in_${Date.now()}_${Math.random().toString(36).slice(2)}.bin`);
  const outPath = path.join(tempDir, `out_${Date.now()}_${Math.random().toString(36).slice(2)}.bin`);

  try {
    // Handle multi-chunk 1 MiB Oodle payloads or single-block payloads
    const chunks = fileMeta.chunks && fileMeta.chunks.length > 1 ? fileMeta.chunks : null;
    if (!chunks) {
      fs.writeFileSync(inPath, unscrambled);
      runOodleHelper(helperExe, oodleDllPath, inPath, outPath, fileMeta.expandedSize);
      return fs.readFileSync(outPath);
    }

    const parts: Buffer[] = [];
    let storedStart = 0;
    let remaining = fileMeta.expandedSize;

    for (const chunk of chunks) {
      const storedEnd = Number(chunk.end);
      const storedLength = storedEnd - storedStart;
      const expandedLength = Math.min(0x100000, remaining);
      const slice = unscrambled.subarray(storedStart, storedEnd);

      if (storedLength === expandedLength) {
        parts.push(Buffer.from(slice));
      } else {
        fs.writeFileSync(inPath, slice);
        runOodleHelper(helperExe, oodleDllPath, inPath, outPath, expandedLength);
        parts.push(fs.readFileSync(outPath));
      }

      storedStart = storedEnd;
      remaining -= expandedLength;
    }

    return Buffer.concat(parts);
  } finally {
    if (fs.existsSync(inPath)) fs.unlinkSync(inPath);
    if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
  }
}
