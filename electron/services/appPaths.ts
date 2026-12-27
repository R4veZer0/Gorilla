import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';

export function getUserDataDir(): string {
  const dir = app.getPath('userData');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getLogsDir(): string {
  const dir = path.join(getUserDataDir(), 'logs');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getEmulatorTrafficLogPath(): string {
  return path.join(getLogsDir(), 'emulator_traffic.log');
}

export function getBackupsDir(): string {
  const dir = path.join(getUserDataDir(), 'Backup Saves');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getCustomImagesDir(): string {
  const dir = path.join(getUserDataDir(), 'custom-images');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getBlenderExportsDir(): string {
  const dir = path.join(getUserDataDir(), 'blender-exports');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getConfigDir(): string {
  const dir = path.join(getUserDataDir(), 'config');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getRadToolsDir(): string {
  const dir = path.join(getUserDataDir(), 'tools', 'rad');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Resolves read-only bundled assets from process.resourcesPath (packaged)
 * with dev-mode fallbacks (app.getAppPath(), process.cwd()).
 */
export function resolveBundledResource(relPath: string): string | null {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, relPath) : '',
    path.join(app.getAppPath(), relPath),
    path.join(process.cwd(), relPath),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

export function resolveBundledBinary(exeName: string): string | null {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'bin', exeName) : '',
    process.resourcesPath ? path.join(process.resourcesPath, exeName) : '',
    process.resourcesPath ? path.join(process.resourcesPath, 'reference-schemas', exeName) : '',
    path.join(app.getAppPath(), 'build', 'bin', exeName),
    path.join(app.getAppPath(), 'reference-schemas', exeName),
    path.join(process.cwd(), 'build', 'bin', exeName),
    path.join(process.cwd(), 'reference-schemas', exeName),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}
