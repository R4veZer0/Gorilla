import { execFile } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import { ProcessHookState, SteamDiscoveryResult } from '../types';

const execFileAsync = promisify(execFile);

const POLL_INTERVAL_MS = 2000;
const HOOK_CACHE_FILE = 'hook-cache.json';

// PowerShell + Win32 QueryFullProcessImageNameW detector:
// Matches either processes with *WWE2K26* in their name/path OR processes carrying SteamAppId=3717070.
const DETECT_PS_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class Win32Proc {
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool QueryFullProcessImageNameW(IntPtr hProcess, int flags, StringBuilder exeName, ref int size);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool CloseHandle(IntPtr hObject);
    public static string GetFullPath(int pid) {
        IntPtr h = OpenProcess(0x1000, false, pid);
        if (h == IntPtr.Zero) return null;
        try {
            StringBuilder sb = new StringBuilder(1024);
            int size = sb.Capacity;
            if (QueryFullProcessImageNameW(h, 0, sb, ref size)) return sb.ToString();
            return null;
        } finally {
            CloseHandle(h);
        }
    }
}
"@

$found = $null
$procs = Get-CimInstance Win32_Process | Where-Object {
    $_.Name -like '*WWE2K26*' -or
    $_.CommandLine -like '*3717070*' -or
    $_.ExecutablePath -like '*WWE2K26*'
}

foreach ($p in $procs) {
    if ($p.Name -match '^(steam|steamwebhelper|gorilla|powershell|cmd|conhost)') { continue }
    $full = [Win32Proc]::GetFullPath([int]$p.ProcessId)
    if (-not $full) { $full = $p.ExecutablePath }
    if ($full) {
        $via = if ($p.CommandLine -like '*3717070*') { 'steam_appid' } else { 'exe_pattern' }
        $found = @{ pid = [int]$p.ProcessId; exePath = $full; via = $via }
        break
    }
}

if (-not $found) {
    $steamApp = (Get-ItemProperty -Path 'HKCU:\Software\Valve\Steam' -Name 'RunningAppID' -ErrorAction SilentlyContinue).RunningAppID
    if ($steamApp -eq 3717070) {
        $candidates = Get-Process | Where-Object { $_.ProcessName -like '*WWE*' }
        foreach ($c in $candidates) {
            $full = [Win32Proc]::GetFullPath([int]$c.Id)
            if ($full) {
                $found = @{ pid = [int]$c.Id; exePath = $full; via = 'steam_appid' }
                break
            }
        }
    }
}

