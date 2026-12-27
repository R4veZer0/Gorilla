import * as fs from 'fs';

export interface PeValidationResult {
  ok: boolean;
  sizeBytes: number;
  reason?: string;
}

/**
 * Validates that a local Windows executable is a regular non-empty file starting with PE MZ (0x4D 0x5A).
 */
export function isValidPeExecutable(filePath: string): PeValidationResult {
  if (!filePath || !fs.existsSync(filePath)) {
    return { ok: false, sizeBytes: 0, reason: 'File does not exist.' };
  }
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) {
    return { ok: false, sizeBytes: 0, reason: 'Path is not a regular file.' };
  }
  if (stat.size < 64) {
    return { ok: false, sizeBytes: stat.size, reason: `File is truncated (${stat.size} bytes).` };
  }
  const fd = fs.openSync(filePath, 'r');
  try {
    const header = Buffer.alloc(2);
    const bytesRead = fs.readSync(fd, header, 0, 2, 0);
    if (bytesRead < 2 || header[0] !== 0x4d || header[1] !== 0x5a) {
      return {
        ok: false,
        sizeBytes: stat.size,
        reason: 'Missing PE MZ (0x4D 0x5A) executable header.',
      };
    }
    return { ok: true, sizeBytes: stat.size };
  } finally {
    fs.closeSync(fd);
  }
}

export function escapePsSingleQuoted(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Builds a PowerShell command that removes Zone.Identifier (Unblock-File) and launches
 * an installer elevated via Start-Process -Verb RunAs -Wait -PassThru.
 * Omits -ArgumentList when args is empty to avoid PowerShell parameter validation errors.
 */
export function buildElevatedStartProcessCommand(exePath: string, args: string[]): string {
  const quotedExe = escapePsSingleQuoted(exePath);
  const unblock = `Unblock-File -LiteralPath ${quotedExe} -ErrorAction SilentlyContinue`;

  let startCmd = `Start-Process -FilePath ${quotedExe}`;
  if (args.length > 0) {
    const argString = args.join(' ');
    startCmd += ` -ArgumentList ${escapePsSingleQuoted(argString)}`;
  }
  startCmd += ' -Verb RunAs -Wait -PassThru';

  return [
    "$ErrorActionPreference = 'Stop'",
    unblock,
    'try {',
    `  $p = ${startCmd}`,
    '  Write-Output $p.ExitCode',
    '} catch [System.ComponentModel.Win32Exception] {',
    '  if ($_.Exception.NativeErrorCode -eq 1223) {',
    '    Write-Error "UAC_CANCELLED: Elevation was canceled by the user (1223)."',
    '    exit 1223',
    '  }',
    '  throw',
    '}',
  ].join('; ');
}

export function classifyRadInstallerError(
  err: { code?: number | string; message?: string; stderr?: string; exitCode?: number | null },
  radDir: string
): { cancelled: boolean; message: string } {
  const combined = [err.message, err.stderr].filter(Boolean).join(' | ');
  if (
    err.code === 1223 ||
    err.exitCode === 1223 ||
    /UAC_CANCELLED|1223|canceled by the user|cancelled by the user/i.test(combined)
  ) {
    return {
      cancelled: true,
      message:
        `RAD Video Tools installation was canceled at the Windows UAC prompt. ` +
        `Approve the prompt to install automatically, or run RADTools.exe manually from ${radDir}.`,
    };
  }
  if (typeof err.exitCode === 'number' && err.exitCode !== 0) {
    return {
      cancelled: false,
      message:
        `RADTools.exe exited with code ${err.exitCode}. ` +
        `You can open ${radDir} and run RADTools.exe manually, or select an existing radvideo64.exe in Updates.`,
    };
  }
  return {
    cancelled: false,
    message: `RADTools.exe elevated install failed: ${combined || 'Unknown error'}. Manual installer folder: ${radDir}`,
  };
}
