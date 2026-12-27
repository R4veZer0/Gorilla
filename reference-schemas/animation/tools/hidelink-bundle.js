#!/usr/bin/env node
'use strict';

/*
 * Dumps fixed-size entry bundles from a section so the record layout can be
 * read directly.
 *
 *   node animation/tools/hidelink-bundle.js <jsfb> --section N --index i [--len 128] [--count 2]
 */

const fs = require('fs');
const lib = require('./jsfb-append-lib');

const path = process.argv[2];
const num = (flag, def) => {
  const i = process.argv.indexOf(flag);
  return i > 0 ? Number(process.argv[i + 1]) : def;
};
const want = num('--section', 33);
const startIndex = num('--index', 0);
const span = num('--len', 128);
const count = num('--count', 1);

const buf = fs.readFileSync(path);
const u32 = (at) => (at >= 0 && at + 4 <= buf.length ? buf.readUInt32LE(at) : null);
const table = (o) => {
  if (!Number.isInteger(o) || o <= 4 || o + 8 > buf.length) return null;
  try { return lib.tableAt(buf, o); } catch (_e) { return null; }
};
const root = table(lib.readHeader(buf).root);
const rf = root.fields.find((f) => f.field === want);
const childAt = rf.at + u32(rf.at);
const child = table(childAt);
let vec = null;
for (const cf of child.fields) {
  const t = cf.at + (u32(cf.at) || 0);
  const c = u32(t);
  if (!c || c > 500000) continue;
  vec = { at: t, count: c };
  break;
}

for (let i = startIndex; i < Math.min(vec.count, startIndex + count); i += 1) {
  const slot = vec.at + 4 + i * 4;
  const t = slot + u32(slot);
  console.log('\n=== entry[' + i + '] table@' + t + ' bundle ' + t + '..' + (t + span) + ' ===');
  for (let at = t; at < t + span; at += 16) {
    const s = buf.subarray(at, Math.min(at + 16, t + span));
    console.log('  +' + String(at - t).padStart(4) + ' ' + s.toString('hex').replace(/(..)/g, '$1 ').trim().padEnd(48) +
      ' |' + s.toString('latin1').replace(/[^\x20-\x7e]/g, '.') + '|');
  }
  const e = table(t);
  console.log('  entry fields: ' + e.fields.map((f) => 'f' + f.field + '@+' + f.rel + '(w' + f.size + ')').join(' '));
}
