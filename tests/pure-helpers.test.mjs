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
