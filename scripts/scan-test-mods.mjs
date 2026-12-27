import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const { scanDirectoryBatch } = require(
  path.join(repoRoot, 'dist-electron', 'services', 'modCompatibilityScanner.js')
);

const testModsRoot = path.join(repoRoot, 'test-mods');
const summary = await scanDirectoryBatch(testModsRoot);

console.log(`Scanned ${summary.incomingCount} incoming item(s).`);
console.log(`7-Zip (7z.exe): ${summary.sevenZipExe ?? 'Not detected'}`);

if (summary.fixtureChecks.length > 0) {
  const passed = summary.fixtureChecks.filter((f) => f.match).length;
  console.log(`Fixture checks: ${passed}/${summary.fixtureChecks.length} matched expected verdict.`);
  for (const fx of summary.fixtureChecks) {
    console.log(
      `  [${fx.match ? 'PASS' : 'MISMATCH'}] ${fx.targetName}: expected=${fx.expectedVerdict}, actual=${fx.actualVerdict}`
    );
  }
}

for (const r of summary.reports) {
  console.log(`- ${r.targetName}: ${r.verdictLabel} (${r.counts.totalFiles} files, ${r.counts.errors} err, ${r.counts.warnings} warn)`);
}

console.log(`Reports written to ${path.join(testModsRoot, 'reports', 'latest-report.md')} and latest-report.json`);
