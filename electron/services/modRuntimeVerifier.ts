import { execFile } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import {
  ActionResult,
  RuntimeVerificationResult,
  StagedModManifest,
} from '../types';
import { disableStagedMod, listStagedMods } from './modStagingService';

const execFileAsync = promisify(execFile);

const MAX_LOG_TAIL_BYTES = 256 * 1024;

export interface LaunchSnapshot {
  version: number;
  snapshotAt: string;
  buildId: string | null;
  enabledMods: Array<{ id: string; originalFilename: string; cakFiles: string[]; sha256: string | null }>;
  newlyEnabledModIds: string[];
  loaderFiles: Array<{ path: string; sha256: string }>;
}

export interface ParsedCrashEvent {
  timestamp: string;
  faultingModule: string | null;
  exceptionCode: string | null;
  rawSummary: string;
}

export interface ParsedLoaderLog {
  logName: string;
  mountedCaks: string[];
  errors: string[];
  duplicateProviders: string[];
  matchedLines: string[];
}

export function getRuntimeDir(): string {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const dir = path.join(appData, 'gorilla-studio', 'runtime');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getLastLaunchSnapshotPath(): string {
  return path.join(getRuntimeDir(), 'last-launch.json');
}

function sha256File(p: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(p));
  return hash.digest('hex').toUpperCase();
}

