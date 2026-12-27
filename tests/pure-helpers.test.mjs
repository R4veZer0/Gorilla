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

test('modScannerRules classifies compatible, fixable, and incompatible mod inputs accurately', () => {
  const { classifyModEntries } = require(
    path.join(repoRoot, 'dist-electron', 'services', 'modScannerRules.js')
  );

  // 1. Clean isolated asset zip -> compatible
  const clean = classifyModEntries({
    targetPath: 'clean.zip',
    targetName: 'clean.zip',
    format: 'zip',
    sha256: 'ABC',
    entries: [
      { relativePath: 'Characters/100_The_Rock/Textures/head_color.dds', size: 1024 },
      { relativePath: 'Movies/SS/9005/Titantron.bk2', size: 2048 },
    ],
  });
  assert.equal(clean.verdict, 'compatible');

  // 2. Nested wrapper folder -> fixable + detectedRoot
  const wrapped = classifyModEntries({
    targetPath: 'wrapped.zip',
    targetName: 'wrapped.zip',
    format: 'zip',
    sha256: 'DEF',
    entries: [{ relativePath: 'MyModPack/Characters/100/body.dds', size: 512 }],
  });
  assert.equal(wrapped.verdict, 'fixable');
  assert.equal(wrapped.detectedRoot, 'MyModPack/');

  // 3. Bundled dinput8.dll alongside assets -> fixable + quarantineCandidates
  const bundledDll = classifyModEntries({
    targetPath: 'bundled.zip',
    targetName: 'bundled.zip',
    format: 'zip',
    sha256: 'GHI',
    entries: [
      { relativePath: 'dinput8.dll', size: 1000 },
      { relativePath: 'Characters/100/body.dds', size: 2000 },
    ],
  });
  assert.equal(bundledDll.verdict, 'fixable');
  assert.ok(bundledDll.quarantineCandidates.includes('dinput8.dll'));

  // 4. Zip Slip traversal -> incompatible
  const zipSlip = classifyModEntries({
    targetPath: 'evil.zip',
    targetName: 'evil.zip',
    format: 'zip',
    sha256: 'JKL',
    entries: [{ relativePath: '../../Windows/System32/evil.dll', size: 100 }],
  });
  assert.equal(zipSlip.verdict, 'incompatible');
  assert.ok(zipSlip.findings.some((f) => f.code === 'ZIP_SLIP_OR_UNSAFE_PATH'));

  // 5. Legacy .pac -> incompatible
  const legacyPac = classifyModEntries({
    targetPath: 'old2k19.zip',
    targetName: 'old2k19.zip',
    format: 'zip',
    sha256: 'MNO',
    entries: [{ relativePath: 'pac/ch/ch10002.pac', size: 4096 }],
  });
  assert.equal(legacyPac.verdict, 'incompatible');
  assert.ok(legacyPac.findings.some((f) => f.code === 'LEGACY_PAC_2K19_2K25'));

  // 6. Tribute/CakeHook compiled DLL-only package -> incompatible
  const dllOnly = classifyModEntries({
    targetPath: 'plugin.zip',
    targetName: 'plugin.zip',
    format: 'zip',
    sha256: 'PQR',
    entries: [{ relativePath: 'Plugins/tribute_hook.dlp', size: 4096 }],
  });
  assert.equal(dllOnly.verdict, 'incompatible');
  assert.ok(dllOnly.findings.some((f) => f.code === 'COMPILED_LOADER_ONLY'));

  // 7. Shared .jsfb overlap -> fixable + sharedTablePaths
  const sharedJsfb = classifyModEntries({
    targetPath: 'roster.zip',
    targetName: 'roster.zip',
    format: 'zip',
    sha256: 'STU',
    entries: [{ relativePath: 'Roster/CharProfileTable.jsfb', size: 8192 }],
  });
  assert.equal(sharedJsfb.verdict, 'fixable');
  assert.ok(sharedJsfb.sharedTablePaths.includes('Roster/CharProfileTable.jsfb'));

  // 8. Missing 7z.exe fallback -> fixable
  const missing7z = classifyModEntries({
    targetPath: 'mod.7z',
    targetName: 'mod.7z',
    format: '7z',
    sha256: 'VWX',
    entries: [],
    sevenZipMissing: true,
  });
  assert.equal(missing7z.verdict, 'fixable');
  assert.ok(missing7z.findings.some((f) => f.code === 'SEVEN_ZIP_MISSING'));

  // 9. Standalone .cak -> fixable (Slice 2 deep peek)
  const cak = classifyModEntries({
    targetPath: 'custom_mod.cak',
    targetName: 'custom_mod.cak',
    format: 'cak',
    sha256: 'YZA',
    entries: [{ relativePath: 'custom_mod.cak', size: 65536, magicHex: '43414B' }],
  });
  assert.equal(cak.verdict, 'fixable');
  assert.ok(cak.findings.some((f) => f.code === 'CAK_SLICE2_PEEK_NEEDED'));
});
