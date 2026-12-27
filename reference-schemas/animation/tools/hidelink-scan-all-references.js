#!/usr/bin/env node
'use strict';

/*
 * Scans every .jsfb in an extracted game tree for raw 8-byte references to
 * hide-table keys.
 *
 *   node animation/tools/hidelink-scan-all-references.js --root <Root> [--hide <jsfb>] [--limit-files N]
 *
 * A reference is the key's little-endian bytes appearing anywhere in the file.
 * Reports, per file, how many distinct keys it references, plus totals.
 */

const fs = require('fs');
const path = require('path');
const lib = require('./jsfb-append-lib');

function arg(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const ROOT = arg('--root', 'D:\\games\\2k26-extracts-2\\aurora-full-extract-v116-20260903-221507\\Root');
const HIDE = arg('--hide', 'D:\\WWE2k26-resources\\demo\\test\\Hide\\HideCtrlData.hidelink.jsfb');
const LIMIT = Number(arg('--limit-files', '0'));

// ---- keys -> Map<low32, [{buf8, id}]>
const hideBuf = fs.readFileSync(HIDE);
const u32 = (at) => (at >= 0 && at + 4 <= hideBuf.length ? hideBuf.readUInt32LE(at) : null);
const table = (o) => { if (!Number.isInteger(o) || o <= 4 || o + 8 > hideBuf.length) return null; try { return lib.tableAt(hideBuf, o); } catch (e) { return null; } };
const hideRoot = table(lib.readHeader(hideBuf).root);

const buckets = new Map();
const allKeys = new Set();
for (const rf of hideRoot.fields) {
  const child = table(rf.at + u32(rf.at));
  if (!child) continue;
  let vec = null;
  for (const cf of child.fields) {
    const t = cf.at + u32(cf.at);
    const c = u32(t);
    if (!c || c > 500000) continue;
    const r0 = u32(t + 4);
    if (r0 === null || !table(t + 4 + r0)) continue;
    vec = { at: t, count: c };
    break;
  }
  if (!vec) continue;
  for (let i = 0; i < vec.count; i += 1) {
    const e = table(vec.at + 4 + i * 4 + u32(vec.at + 4 + i * 4));
    if (!e) continue;
    const kf = e.fields.find((f) => f.field === 0);
    if (!kf) continue;
    if (kf.size !== 8 && kf.size !== 12) continue;
    const id = hideBuf.readBigUInt64LE(kf.at);
    if (id === 0n) continue;
    const key = id.toString();
    if (allKeys.has(key)) continue;
    allKeys.add(key);
    const buf = Buffer.alloc(8);
    buf.writeBigUInt64LE(id, 0);
    const low = buf.readUInt32LE(0);
    if (!buckets.has(low)) buckets.set(low, []);
    buckets.get(low).push({ buf, id: key, section: rf.field });
  }
}
console.log('hide keys', allKeys.size, 'low32 buckets', buckets.size);

// ---- walk files
const files = [];
function visit(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) { visit(full); continue; }
    if (/\.jsfb$/i.test(ent.name)) files.push(full);
  }
}
visit(ROOT);
files.sort();
console.log('jsfb files', files.length);
if (LIMIT > 0) files.length = Math.min(files.length, LIMIT);

const perFile = [];
const found = new Set();
let scanned = 0;
let bytes = 0;

for (const file of files) {
  let buf;
  try { buf = fs.readFileSync(file); } catch (e) { continue; }
  scanned += 1;
  bytes += buf.length;
  const local = new Set();
  const firstAt = new Map();
  const end = buf.length - 8;
  for (let i = 0; i <= end; i += 1) {
    const low = buf.readUInt32LE(i);
    const list = buckets.get(low);
    if (!list) continue;
    for (const cand of list) {
      if (buf.compare(cand.buf, 0, 8, i, i + 8) === 0) {
        if (!local.has(cand.id)) { local.add(cand.id); if (!firstAt.has(cand.id)) firstAt.set(cand.id, i); }
      }
    }
  }
  if (local.size) {
    perFile.push({ file: path.relative(ROOT, file).replace(/\\/g, '/'), refs: local.size, bytes: buf.length });
    for (const id of local) found.add(id);
  }
  if (scanned % 2000 === 0) console.log('scanned', scanned, 'of', files.length, 'MB', (bytes / 1048576).toFixed(0), 'distinct refs so far', found.size);
}

perFile.sort((a, b) => b.refs - a.refs);
console.log('\nscanned files', scanned, 'total MB', (bytes / 1048576).toFixed(0));
console.log('distinct hide keys referenced', found.size, 'of', allKeys.size);
console.log('files containing references', perFile.length);
console.log('\ntop files:');
for (const f of perFile.slice(0, 25)) console.log('  ' + String(f.refs).padStart(6) + '  ' + f.file + '  (' + (f.bytes / 1048576).toFixed(1) + ' MB)');

const report = {
  root: ROOT,
  hideKeys: allKeys.size,
  scannedFiles: scanned,
  totalMB: Math.round(bytes / 1048576),
  distinctKeysReferenced: found.size,
  filesWithReferences: perFile.length,
  perFile,
};
fs.writeFileSync('D:\\WWE2k26-resources\\demo\\test\\Hide\\hidelink.all-references.json', JSON.stringify(report, null, 2), 'utf8');
console.log('\nreport written');