function readTailUtf8(filePath: string, maxBytes = MAX_LOG_TAIL_BYTES): string {
  const stat = fs.statSync(filePath);
  const start = Math.max(0, stat.size - maxBytes);
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(stat.size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    return buf.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Pure parser for PowerShell Get-WinEvent JSON output (Event ID 1000 / 1001).
 */
export function parseEventViewerCrashOutput(
  stdout: string,
  snapshotIso: string
): ParsedCrashEvent | null {
  const trimmed = (stdout || '').trim();
  if (!trimmed) return null;

  const snapMs = Date.parse(snapshotIso);
  let records: Array<{ TimeCreated?: string; Message?: string; Id?: number }> = [];
  try {
    const parsed = JSON.parse(trimmed);
    records = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return null;
  }

  for (const rec of records) {
    const msg = rec.Message || '';
    if (!/WWE2K26_x64\.exe/i.test(msg)) continue;
    const evMs = rec.TimeCreated ? Date.parse(rec.TimeCreated) : 0;
    if (snapMs && evMs && evMs < snapMs) continue;

    const modMatch = msg.match(/Faulting module name:\s*([^\r\n,]+)/i);
    const excMatch = msg.match(/Exception code:\s*(0x[0-9a-fA-F]+)/i);

    return {
      timestamp: rec.TimeCreated || new Date().toISOString(),
      faultingModule: modMatch?.[1]?.trim() ?? null,
      exceptionCode: excMatch?.[1]?.toLowerCase() ?? null,
      rawSummary: msg.split(/\r?\n/).slice(0, 6).join(' | '),
    };
  }
  return null;
}

/**
 * Pure parser for ForgeHook / CakeHook loader log tails after snapshotIso.
 */
export function parseLoaderLogTail(
  logText: string,
  snapshotIso: string,
  logName: string
): ParsedLoaderLog {
  const snapDate = new Date(snapshotIso);
  const snapTimeStr = `${String(snapDate.getHours()).padStart(2, '0')}:${String(
    snapDate.getMinutes()
  ).padStart(2, '0')}:${String(snapDate.getSeconds()).padStart(2, '0')}`;

  const mountedCaks = new Set<string>();
  const errors: string[] = [];
  const duplicateProviders: string[] = [];
  const matchedLines: string[] = [];

  for (const line of logText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Filter out lines with [HH:MM:SS...] strictly earlier than snapshot time when same day
    const tsMatch = trimmed.match(/^\[(\d{2}:\d{2}:\d{2})/);
    if (tsMatch && tsMatch[1] < snapTimeStr) {
      // Only skip if log explicitly looks like same-session HH:MM:SS clock earlier than snapshot
      // (Note: midnight wrap is rare; keep if no timestamp)
      continue;
    }

    const cakMatches = trimmed.match(/[A-Za-z0-9_.-]+\.cak/gi);
    if (
      cakMatches &&
      (/mounted|accepted|committed|prepared|loaded|acceptedMods=/i.test(trimmed))
    ) {
      for (const c of cakMatches) mountedCaks.add(c);
      matchedLines.push(`${logName}: ${trimmed}`);
    }

    if (/duplicate provider|provider conflict|already registered/i.test(trimmed)) {
      duplicateProviders.push(`${logName}: ${trimmed}`);
      matchedLines.push(`${logName}: ${trimmed}`);
    }

    if (/\b(FATAL|ERROR|EXCEPTION|0xc0000005|FAILED addon|signature does not match)\b/i.test(trimmed)) {
      // Ignore harmless ForgeHook VRAM scanner info lines
      if (!/\[VRAM\] ERROR:/i.test(trimmed)) {
        errors.push(`${logName}: ${trimmed}`);
        matchedLines.push(`${logName}: ${trimmed}`);
      }
    }
  }

  return {
    logName,
    mountedCaks: Array.from(mountedCaks),
    errors,
    duplicateProviders,
    matchedLines: matchedLines.slice(0, 20),
  };
}

/**
 * Pure outcome evaluator: promotes to Runtime Verified or flags Crash + binary bisect split.
 */
export function evaluateLaunchOutcome(opts: {
  snapshot: LaunchSnapshot | null;
  crashEvent: ParsedCrashEvent | null;
  loaderLogs: ParsedLoaderLog[];
  cleanExitConfirmed: boolean;
}): RuntimeVerificationResult {
  if (!opts.snapshot) {
    return {
      status: 'no-snapshot',
      message: 'No test snapshot recorded yet. Click "Start Test Snapshot (Exhibition)" before launching.',
      faultingModule: null,
      exceptionCode: null,
      crashTimestamp: null,
      matchedLogLines: [],
      suspectModIds: [],
      bisectDisableIds: [],
      bisectSuggestion: null,
    };
  }

  const allErrors = opts.loaderLogs.flatMap((l) => l.errors);
  const allMatched = opts.loaderLogs.flatMap((l) => l.matchedLines).slice(0, 20);
  const allMounted = new Set(opts.loaderLogs.flatMap((l) => l.mountedCaks.map((c) => c.toLowerCase())));

  if (opts.crashEvent || allErrors.length > 0) {
    const suspects =
      opts.snapshot.newlyEnabledModIds.length > 0
        ? opts.snapshot.newlyEnabledModIds
        : opts.snapshot.enabledMods.map((m) => m.id);

    let bisectDisableIds: string[] = [];
    let bisectSuggestion: string | null = null;
    if (suspects.length === 1) {
      bisectDisableIds = [suspects[0]];
      const modName =
        opts.snapshot.enabledMods.find((m) => m.id === suspects[0])?.originalFilename ?? suspects[0];
      bisectSuggestion = `Pinpoint culprit: disable "${modName}" and retest.`;
    } else if (suspects.length >= 2) {
      const half = Math.ceil(suspects.length / 2);
      bisectDisableIds = suspects.slice(0, half);
      bisectSuggestion = `Binary bisect: disable ${half} of ${suspects.length} suspect mod(s) ("Disable Half & Retest").`;
    }

    return {
      status: 'crashed',
      message: opts.crashEvent
        ? `Crash detected (${opts.crashEvent.exceptionCode || 'Event 1000'}, module: ${opts.crashEvent.faultingModule || 'unknown'}).`
        : `Fatal loader error detected (${allErrors[0]}).`,
      faultingModule: opts.crashEvent?.faultingModule ?? null,
      exceptionCode: opts.crashEvent?.exceptionCode ?? null,
      crashTimestamp: opts.crashEvent?.timestamp ?? null,
      matchedLogLines: allMatched,
      suspectModIds: suspects,
      bisectDisableIds,
      bisectSuggestion,
    };
  }

  const hasLogMatch = opts.snapshot.enabledMods.some((m) =>
    m.cakFiles.some((c) => allMounted.has(c.toLowerCase()))
  );

  if (opts.cleanExitConfirmed || hasLogMatch) {
    return {
      status: 'verified',
      message: hasLogMatch
        ? 'Clean session + loader log confirmed mounted .cak archive(s).'
        : 'Clean Exhibition exit confirmed with zero crash events or fatal loader errors.',
      faultingModule: null,
      exceptionCode: null,
      crashTimestamp: null,
      matchedLogLines: allMatched,
      suspectModIds: [],
      bisectDisableIds: [],
      bisectSuggestion: null,
    };
  }

  return {
    status: 'unknown',
    message: 'No crash detected yet. Confirm clean Exhibition exit to promote enabled mods to Runtime Verified.',
    faultingModule: null,
    exceptionCode: null,
    crashTimestamp: null,
    matchedLogLines: allMatched,
    suspectModIds: [],
    bisectDisableIds: [],
    bisectSuggestion: null,
  };
}

export function startTestSnapshot(
  gameDir: string | null,
  buildId: string | null
): ActionResult<{ snapshotPath: string; snapshotAt: string; enabledCount: number }> {
  try {
    const staged = listStagedMods();
    const enabledMods = staged.filter((m) => m.enabled);
    const newlyEnabledModIds = enabledMods
      .filter((m) => m.runtimeStatus !== 'runtime-verified')
      .map((m) => m.id);

    const loaderFiles: Array<{ path: string; sha256: string }> = [];
    if (gameDir && fs.existsSync(gameDir)) {
      const dinput = path.join(gameDir, 'dinput8.dll');
      if (fs.existsSync(dinput)) {
        loaderFiles.push({ path: 'dinput8.dll', sha256: sha256File(dinput) });
      }
      const pluginsDir = path.join(gameDir, 'Plugins');
      if (fs.existsSync(pluginsDir)) {
        for (const f of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
          if (f.isFile() && /\.(dll|dlp|ftrib|asi)$/i.test(f.name)) {
            loaderFiles.push({
              path: `Plugins/${f.name}`,
              sha256: sha256File(path.join(pluginsDir, f.name)),
            });
          }
        }
      }
    }

    const snapshotAt = new Date().toISOString();
    const snapshot: LaunchSnapshot = {
      version: 1,
      snapshotAt,
      buildId: buildId ?? '27225470',
      enabledMods: enabledMods.map((m) => ({
        id: m.id,
        originalFilename: m.originalFilename,
        cakFiles: m.cakFiles,
        sha256: m.sha256,
      })),
      newlyEnabledModIds,
      loaderFiles,
    };

    const outPath = getLastLaunchSnapshotPath();
    fs.writeFileSync(outPath, JSON.stringify(snapshot, null, 2), 'utf8');
    return {
      ok: true,
      message: `Snapshot saved at ${new Date(snapshotAt).toLocaleTimeString()} • ${enabledMods.length} active staged mod(s) tracked — launch WWE 2K26 offline in Exhibition Mode now.`,
      data: { snapshotPath: outPath, snapshotAt, enabledCount: enabledMods.length },
    };
  } catch (err) {
    return {
      ok: false,
      message: `Could not save test snapshot: ${(err as Error).message}`,
    };
  }
}

async function queryEventViewerCrashes(snapshotIso: string): Promise<ParsedCrashEvent | null> {
  const psExe = path.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  );
  if (!fs.existsSync(psExe)) return null;

  const cmd =
    `Get-WinEvent -FilterHashtable @{LogName='Application'; Id=1000,1001; StartTime=[datetime]::Parse('${snapshotIso}')} -MaxEvents 15 -ErrorAction SilentlyContinue | ` +
    `Select-Object Id, TimeCreated, Message | ConvertTo-Json -Compress`;

  try {
    const { stdout } = await execFileAsync(
      psExe,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', cmd],
      { windowsHide: true, timeout: 10000 }
    );
    return parseEventViewerCrashOutput(stdout, snapshotIso);
  } catch {
    return null;
  }
}

export async function checkLastLaunchResult(
  gameDir: string | null,
  cleanExitConfirmed = false
): Promise<RuntimeVerificationResult & { staged: StagedModManifest[] }> {
  const snapPath = getLastLaunchSnapshotPath();
  if (!fs.existsSync(snapPath)) {
    const res = evaluateLaunchOutcome({
      snapshot: null,
      crashEvent: null,
      loaderLogs: [],
      cleanExitConfirmed,
    });
    return { ...res, staged: listStagedMods() };
  }

  const snapshot = JSON.parse(fs.readFileSync(snapPath, 'utf8')) as LaunchSnapshot;
  const loaderLogs: ParsedLoaderLog[] = [];

  if (gameDir && fs.existsSync(gameDir)) {
    const logDirs = [gameDir, path.join(gameDir, 'Plugins'), path.join(gameDir, 'logs')];
    for (const d of logDirs) {
      if (!fs.existsSync(d)) continue;
      for (const f of fs.readdirSync(d, { withFileTypes: true })) {
        if (!f.isFile() || !/\.(log|txt)$/i.test(f.name)) continue;
        if (!/cakehook|forgehook|datactrllink|loader|crash/i.test(f.name)) continue;
        try {
          const tail = readTailUtf8(path.join(d, f.name));
          loaderLogs.push(parseLoaderLogTail(tail, snapshot.snapshotAt, f.name));
        } catch {
          // Ignore unreadable log
        }
      }
    }
  }

  const crashEvent = await queryEventViewerCrashes(snapshot.snapshotAt);
  const outcome = evaluateLaunchOutcome({
    snapshot,
    crashEvent,
    loaderLogs,
    cleanExitConfirmed,
  });

  // Update staged mod manifests with outcome
  const staged = listStagedMods();
  for (const m of staged) {
    const mFile = path.join(m.stagedDir, 'manifest.json');
    if (!fs.existsSync(mFile)) continue;

    if (outcome.status === 'verified' && m.enabled) {
      m.runtimeStatus = 'runtime-verified';
      m.verifiedAt = new Date().toISOString();
      m.loaderLogMatched = outcome.matchedLogLines.length > 0;
      m.verificationMethod = m.loaderLogMatched ? 'log-confirmed' : 'clean-exit-confirmed';
      fs.writeFileSync(mFile, JSON.stringify(m, null, 2), 'utf8');
    } else if (outcome.status === 'crashed' && outcome.suspectModIds.includes(m.id)) {
      m.runtimeStatus = 'crashed-needs-review';
      fs.writeFileSync(mFile, JSON.stringify(m, null, 2), 'utf8');
    }
  }

  return { ...outcome, staged: listStagedMods() };
}

export function bisectDisableMods(ids: string[]): ActionResult & { staged: StagedModManifest[] } {
  let disabled = 0;
  for (const id of ids) {
    const res = disableStagedMod(id);
    if (res.ok) disabled++;
  }
  return {
    ok: true,
    message: `Disabled ${disabled} suspect mod(s) cleanly without touching stock or mods_override.cak.`,
    staged: listStagedMods(),
  };
}
