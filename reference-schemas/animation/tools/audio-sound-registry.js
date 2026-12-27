#!/usr/bin/env node
'use strict';

// Clean-room reader/writer for the DataCtrlLink sound-registry XML format.
//
// The format is a flat registry, observed in the required-files set:
//
//   <sounds>
//     <sound id="1080000000" name="Music Track 3000" />
//     ...
//   </sounds>
//
// Every file in the set uses exactly these two elements and one attribute pair
// per record. This tool parses, validates, serialises and cross-checks a registry
// against an AKPK package. It does not read or execute the DataCtrlLink plugin.
//
// CLI:
//   node audio-sound-registry.js --in <file.xml> [--json]
//   node audio-sound-registry.js --in <file.xml> --compare-pck <file.pck>
//   node audio-sound-registry.js --selftest

const fs = require('node:fs');
const path = require('node:path');

const RECORD = /<sound\s+id="(\d+)"\s+name="([^"]*)"\s*\/>/g;

function parseRegistry(text) {
  if (!/<sounds>/.test(text) || !/<\/sounds>/.test(text)) throw new Error('not a <sounds> registry');
  const records = [];
  const seen = new Set();
  let match;
  RECORD.lastIndex = 0;
  while ((match = RECORD.exec(text)) !== null) {
    const id = Number(match[1]);
    const name = match[2];
    if (!Number.isSafeInteger(id) || id < 0 || id > 0xffffffff) throw new Error(`invalid id ${match[1]}`);
    if (seen.has(id)) throw new Error(`duplicate id ${id}`);
    seen.add(id);
    records.push({ id, name });
  }
  const declared = (text.match(/<sound\s/g) || []).length;
  if (declared !== records.length) throw new Error(`parsed ${records.length} of ${declared} records`);
  return { count: records.length, records, minId: records[0] ? records[0].id : null, maxId: records[records.length - 1] ? records[records.length - 1].id : null };
}

function serialiseRegistry(parsed) {
  const lines = ['<sounds>'];
  for (const record of parsed.records) {
    lines.push(`  <sound id="${record.id}" name="${record.name.replace(/"/g, '&quot;')}" />`);
  }
  lines.push('</sounds>');
  return lines.join('\n') + '\n';
}

function comparePackage(parsed, pckPath) {
  const { inspectAkpkFile } = require('./build-music-pck.js');
  const pck = inspectAkpkFile(pckPath);
  const pckIds = new Set((pck.sounds || []).map((sound) => sound.id));
  const xmlIds = new Set(parsed.records.map((record) => record.id));
  const missingInPackage = parsed.records.filter((record) => !pckIds.has(record.id)).map((record) => record.id);
  const missingInRegistry = [...pckIds].filter((id) => !xmlIds.has(id));
  return {
    registryRecords: parsed.count,
    packageEntries: pckIds.size,
    missingInPackage: missingInPackage.slice(0, 20),
    missingInPackageCount: missingInPackage.length,
    missingInRegistry: missingInRegistry.slice(0, 20),
    missingInRegistryCount: missingInRegistry.length,
  };
}

function selftest() {
  const sample = '<sounds>\n  <sound id="1080000000" name="Music Track 3000" />\n  <sound id="1080000001" name="Music Track 3001" />\n</sounds>\n';
  const parsed = parseRegistry(sample);
  if (parsed.count !== 2 || parsed.minId !== 1080000000 || parsed.maxId !== 1080000001) throw new Error('selftest parse');
  const round = parseRegistry(serialiseRegistry(parsed));
  if (JSON.stringify(round.records) !== JSON.stringify(parsed.records)) throw new Error('selftest round-trip');
  let threw = false;
  try { parseRegistry('<sounds><sound id="1" name="a" /><sound id="1" name="b" /></sounds>'); } catch (_error) { threw = true; }
  if (!threw) throw new Error('selftest duplicate not rejected');
  console.log('PASS selftest');
}

if (process.argv.includes('--selftest')) {
  selftest();
  process.exit(0);
}

const inPath = (() => {
  const index = process.argv.indexOf('--in');
  return index < 0 ? '' : process.argv[index + 1];
})();
if (!inPath) {
  console.error('usage: node audio-sound-registry.js --in <file.xml> [--json] [--compare-pck <file.pck>] | --selftest');
  process.exit(2);
}
const parsed = parseRegistry(fs.readFileSync(inPath, 'utf8'));
const result = {
  file: inPath,
  count: parsed.count,
  minId: parsed.minId,
  maxId: parsed.maxId,
  span: parsed.maxId - parsed.minId + 1,
};

const pckIndex = process.argv.indexOf('--compare-pck');
if (pckIndex >= 0) {
  const pckPath = process.argv[pckIndex + 1];
  if (!pckPath || !fs.existsSync(pckPath)) {
    console.error(`package not found: ${pckPath}`);
    process.exit(2);
  }
  result.package = comparePackage(parsed, pckPath);
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`${path.basename(inPath)}: ${result.count} records, ids ${result.minId}..${result.maxId}`);
  if (result.package) {
    console.log(`package: ${result.package.packageEntries} entries; missing in package ${result.package.missingInPackageCount}; missing in registry ${result.package.missingInRegistryCount}`);
  }
}
