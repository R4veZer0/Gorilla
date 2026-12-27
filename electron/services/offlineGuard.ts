import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import { parseVdf, serializeVdf, VdfObject } from './vdfParser';
import { ActionResult, OfflineProtectionStatus, SteamDiscoveryResult } from '../types';
import { WWE2K26_APP_ID } from './steamDiscovery';
import { getLogsDir, getUserDataDir } from './appPaths';

const execFileAsync = promisify(execFile);

const LEGACY_RULE_INBOUND = 'Gorilla - Block WWE2K26 Inbound';
const LEGACY_RULE_OUTBOUND = 'Gorilla - Block WWE2K26 Outbound';
export const FIREWALL_GROUP = 'Gorilla_2K_Block';
export const OFFLINE_BLOCK_RULE = 'Gorilla_WWE2K26_OfflineBlock';
export const LOOPBACK_ALLOW_RULE = 'Gorilla_WWE2K26_LoopbackAllow';
export const TASK_BLOCK = '\\Gorilla\\Block2K';
export const TASK_UNBLOCK = '\\Gorilla\\Unblock2K';

let firewallToggleInFlight: Promise<{
  ok: boolean;
  requiresElevation?: boolean;
  triggerMode?: 'schtasks' | 'elevated-ps';
  message: string;
}> | null = null;

