import * as fs from 'fs';
import * as path from 'path';

/**
 * Resolves a vendored Aurora Forge runtime file from electron/vendor/aurora-forge/
 * in dev mode or process.resourcesPath/vendor/aurora-forge/ in packaged Electron.
 * Works safely in both Electron and standalone Node CLI (scan:test-mods / node:test).
 */
export function resolveVendorAsset(relPath: string): string | null {
  const normRel = relPath.replace(/^[/\\]+/, '');
  let appPath = '';
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const electron = require('electron') as { app?: { getAppPath?: () => string } };
    appPath = electron?.app?.getAppPath?.() ?? '';
  } catch {
    appPath = '';
  }

  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'vendor', 'aurora-forge', normRel) : '',
    appPath ? path.join(appPath, 'electron', 'vendor', 'aurora-forge', normRel) : '',
    path.resolve(__dirname, '..', 'vendor', 'aurora-forge', normRel),
    path.join(process.cwd(), 'electron', 'vendor', 'aurora-forge', normRel),
  ];

  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}
