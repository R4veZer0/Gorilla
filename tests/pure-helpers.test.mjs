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

  // 9. Standalone .cak -> fixable when uninspected fallback
  const cak = classifyModEntries({
    targetPath: 'custom_mod.cak',
    targetName: 'custom_mod.cak',
    format: 'cak',
    sha256: 'YZA',
    entries: [{ relativePath: 'custom_mod.cak', size: 65536, magicHex: '43414B' }],
  });
  assert.equal(cak.verdict, 'fixable');
  assert.ok(cak.findings.some((f) => f.code === 'CAK_INSPECT_UNAVAILABLE'));
});

test('Slice 2 pure parsers: .arenaprofile, .booth, .propmaps, README hints, timestamp, CAK session, conflicts, staging guard', () => {
  const {
    parseArenaProfileSidecar,
    parseBoothSidecar,
    parsePropMapsSidecar,
    scanReadmeHints,
    checkPreBuildTimestamp,
  } = require(path.join(repoRoot, 'dist-electron', 'services', 'modScannerRules.js'));
  const { analyzeCakSession } = require(
    path.join(repoRoot, 'dist-electron', 'services', 'cakInspector.js')
  );
  const { evaluateStockAndModConflicts } = require(
    path.join(repoRoot, 'dist-electron', 'services', 'stockPathIndex.js')
  );
  const { assertSafeModWriteTarget, classifySafeCopyDestination } = require(
    path.join(repoRoot, 'dist-electron', 'services', 'modStagingService.js')
  );

  // .arenaprofile valid + malformed
  const apValid = parseArenaProfileSidecar(
    'Arena Profiles/AEW.arenaprofile',
    "ProfileStart,669,NXT,AEW DYNAMITE '26,0,1;"
  );
  assert.equal(apValid.sidecar.valid, true);
  assert.equal(apValid.sidecar.metadata.slotId, '669');
  assert.equal(apValid.sidecar.metadata.brandTemplate, 'NXT');
  assert.equal(apValid.sidecar.metadata.displayName, "AEW DYNAMITE '26");

  const apBad = parseArenaProfileSidecar('bad.arenaprofile', 'not-a-profile');
  assert.equal(apBad.sidecar.valid, false);

  // .booth valid + malformed
  const boothValid = parseBoothSidecar(
    'AEW.booth',
    JSON.stringify({
      format: 'BoothLab booth',
      version: 2,
      name: 'AEW Desk',
      layout: { name: 'Standard', table: 'Props_01', props: [1, 2, 3] },
    })
  );
  assert.equal(boothValid.sidecar.valid, true);
  assert.equal(boothValid.sidecar.metadata.propsCount, 3);
  assert.equal(parseBoothSidecar('bad.booth', '{invalid').sidecar.valid, false);

  // .propmaps FlatBuffers Asse valid + truncated
  const fb = Buffer.alloc(32, 0);
  fb.writeUInt32LE(12, 0); // rootOffset = 12
  fb.write('Asse', 4, 'ascii');
  // vtable at offset 8 (rootOffset - delta => delta = 4)
  fb.writeUInt16LE(6, 8); // vtableSize = 6
  fb.writeUInt16LE(8, 10); // objectSize = 8
  fb.writeUInt16LE(4, 12); // vtable[0] -> field0Rel = 4 -> rootOffset+4=16
  fb.writeInt32LE(4, 12); // wait: rootOffset=12 has vtableDelta=4, so put vtable at 8 and field0 at 16:
  const fb2 = Buffer.alloc(32, 0);
  fb2.writeUInt32LE(16, 0); // rootOffset = 16
  fb2.write('Asse', 4, 'ascii');
  fb2.writeUInt16LE(6, 8); // vtableSize = 6 at pos 8
  fb2.writeUInt16LE(8, 10); // objectSize = 8
  fb2.writeUInt16LE(4, 12); // field0Rel = 4 (at rootOffset+4 = 20)
  fb2.writeInt32LE(8, 16); // vtableDelta = 8 => 16 - 8 = 8
  fb2.writeUInt32LE(4, 20); // vector rel offset = 4 => vecPos = 24
  fb2.writeUInt32LE(7, 24); // vector count = 7
  const pmValid = parsePropMapsSidecar('Arena Props/AEW.propmaps', fb2);
  assert.equal(pmValid.sidecar.valid, true);
  assert.equal(pmValid.sidecar.metadata.entryCount, 7);
  assert.equal(parsePropMapsSidecar('bad.propmaps', Buffer.from('tiny')).sidecar.valid, false);

  // README hints + cak name mismatch + pre-build timestamp
  const rHints = scanReadmeHints(
    'README.txt',
    'Install with Tribute 26 and BoothLab. Copy Arena_Old.cak into mods.',
    ['AEW_Dynamite_26.cak']
  );
  assert.ok(rHints.some((f) => f.code === 'README_EXTERNAL_TOOL_HINT'));
  assert.ok(rHints.some((f) => f.code === 'README_CAK_NAME_MISMATCH'));

  const tsCue = checkPreBuildTimestamp([
    { relativePath: 'a.dds', size: 100, mtimeMs: Date.UTC(2026, 10, 1) },
  ]);
  assert.equal(tsCue?.code, 'PRE_BUILD_27225470_DATE');

  // CAK session analysis
  const cakAnalysis = analyzeCakSession({
    archiveName: 'mod.cak',
    archiveSize: 5000,
    keyRecovered: true,
    files: [
      { name: 'Arena/669/tex.dds', expandedSize: 100, storedSize: 50, extractable: true, nameResolved: true },
      { name: 'Arena/669/tex.dds', expandedSize: 0, storedSize: 0, extractable: true, nameResolved: true },
      { name: 'Roster/CharProfileTable.jsfb', expandedSize: 200, storedSize: 100, extractable: true, nameResolved: true },
      { name: 'mod_textures.tdb', expandedSize: 50, storedSize: 50, extractable: true, nameResolved: true },
    ],
  });
  assert.equal(cakAnalysis.summary.hasTexturesTdb, true);
  assert.ok(cakAnalysis.findings.some((f) => f.code === 'CAK_FILENAME_KEY_MISMATCH'));
  assert.ok(cakAnalysis.findings.some((f) => f.code === 'CAK_DUPLICATE_INTERNAL_PATHS'));
  assert.ok(cakAnalysis.findings.some((f) => f.code === 'CAK_ZERO_BYTE_ENTRIES'));
  assert.ok(cakAnalysis.findings.some((f) => f.code === 'CAK_TEXTURES_TDB_PRESENT'));

  // Conflict matrix + INDEX_NOT_BUILT fallback
  const noIdx = evaluateStockAndModConflicts({
    virtualPaths: ['Arena/669/tex.dds'],
    targetArchiveName: 'a.cak',
    hasTexturesTdb: true,
    stockIndex: null,
    modsOverridePaths: new Set(['arena/669/tex.dds']),
    otherModArchives: [{ archiveName: 'b.cak', virtualPaths: new Set(['arena/669/tex.dds']), hasTexturesTdb: true }],
  });
  assert.ok(noIdx.some((f) => f.code === 'INDEX_NOT_BUILT'));
  assert.ok(noIdx.some((f) => f.code === 'CONFLICTS_WITH_MODS_OVERRIDE'));
  assert.ok(noIdx.some((f) => f.code === 'CONFLICTS_WITH_STAGED_MOD'));

  // Staging write guard & quarantine classification
  assert.throws(() => assertSafeModWriteTarget('D:\\Game\\bakedfile01.cak', 'D:\\Game\\mods'));
  assert.equal(classifySafeCopyDestination('dinput8.dll'), 'quarantine');
  assert.equal(classifySafeCopyDestination('Arena Profiles/AEW.arenaprofile'), 'sidecar');
  assert.equal(classifySafeCopyDestination('AEW_Dynamite.cak'), 'asset');
});