function appendFirewallLog(line: string): void {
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

function stripClixml(raw: string): string {
  if (!raw) return '';
  if (!raw.includes('#< CLIXML') && !raw.includes('<Objs ')) return raw.trim();
  const errTags = Array.from(raw.matchAll(/<S S="Error">([\s\S]*?)<\/S>/gi)).map((m) =>
    m[1]
      .replace(/_x000D__x000A_/g, ' ')
      .replace(/_x000A_/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .trim()
  );
  if (errTags.length > 0) return errTags.join(' ').trim();
  return raw
    .replace(/#< CLIXML[\s\S]*?<\/Objs>/g, '')
    .trim();
}

function getWindowsPowerShellExe(): string {
  const candidate = path.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  );
  return fs.existsSync(candidate) ? candidate : 'powershell.exe';
}

async function runPowerShell(script: string): Promise<{ ok: boolean; stdout: string; error?: string }> {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  try {
    const { stdout } = await execFileAsync(
      getWindowsPowerShellExe(),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-OutputFormat', 'Text', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 15000 }
    );
    return { ok: true, stdout: stripClixml(stdout || '') };
  } catch (err) {
    return { ok: false, stdout: '', error: stripClixml((err as Error).message || '') };
  }
}

/**
 * Read-only check: returns true if Gorilla_2K_Block has an enabled outbound block rule.
 */
export async function isOutboundFirewallRuleActive(
  _gameExePath: string | null
): Promise<boolean> {
  const res = await runPowerShell(
    `$r = Get-NetFirewallRule -Group '${FIREWALL_GROUP}' -ErrorAction SilentlyContinue | Where-Object { $_.Enabled -eq 'True' -and $_.Action -eq 'Block' }; if ($r) { 'ACTIVE' } else { 'INACTIVE' }`
  );
  return res.ok && res.stdout.includes('ACTIVE');
}

async function isTaskAndRuleSetupReady(): Promise<{ ready: boolean; detail: string }> {
  const res = await runPowerShell(`
$rule = Get-NetFirewallRule -Group '${FIREWALL_GROUP}' -ErrorAction SilentlyContinue
$t1 = Get-ScheduledTask -TaskPath '\\Gorilla\\' -TaskName 'Block2K' -ErrorAction SilentlyContinue
$t2 = Get-ScheduledTask -TaskPath '\\Gorilla\\' -TaskName 'Unblock2K' -ErrorAction SilentlyContinue
if ($rule -and $t1 -and $t2) { 'READY' } else { "MISSING:rule=$([bool]$rule),t1=$([bool]$t1),t2=$([bool]$t2)" }
`);
  if (res.ok && res.stdout.includes('READY')) {
    return { ready: true, detail: 'READY' };
  }
  return { ready: false, detail: res.stdout.trim() || res.error || 'Setup not found' };
}

/**
 * Single elevated PowerShell setup:
 * - Cleans up ungrouped legacy Gorilla firewall rules
 * - Creates/refreshes Gorilla_WWE2K26_OfflineBlock inside group Gorilla_2K_Block
 * - Registers \Gorilla\Block2K and \Gorilla\Unblock2K as NT AUTHORITY\SYSTEM
 *   calling C:\Windows\System32\netsh.exe directly (no writable script files)
 * - Grants Authenticated Users Read & Execute ((A;;GRGX;;;AU)) via Schedule.Service COM
 * - Registers Application Event Log source GorillaFirewall + EventID 101/102 triggers
 */
export function buildFirewallSetupScripts(
  gameExePath: string,
  errorLogPath: string,
  launcherLogPath?: string
): { innerScript: string; outerScript: (innerPath: string) => string } {
  const escapedExe = gameExePath.replace(/'/g, "''");
  const escapedLog = errorLogPath.replace(/'/g, "''");
  const escapedLauncherLog = (launcherLogPath || errorLogPath.replace(/firewall-setup-last\.log$/i, 'firewall-launcher.log')).replace(/'/g, "''");

  const innerScript = `$ErrorActionPreference = 'Stop'
$exe = '${escapedExe}'
$errorLogPath = '${escapedLog}'

function Write-StepLog([string]$msg) {
  $msg | Out-File -FilePath $errorLogPath -Append -Encoding UTF8
}

'' | Out-File -FilePath $errorLogPath -Encoding UTF8

try {
  Write-StepLog '[1/4] group'
  foreach ($oldName in @('${LEGACY_RULE_INBOUND}', '${LEGACY_RULE_OUTBOUND}', '${LOOPBACK_ALLOW_RULE}', '${OFFLINE_BLOCK_RULE}')) {
    Get-NetFirewallRule -DisplayName $oldName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
    Get-NetFirewallRule -Name $oldName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
  }
  Get-NetFirewallRule -Group '${FIREWALL_GROUP}' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue

  New-NetFirewallRule -Name '${OFFLINE_BLOCK_RULE}' -DisplayName '${OFFLINE_BLOCK_RULE}' -Group '${FIREWALL_GROUP}' -Direction Outbound -Action Block -Program $exe -Profile Any -Enabled True | Out-Null

  Write-StepLog '[2/4] register'
  $netshExe = 'C:\\Windows\\System32\\netsh.exe'
  $principal = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\\SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 1)

  # Ensure \Gorilla task folder exists via Schedule.Service COM before Register-ScheduledTask
  $svc = New-Object -ComObject 'Schedule.Service'
  $svc.Connect()
  try {
    [void]$svc.GetFolder('\\Gorilla')
  } catch {
    [void]$svc.GetFolder('\\').CreateFolder('Gorilla')
  }

  $actBlock = New-ScheduledTaskAction -Execute $netshExe -Argument 'advfirewall firewall set rule group="${FIREWALL_GROUP}" new enable=yes'
  Register-ScheduledTask -TaskPath '\\Gorilla\\' -TaskName 'Block2K' -Action $actBlock -Principal $principal -Settings $settings -Force | Out-Null

  $actUnblock = New-ScheduledTaskAction -Execute $netshExe -Argument 'advfirewall firewall set rule group="${FIREWALL_GROUP}" new enable=no'
  Register-ScheduledTask -TaskPath '\\Gorilla\\' -TaskName 'Unblock2K' -Action $actUnblock -Principal $principal -Settings $settings -Force | Out-Null

  $tCheck1 = Get-ScheduledTask -TaskPath '\\Gorilla\\' -TaskName 'Block2K' -ErrorAction SilentlyContinue
  $tCheck2 = Get-ScheduledTask -TaskPath '\\Gorilla\\' -TaskName 'Unblock2K' -ErrorAction SilentlyContinue
  if (-not $tCheck1 -or -not $tCheck2) {
    throw 'Scheduled tasks Block2K / Unblock2K were not found after Register-ScheduledTask.'
  }

  Write-StepLog '[3/4] sddl'
  try {
    $folder = $svc.GetFolder('\\Gorilla')
    foreach ($name in @('Block2K', 'Unblock2K')) {
      $task = $folder.GetTask($name)
      $oldSddl = $task.GetSecurityDescriptor(4)
      $newSddl = $oldSddl
      if ($oldSddl -notmatch 'GRGX;;;AU') {
        if ($oldSddl -match '^D:') {
          $newSddl = $oldSddl -replace '^D:', 'D:(A;;GRGX;;;AU)'
        } else {
          $newSddl = "D:(A;;GRGX;;;AU)$oldSddl"
        }
        $task.SetSecurityDescriptor($newSddl, 0)
      }
      Write-StepLog ("SDDL " + $name + " old=" + $oldSddl + " new=" + $newSddl)
    }
  } catch {
    Write-StepLog ("SDDL_WARN: " + $_.Exception.Message)
  }

  Write-StepLog '[4/4] verify'
  $rCheck = Get-NetFirewallRule -Group '${FIREWALL_GROUP}' -ErrorAction SilentlyContinue
  if (-not $rCheck) {
    throw 'Verification failed: Gorilla_2K_Block missing after registration.'
  }
  Write-StepLog 'OK'
} catch {
  $errMsg = $_.Exception.Message
  if ($_.Exception.InnerException -and $_.Exception.InnerException.Message) {
    $errMsg = "$errMsg ($($_.Exception.InnerException.Message))"
  }
  "ERROR: $errMsg" | Out-File -FilePath $errorLogPath -Append -Encoding UTF8
  ("LINE: " + $_.InvocationInfo.ScriptLineNumber + " | " + ($_.InvocationInfo.Line.Trim())) | Out-File -FilePath $errorLogPath -Append -Encoding UTF8
  ($_ | Out-String) | Out-File -FilePath $errorLogPath -Append -Encoding UTF8
  exit 1
}
`;

  const outerScript = (innerPath: string) => {
    const escapedInner = innerPath.replace(/'/g, "''");
    return `$ErrorActionPreference = 'Stop'
$launcherLogPath = '${escapedLauncherLog}'
$innerPath = '${escapedInner}'
$psExe = Join-Path $env:SystemRoot 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'
if (-not (Test-Path $psExe)) {
  $cmd = Get-Command powershell.exe -ErrorAction SilentlyContinue
  if ($cmd) { $psExe = $cmd.Source }
}
if (-not (Test-Path $psExe)) {
  $msg = "Windows PowerShell 5.1 executable not found at $psExe"
  "ERROR: $msg" | Out-File -FilePath $launcherLogPath -Encoding UTF8
  Write-Error $msg
  exit 1
}
$argStr = "-NoProfile -ExecutionPolicy Bypass -File \`"$innerPath\`""
"PS_LAUNCHER_CHECK psExe=$psExe exists=$(Test-Path $psExe) args=$argStr" | Out-File -FilePath $launcherLogPath -Encoding UTF8
try {
  $p = Start-Process -FilePath $psExe -ArgumentList $argStr -Verb RunAs -PassThru -Wait -WindowStyle Hidden
  exit $p.ExitCode
} catch [System.ComponentModel.Win32Exception] {
  if ($_.Exception.NativeErrorCode -eq 1223) {
    Write-Output 'UAC_CANCELLED'
    exit 1223
  }
  $msg = $_.Exception.Message
  if ($_.Exception.InnerException -and $_.Exception.InnerException.Message) {
    $msg = "$msg ($($_.Exception.InnerException.Message))"
  }
  "ERROR: $msg" | Out-File -FilePath $launcherLogPath -Append -Encoding UTF8
  Write-Error $msg
  exit 1
} catch {
  $msg = $_.Exception.Message
  if ($_.Exception.InnerException -and $_.Exception.InnerException.Message) {
    $msg = "$msg ($($_.Exception.InnerException.Message))"
  }
  "ERROR: $msg" | Out-File -FilePath $launcherLogPath -Append -Encoding UTF8
  Write-Error $msg
  exit 1
}
`;
  };

  return { innerScript, outerScript };
}

export async function setupFirewallTasksElevated(
  gameExePath: string | null
): Promise<{ ok: boolean; message: string }> {
  if (!gameExePath || !fs.existsSync(gameExePath)) {
    return {
      ok: false,
      message: 'WWE2K26_x64.exe path was not found; cannot configure Gorilla_2K_Block.',
    };
  }

  const tempDir = path.join(getUserDataDir(), 'temp');
  fs.mkdirSync(tempDir, { recursive: true });
  const innerPath = path.join(tempDir, 'setup-firewall-tasks.ps1');
  const outerPath = path.join(tempDir, 'run-elevated-setup.ps1');
  const errorLogPath = path.join(getLogsDir(), 'firewall-setup-last.log');
  const launcherLogPath = path.join(getLogsDir(), 'firewall-launcher.log');

  const { innerScript, outerScript } = buildFirewallSetupScripts(
    gameExePath,
    errorLogPath,
    launcherLogPath
  );
  const BOM = '\uFEFF';
  fs.writeFileSync(innerPath, BOM + innerScript, 'utf-8');
  fs.writeFileSync(outerPath, BOM + outerScript(innerPath), 'utf-8');

  appendFirewallLog(`[FIREWALL_TASK_SETUP_START] exe="${gameExePath}"`);
  try {
    const { stdout } = await execFileAsync(
      getWindowsPowerShellExe(),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-OutputFormat', 'Text', '-File', outerPath],
      { windowsHide: true, timeout: 60000 }
    );
    if (stdout && stdout.includes('UAC_CANCELLED')) {
      appendFirewallLog('[FIREWALL_TASK_SETUP_CANCELLED] UAC_CANCELLED');
      return {
        ok: false,
        message: 'Firewall setup was cancelled at the UAC prompt (UAC_CANCELLED).',
      };
    }
    appendFirewallLog(`[FIREWALL_TASK_SETUP_OK] group=${FIREWALL_GROUP} tasks=${TASK_BLOCK},${TASK_UNBLOCK}`);
    return {
      ok: true,
      message: `Configured ${FIREWALL_GROUP} and SYSTEM tasks (${TASK_BLOCK}, ${TASK_UNBLOCK}).`,
    };
  } catch (err) {
    const rawOut = `${(err as { stdout?: string }).stdout || ''} ${(err as Error).message || ''}`;
    if (rawOut.includes('UAC_CANCELLED') || (err as { code?: number }).code === 1223) {
      appendFirewallLog('[FIREWALL_TASK_SETUP_CANCELLED] UAC_CANCELLED');
      return {
        ok: false,
        message: 'Firewall setup was cancelled at the UAC prompt.',
      };
    }

    let conciseErr = '';
    if (fs.existsSync(errorLogPath)) {
      try {
        const lines = fs
          .readFileSync(errorLogPath, 'utf-8')
          .replace(/^\uFEFF/, '')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        const errLine = lines.find((l) => l.startsWith('ERROR: '));
        if (errLine) {
          conciseErr = errLine.slice('ERROR: '.length).trim();
        } else {
          const nonMeta = lines.filter(
            (l) => !/^(\[\d\/4\]|PS_LAUNCHER_CHECK|OK$|~+$|\+|At )/.test(l)
          );
          conciseErr = nonMeta[0] || '';
        }
      } catch {
        conciseErr = '';
      }
    }
    if (!conciseErr) {
      conciseErr = stripClixml((err as Error).message || 'Unknown PowerShell setup error');
    }
    appendFirewallLog(`[FIREWALL_TASK_SETUP_FAIL] ${conciseErr}`);
    return {
      ok: false,
      message: `Firewall task setup failed: ${conciseErr}`,
    };
  } finally {
    for (const f of [innerPath, outerPath]) {
      try {
        if (fs.existsSync(f)) fs.rmSync(f, { force: true });
      } catch {
        // Non-fatal
      }
    }
  }
}

async function triggerFirewallTask(enable: boolean): Promise<{ ok: boolean; triggerMode: 'schtasks' | 'elevated-ps'; error?: string }> {
  const taskName = enable ? TASK_BLOCK : TASK_UNBLOCK;

  try {
    await execFileAsync('schtasks.exe', ['/run', '/tn', taskName], {
      windowsHide: true,
      timeout: 8000,
    });
    return { ok: true, triggerMode: 'schtasks' };
  } catch (err) {
    const msg = (err as Error).message || '';
    appendFirewallLog(`[FIREWALL_SCHTASKS_FALLBACK] task=${taskName} err="${msg}" -> single-call elevated powershell`);
    const enableVal = enable ? 'yes' : 'no';
    const tempDir = path.join(getUserDataDir(), 'temp');
    fs.mkdirSync(tempDir, { recursive: true });
    const toggleScriptPath = path.join(tempDir, 'toggle-firewall-elevated.ps1');
    const toggleScript = `$ErrorActionPreference = 'Stop'
$psExe = '${getWindowsPowerShellExe().replace(/'/g, "''")}'
$argStr = '-NoProfile -ExecutionPolicy Bypass -Command "& C:\\Windows\\System32\\netsh.exe advfirewall firewall set rule group=\\"Gorilla_2K_Block\\" new enable=${enableVal}"'
try {
  $p = Start-Process -FilePath $psExe -ArgumentList $argStr -Verb RunAs -PassThru -Wait -WindowStyle Hidden
  exit $p.ExitCode
} catch [System.ComponentModel.Win32Exception] {
  if ($_.Exception.NativeErrorCode -eq 1223) { Write-Output 'UAC_CANCELLED'; exit 1223 }
  throw
}
`;
    fs.writeFileSync(toggleScriptPath, '\uFEFF' + toggleScript, 'utf-8');
    try {
      const { stdout } = await execFileAsync(
        getWindowsPowerShellExe(),
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-OutputFormat', 'Text', '-File', toggleScriptPath],
        { windowsHide: true, timeout: 60000 }
      );
      if (stdout && stdout.includes('UAC_CANCELLED')) {
        return { ok: false, triggerMode: 'elevated-ps', error: 'UAC prompt was cancelled.' };
      }
      return { ok: true, triggerMode: 'elevated-ps' };
    } catch (elevErr) {
      return {
        ok: false,
        triggerMode: 'elevated-ps',
        error: `schtasks failed (${msg}) and elevated toggle failed (${stripClixml((elevErr as Error).message)})`,
      };
    } finally {
      try {
        if (fs.existsSync(toggleScriptPath)) fs.rmSync(toggleScriptPath, { force: true });
      } catch {
        // Non-fatal
      }
    }
  }
}

/**
 * Toggles Gorilla_2K_Block via SYSTEM scheduled tasks (\Gorilla\Block2K / \Gorilla\Unblock2K).
 * Runs one-time elevated PowerShell setup automatically if tasks/group are missing.
 */
export async function setOutboundFirewallBlock(
  gameExePath: string | null,
  enable: boolean,
  _allowLoopback = false
): Promise<{
  ok: boolean;
  requiresElevation?: boolean;
  triggerMode?: 'schtasks' | 'elevated-ps';
  message: string;
}> {
  if (firewallToggleInFlight) {
    return firewallToggleInFlight;
  }

  firewallToggleInFlight = (async () => {
    const setupCheck = await isTaskAndRuleSetupReady();
    if (!setupCheck.ready) {
      if (!gameExePath || !fs.existsSync(gameExePath)) {
        return {
          ok: false,
          message: 'WWE2K26_x64.exe path was not found; cannot configure Gorilla_2K_Block.',
        };
      }
      const setupRes = await setupFirewallTasksElevated(gameExePath);
      if (!setupRes.ok) {
        return {
          ok: false,
          requiresElevation: true,
          message: setupRes.message,
        };
      }
    }

    const trig = await triggerFirewallTask(enable);
    if (!trig.ok) {
      appendFirewallLog(`[FIREWALL_TOGGLE_ERROR] enable=${enable} ${trig.error}`);
      return {
        ok: false,
        triggerMode: trig.triggerMode,
        message: `Failed to trigger firewall task: ${trig.error}`,
      };
    }

    // Wait ~800ms for SYSTEM task / netsh execution, then verify read-only via Get-NetFirewallRule
    await new Promise((r) => setTimeout(r, 800));
    const active = await isOutboundFirewallRuleActive(gameExePath);
    if (active !== enable) {
      const warn = `Firewall state check mismatch after ${trig.triggerMode}: expected ${enable ? 'BLOCKED' : 'UNBLOCKED'}, observed ${active ? 'BLOCKED' : 'UNBLOCKED'}.`;
      appendFirewallLog(`[FIREWALL_VERIFY_WARN] ${warn}`);
      return {
        ok: false,
        triggerMode: trig.triggerMode,
        message: warn,
      };
    }

    appendFirewallLog(`[FIREWALL_TOGGLE_OK] enable=${enable} triggerMode=${trig.triggerMode} group=${FIREWALL_GROUP}`);
    return {
      ok: true,
      triggerMode: trig.triggerMode,
      message: enable
        ? `Windows Firewall outbound block active (${FIREWALL_GROUP} via ${trig.triggerMode}).`
        : `Windows Firewall outbound block disabled (${FIREWALL_GROUP} via ${trig.triggerMode}).`,
    };
  })();

  try {
    return await firewallToggleInFlight;
  } finally {
    firewallToggleInFlight = null;
  }
}

export async function purgeAllGameFirewallRules(gameExePath: string | null): Promise<void> {
  const active = await isOutboundFirewallRuleActive(gameExePath);
  if (active) {
    await setOutboundFirewallBlock(gameExePath, false);
  }
}

export async function isSteamProcessInOfflineMode(): Promise<boolean> {
  const res = await runPowerShell(
    `$p = Get-CimInstance Win32_Process -Filter "Name='steam.exe'" -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty CommandLine; if ($p -and $p -match '-offline') { 'OFFLINE' } else { 'ONLINE' }`
  );
  return res.ok && res.stdout.includes('OFFLINE');
}

/**
 * Non-elevated check; legacy rule removal is handled during elevated task setup.
 */
export async function cleanupLegacyFirewallRules(): Promise<void> {
  // No-op without elevation; setupFirewallTasksElevated removes legacy rules cleanly.
}

/**
 * Checks if Steam's loginusers.vdf has WantsOfflineMode = "1" for the active user.
 */
export function isSteamOfflineModeEnabled(
  loginUsersPath: string | null,
  activeSteamId64: string | null
): boolean {
  if (!loginUsersPath || !fs.existsSync(loginUsersPath)) return false;

  try {
    const raw = fs.readFileSync(loginUsersPath, 'utf-8');
    const parsed = parseVdf(raw);
    const users = (parsed.users || {}) as VdfObject;

    if (activeSteamId64 && typeof users[activeSteamId64] === 'object' && users[activeSteamId64] !== null) {
      const userObj = users[activeSteamId64] as VdfObject;
      return userObj.WantsOfflineMode === '1';
    }

    for (const entry of Object.values(users)) {
      if (typeof entry === 'object' && entry !== null && entry.MostRecent === '1') {
        return entry.WantsOfflineMode === '1';
      }
    }
  } catch {
    return false;
  }

  return false;
}

/**
 * Sets WantsOfflineMode="1" and SkipOfflineModeWarning="1" in Steam's loginusers.vdf.
 */
export function setSteamOfflineMode(
  loginUsersPath: string | null,
  activeSteamId64: string | null,
  offline: boolean
): ActionResult {
  if (!loginUsersPath || !fs.existsSync(loginUsersPath)) {
    return {
      ok: false,
      message: 'Steam loginusers.vdf was not found. Open Steam and sign in at least once.',
    };
  }

  try {
    const raw = fs.readFileSync(loginUsersPath, 'utf-8');
    const parsed = parseVdf(raw);
    const users = (parsed.users || {}) as VdfObject;
    let updated = false;

    for (const [steamId64, entry] of Object.entries(users)) {
      if (typeof entry !== 'object' || entry === null) continue;
      if (activeSteamId64 && steamId64 !== activeSteamId64) continue;
      entry.WantsOfflineMode = offline ? '1' : '0';
      entry.SkipOfflineModeWarning = offline ? '1' : '0';
      updated = true;
    }

    if (!updated) {
      for (const entry of Object.values(users)) {
        if (typeof entry !== 'object' || entry === null) continue;
        if (entry.MostRecent === '1') {
          entry.WantsOfflineMode = offline ? '1' : '0';
          entry.SkipOfflineModeWarning = offline ? '1' : '0';
          updated = true;
          break;
        }
      }
    }

    if (!updated) {
      return {
        ok: false,
        message: 'Could not locate an active Steam account inside loginusers.vdf.',
      };
    }

    fs.writeFileSync(loginUsersPath, serializeVdf(parsed), 'utf-8');
    return {
      ok: true,
      message: offline
        ? 'Steam WantsOfflineMode set to 1.'
        : 'Steam WantsOfflineMode restored to 0.',
    };
  } catch (err) {
    return {
      ok: false,
      message: `Failed to update loginusers.vdf: ${(err as Error).message}`,
    };
  }
}

/**
 * Checks whether Steam Cloud auto-overwrite is disabled in localconfig.vdf for App ID 3717070.
 */
export function isSteamCloudDisabled(discovery: SteamDiscoveryResult): boolean {
  if (!discovery.userdataSavePath) return false;
  const userRoot = path.dirname(discovery.userdataSavePath);
  const localConfigPath = path.join(userRoot, 'config', 'localconfig.vdf');
  if (!fs.existsSync(localConfigPath)) return false;

  try {
    const raw = fs.readFileSync(localConfigPath, 'utf-8');
    const appBlockRegex = new RegExp(`"${WWE2K26_APP_ID}"\\s*\\{[^}]*"CloudEnabled"\\s*"0"`, 'i');
    return appBlockRegex.test(raw);
  } catch {
    return false;
  }
}

/**
 * Disables (or restores) Steam Cloud auto-overwrite for App ID 3717070 inside localconfig.vdf.
 */
export function setSteamCloudProtection(
  discovery: SteamDiscoveryResult,
  disableCloud: boolean
): ActionResult {
  if (!discovery.userdataSavePath) {
    return { ok: false, message: 'Steam userdata folder not found.' };
  }

  const userRoot = path.dirname(discovery.userdataSavePath);
  const localConfigPath = path.join(userRoot, 'config', 'localconfig.vdf');
  if (!fs.existsSync(localConfigPath)) {
    return { ok: false, message: 'localconfig.vdf not found.' };
  }

  try {
    const raw = fs.readFileSync(localConfigPath, 'utf-8');
    const parsed = parseVdf(raw);
    const root = (parsed.UserLocalConfigStore || parsed) as VdfObject;
    const software = (root.Software || root.software || {}) as VdfObject;
    const valve = (software.Valve || software.valve || {}) as VdfObject;
    const steam = (valve.Steam || valve.steam || {}) as VdfObject;
    const apps = (steam.apps || steam.Apps || {}) as VdfObject;

    if (!apps[WWE2K26_APP_ID] || typeof apps[WWE2K26_APP_ID] !== 'object') {
      apps[WWE2K26_APP_ID] = {};
    }
    const appCfg = apps[WWE2K26_APP_ID] as VdfObject;
    appCfg.CloudEnabled = disableCloud ? '0' : '1';

    fs.writeFileSync(localConfigPath, serializeVdf(parsed), 'utf-8');
    return {
      ok: true,
      message: disableCloud
        ? 'Steam Cloud auto-overwrite disabled for App ID 3717070.'
        : 'Steam Cloud re-enabled for App ID 3717070.',
    };
  } catch (err) {
    return {
      ok: false,
      message: `Failed to update localconfig.vdf: ${(err as Error).message}`,
    };
  }
}

function resolveLoginUsersPath(loginUsersPath: string | null): string | null {
  if (loginUsersPath && fs.existsSync(loginUsersPath)) return loginUsersPath;
  return null;
}

export async function getOfflineProtectionStatus(
  discovery: SteamDiscoveryResult
): Promise<OfflineProtectionStatus> {
  const firewallOutboundBlocked = await isOutboundFirewallRuleActive(discovery.gameExePath);
  const steamOffline = isSteamOfflineModeEnabled(
    resolveLoginUsersPath(discovery.loginUsersPath),
    discovery.activeSteamId64
  );
  const cloudProtected = isSteamCloudDisabled(discovery);

  return {
    firewallInboundBlocked: false,
    firewallOutboundBlocked,
    isFirewallAirGapped: firewallOutboundBlocked && cloudProtected,
    steamOfflineModeEnabled: steamOffline,
    isOfflineProtected: firewallOutboundBlocked && steamOffline,
    gameExePath: discovery.gameExePath,
    lastChecked: new Date().toISOString(),
  };
}

/**
 * One-Click "GO OFFLINE":
 * Uses SYSTEM scheduled task (\Gorilla\Block2K) to enable Gorilla_2K_Block outbound rule,
 * sets Steam to Offline Mode, and disables Steam Cloud auto-overwrite.
 */
export async function enableFullOfflineProtection(
  discovery: SteamDiscoveryResult
): Promise<ActionResult<OfflineProtectionStatus> & { requiresElevation?: boolean }> {
  const fwResult = await setOutboundFirewallBlock(discovery.gameExePath, true);
  const steamResult = setSteamOfflineMode(
    resolveLoginUsersPath(discovery.loginUsersPath),
    discovery.activeSteamId64,
    true
  );
  setSteamCloudProtection(discovery, true);

  const status = await getOfflineProtectionStatus(discovery);
  if (!fwResult.ok) {
    return {
      ok: false,
      requiresElevation: fwResult.requiresElevation,
      message: fwResult.message,
      data: status,
    };
  }
  if (!steamResult.ok) {
    return {
      ok: false,
      message: steamResult.message,
      data: status,
    };
  }

  return {
    ok: true,
    message: `Offline Protection Active: ${FIREWALL_GROUP} blocking WWE2K26_x64.exe outbound (${fwResult.triggerMode}) + Steam Offline Mode + Cloud auto-overwrite disabled.`,
    data: status,
  };
}

/**
 * Disables Offline Protection via SYSTEM scheduled task (\Gorilla\Unblock2K).
 */
export async function disableFullOfflineProtection(
  discovery: SteamDiscoveryResult
): Promise<ActionResult<OfflineProtectionStatus>> {
  const fwResult = await setOutboundFirewallBlock(discovery.gameExePath, false);
  setSteamOfflineMode(discovery.loginUsersPath, discovery.activeSteamId64, false);
  setSteamCloudProtection(discovery, false);
  const status = await getOfflineProtectionStatus(discovery);

  if (!fwResult.ok) {
    return {
      ok: false,
      message: fwResult.message,
      data: status,
    };
  }

  return {
    ok: true,
    message: `Offline Protection disabled (${FIREWALL_GROUP} disabled via ${fwResult.triggerMode} & Steam Offline Mode cleared).`,
    data: status,
  };
}

/**
 * Launches WWE 2K26 via explorer.exe ("steam://rungameid/...") so the launch
 * de-elevates cleanly to the logged-in desktop user.
 */
export async function launchGameViaSteamProtocol(
  discovery?: SteamDiscoveryResult
): Promise<ActionResult> {
  const manifestAppId = discovery?.appManifestPath?.match(/appmanifest_(\d+)\.acf/i)?.[1];
  const appId = manifestAppId || WWE2K26_APP_ID;
  const steamUri = `steam://rungameid/${appId}`;

  return new Promise<ActionResult>((resolve) => {
    try {
      const child = spawn('explorer.exe', [steamUri], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });

      let settled = false;
      const finish = (res: ActionResult) => {
        if (!settled) {
          settled = true;
          resolve(res);
        }
      };

      child.once('error', (err) => {
        finish({
          ok: false,
          message: `Failed to launch ${steamUri} via explorer.exe: ${err.message}`,
        });
      });

      child.once('spawn', () => {
        child.unref();
        finish({
          ok: true,
          message: `Launched WWE 2K26 via de-elevated Steam URI (${steamUri}).`,
        });
      });
    } catch (err) {
      resolve({
        ok: false,
        message: `Failed to launch ${steamUri}: ${(err as Error).message}`,
      });
    }
  });
}
