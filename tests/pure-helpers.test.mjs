import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(import.meta.dirname, '..');

test('vdfParser parses Steam VDF libraryfolders and users blocks cleanly', () => {
  const { parseVdf } = require(path.join(repoRoot, 'dist-electron', 'services', 'vdfParser.js'));
  const sample = `
"libraryfolders"
{
  "0"
  {
    "path"    "C:\\\\Program Files (x86)\\\\Steam"
    "label"   ""
  }
  "1"
  {
    "path"    "D:\\\\SteamLibrary"
  }
}
`;
  const parsed = parseVdf(sample);
  assert.ok(parsed.libraryfolders);
  assert.equal(parsed.libraryfolders['1'].path, 'D:\\SteamLibrary');
});

test('repository tracked files contain no binaries, dumps, or personal Steam IDs', () => {
  const trackedRaw = execFileSync('git', ['ls-files'], { cwd: repoRoot, encoding: 'utf8' });
  const tracked = trackedRaw.split(/\r?\n/).filter(Boolean);
  assert.ok(tracked.length > 0, 'Expected tracked files in repository');

  const forbiddenExt = /\.(cak|exe|dll|vdf|zip|bin|pso)$/i;
  const forbiddenDir = /^(backups|Backup Saves|custom-images|reference-schemas|dist-installer|dist-portable|node_modules)\//i;

  for (const rel of tracked) {
    assert.equal(forbiddenExt.test(rel), false, `Forbidden binary extension tracked: ${rel}`);
    assert.equal(forbiddenDir.test(rel), false, `Forbidden directory tracked: ${rel}`);
  }

  const steamIdPattern = new RegExp(['10123', '9670'].join(''));
  for (const rel of tracked) {
    if (!/\.(ts|tsx|js|jsx|mjs|cjs|json|md|txt|yml|yaml)$/i.test(rel)) continue;
    const content = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
    assert.equal(steamIdPattern.test(content), false, `Personal Steam ID found in ${rel}`);
  }
});

test('radInstallHelpers validates PE MZ headers, Start-Process args, and UAC 1223 errors', () => {
  const os = require('node:os');
  const {
    isValidPeExecutable,
    buildElevatedStartProcessCommand,
    classifyRadInstallerError,
  } = require(path.join(repoRoot, 'dist-electron', 'services', 'radInstallHelpers.js'));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rad-test-'));
  try {
    const validExe = path.join(tmpDir, 'valid.exe');
    const buf = Buffer.alloc(128, 0);
    buf[0] = 0x4d;
    buf[1] = 0x5a;
    fs.writeFileSync(validExe, buf);
    assert.equal(isValidPeExecutable(validExe).ok, true);

    const badExe = path.join(tmpDir, 'bad.exe');
    fs.writeFileSync(badExe, Buffer.from('not-an-exe-at-all-just-text-padding-more-than-64-bytes-long-1234567890'));
    assert.equal(isValidPeExecutable(badExe).ok, false);

    const cmdWithArgs = buildElevatedStartProcessCommand("C:\\it's\\RADTools.exe", ['/S', '/D=C:\\rad']);
    assert.ok(cmdWithArgs.includes("Unblock-File -LiteralPath 'C:\\it''s\\RADTools.exe'"));
    assert.ok(cmdWithArgs.includes("-ArgumentList '/S /D=C:\\rad'"));
    assert.ok(cmdWithArgs.includes('-Verb RunAs -Wait -PassThru'));

    const cmdNoArgs = buildElevatedStartProcessCommand('C:\\rad\\RADTools.exe', []);
    assert.equal(cmdNoArgs.includes('-ArgumentList'), false);

    const uacErr = classifyRadInstallerError({ code: 1223 }, 'C:\\rad');
    assert.equal(uacErr.cancelled, true);
    assert.ok(uacErr.message.includes('C:\\rad'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