if ($found) { $found | ConvertTo-Json -Compress }
`;

let currentHookState: ProcessHookState = {
  status: 'unhooked',
  isRunning: false,
  pid: null,
  exePath: null,
  exeName: null,
  gameDir: null,
  detectedVia: null,
  lastSeenAt: null,
};

let pollTimer: NodeJS.Timeout | null = null;
let isPolling = false;
let cachedStagingPath: string | null = null;

function getCacheFilePath(stagingPath: string): string {
  return path.join(stagingPath, HOOK_CACHE_FILE);
}

export function loadHookCache(stagingPath: string): ProcessHookState | null {
  const p = getCacheFilePath(stagingPath);
  if (!fs.existsSync(p)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf-8'));
    if (raw && typeof raw.exePath === 'string' && fs.existsSync(raw.exePath)) {
      return {
        status: 'cached',
        isRunning: false,
        pid: null,
        exePath: raw.exePath,
        exeName: path.basename(raw.exePath),
        gameDir: raw.gameDir || path.dirname(raw.exePath),
        detectedVia: 'cache',
        lastSeenAt: raw.lastSeenAt || null,
      };
    }
  } catch {
    // Ignore malformed cache
  }
  return null;
}

function saveHookCache(stagingPath: string, state: ProcessHookState): void {
  if (!state.exePath || !state.gameDir) return;
  try {
    fs.mkdirSync(stagingPath, { recursive: true });
    fs.writeFileSync(
      getCacheFilePath(stagingPath),
      JSON.stringify(
        {
          exePath: state.exePath,
          exeName: state.exeName,
          gameDir: state.gameDir,
          detectedVia: state.detectedVia,
          lastSeenAt: state.lastSeenAt,
        },
        null,
        2
      ),
      'utf-8'
    );
  } catch {
    // Non-fatal
  }
}

export async function pollRunningGameProcess(): Promise<{
  pid: number;
  exePath: string;
  via: 'steam_appid' | 'exe_pattern';
} | null> {
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', DETECT_PS_SCRIPT],
      { windowsHide: true, timeout: 4500 }
    );
    const trimmed = stdout.trim();
    if (!trimmed) return null;
    const parsed = JSON.parse(trimmed);
    if (parsed && parsed.pid && parsed.exePath) {
      return {
        pid: Number(parsed.pid),
        exePath: path.normalize(String(parsed.exePath)),
        via: parsed.via === 'steam_appid' ? 'steam_appid' : 'exe_pattern',
      };
    }
  } catch {
    // Process not running or transient WMI error
  }
  return null;
}

export function getHookState(): ProcessHookState {
  return currentHookState;
}

export function startHookWatcher(
  stagingPath: string,
  onStateChanged: (next: ProcessHookState) => void
): ProcessHookState {
  cachedStagingPath = stagingPath;
  const cached = loadHookCache(stagingPath);
  if (cached) {
    currentHookState = cached;
  }

  const tick = async () => {
    if (isPolling) return;
    isPolling = true;
    try {
      const live = await pollRunningGameProcess();
      const prevSignature = `${currentHookState.status}:${currentHookState.pid}:${currentHookState.exePath}`;

      if (live) {
        const next: ProcessHookState = {
          status: 'hooked',
          isRunning: true,
          pid: live.pid,
          exePath: live.exePath,
          exeName: path.basename(live.exePath),
          gameDir: path.dirname(live.exePath),
          detectedVia: live.via,
          lastSeenAt: new Date().toISOString(),
        };
        currentHookState = next;
        if (cachedStagingPath) {
          saveHookCache(cachedStagingPath, next);
        }
      } else if (currentHookState.exePath && fs.existsSync(currentHookState.exePath)) {
        currentHookState = {
          ...currentHookState,
          status: 'cached',
          isRunning: false,
          pid: null,
        };
      } else {
        currentHookState = {
          status: 'unhooked',
          isRunning: false,
          pid: null,
          exePath: null,
          exeName: null,
          gameDir: null,
          detectedVia: null,
          lastSeenAt: null,
        };
      }

      const nextSignature = `${currentHookState.status}:${currentHookState.pid}:${currentHookState.exePath}`;
      if (nextSignature !== prevSignature) {
        onStateChanged(currentHookState);
      }
    } finally {
      isPolling = false;
    }
  };

  if (pollTimer) clearInterval(pollTimer);
  void tick();
  pollTimer = setInterval(() => {
    void tick();
  }, POLL_INTERVAL_MS);

  return currentHookState;
}

export function stopHookWatcher(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

/**
 * Waits up to timeoutMs for the live WWE 2K26 process to be hooked after Steam protocol launch.
 */
export async function waitForLiveHook(timeoutMs = 20000): Promise<ProcessHookState | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const live = await pollRunningGameProcess();
    if (live) {
      const next: ProcessHookState = {
        status: 'hooked',
        isRunning: true,
        pid: live.pid,
        exePath: live.exePath,
        exeName: path.basename(live.exePath),
        gameDir: path.dirname(live.exePath),
        detectedVia: live.via,
        lastSeenAt: new Date().toISOString(),
      };
      currentHookState = next;
      if (cachedStagingPath) {
        saveHookCache(cachedStagingPath, next);
      }
      return next;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return null;
}

/**
 * Merges live/cached hook paths into SteamDiscoveryResult so all Gorilla services
 * prioritize the hooked executable and root game directory without guessing filenames.
 */
export function mergeHookIntoDiscovery(
  discovery: SteamDiscoveryResult,
  hook: ProcessHookState
): SteamDiscoveryResult {
  if (!hook.exePath || !hook.gameDir) return discovery;
  if (!fs.existsSync(path.join(hook.gameDir, 'bakedfile01.cak'))) return discovery;
  return {
    ...discovery,
    gameFound: true,
    gameExePath: hook.exePath,
    gameInstallPath: hook.gameDir,
  };
}
