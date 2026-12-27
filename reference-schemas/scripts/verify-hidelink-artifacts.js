#!/usr/bin/env node
'use strict';

/*
 * Verifier gate for the HideCtrlData deliverable.
 *
 * Exit code 0 only when every assertion passes. Any failure prints FAIL and
 * exits 1, so a commit hook, CI step or release script can refuse on it.
 *
 *   node scripts/verify-hidelink-artifacts.js [--dir <path>]
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_DIR = 'D:\\WWE2k26-resources\\demo\\test\\Hide';
const SOURCE_SHA = '959CCF78D34A090D7811984DC471B72E0EB44DAE1F86F9DB522AA2D6594A4C9E';

const EXPECTED = {
  'HideCtrlData.hidelink.named.json': { bytes: 28812054, sha: '0F99C139A92E2C31809C7B1F86F120CD7E88C76A38097C3575DBCCB326CE1E9A' },
  'HideCtrlData.hidelink.unlocked.jsfb': { bytes: 11791170, sha: 'A22B94C17A0EA0BDF6C9E6AA4EE3CE4D078F4D0A31F821B2DE180F814FDC00F9' },
  'HideCtrlData.hidelink.unlock-report.json': { bytes: 23135, sha: '5178DB1DC969F61242B29F5A26522C33911097ADA08D51DC730C7BD18BF11910' },
  'HideCtrlData.hidelink.roundtrip.jsfb': { bytes: 11791170, sha: SOURCE_SHA }
};

function argDir(argv) {
  const i = argv.indexOf('--dir');
  return i > 0 && argv[i + 1] ? argv[i + 1] : DEFAULT_DIR;
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').toUpperCase();
}

let failures = 0;
function check(label, condition, detail) {
  if (condition) {
    console.log('PASS  ' + label + (detail ? '  [' + detail + ']' : ''));
  } else {
    failures += 1;
    console.log('FAIL  ' + label + (detail ? '  [' + detail + ']' : ''));
  }
}

const dir = path.resolve(argDir(process.argv));
console.log('verifying ' + dir);

for (const [name, expected] of Object.entries(EXPECTED)) {
  const file = path.join(dir, name);
  const exists = fs.existsSync(file);
  check(name + ' exists', exists);
  if (!exists) continue;
  const bytes = fs.statSync(file).size;
  check(name + ' size ' + expected.bytes, bytes === expected.bytes, String(bytes));
  const sha = sha256File(file);
  check(name + ' sha256', sha === expected.sha, sha.slice(0, 16) + '...');
}

// Roundtrip must equal the source byte-for-byte (hash already covers it, but state it).
const roundtrip = path.join(dir, 'HideCtrlData.hidelink.roundtrip.jsfb');
if (fs.existsSync(roundtrip)) {
  check('roundtrip equals source sha256', sha256File(roundtrip) === SOURCE_SHA);
}

// Report assertions.
const reportFile = path.join(dir, 'HideCtrlData.hidelink.unlock-report.json');
if (fs.existsSync(reportFile)) {
  const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  check('report onlyPatchBytesChanged', report.verification && report.verification.onlyPatchBytesChanged === true);
  check('report unexpectedOffsets empty', report.verification && Array.isArray(report.verification.unexpectedOffsets) && report.verification.unexpectedOffsets.length === 0);
  check('unlocked re-parses same table count', report.unlocked && report.unlocked.tablesMatch === true,
    report.unlocked ? report.unlocked.reparsedTables + '/' + report.unlocked.sourceTables : 'missing');
  check('report named+unresolved = entries', report.totals &&
    report.totals.entriesNamed + report.totals.entriesUnresolved === report.totals.entries,
    report.totals ? String(report.totals.entriesNamed) + '+' + String(report.totals.entriesUnresolved) + '=' + String(report.totals.entries) : 'missing');
  check('report patches > 0', report.totals && report.totals.patches > 0, report.totals ? String(report.totals.patches) : 'missing');
}

console.log(failures === 0 ? '\nRESULT PASS' : '\nRESULT FAIL (' + failures + ')');
process.exit(failures === 0 ? 0 : 1);
