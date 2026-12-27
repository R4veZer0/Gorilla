#!/usr/bin/env node
'use strict';

/*
 * Field inventory of every section entry and of the child tables, from the
 * bytes themselves: per section, per field id: observed sizes, how many
 * entries carry it, and whether the value resolves to a table / vector.
 *
 *   node animation/tools/hidelink-field-inventory.js <jsfb> [--section N]
 */

const fs = require('fs');
const lib = require('./jsfb-append-lib');

const path = process.argv[2];
const num = (flag, def) => {
  const i = process.argv.indexOf(flag);
  return i > 0 ? Number(process.argv[i + 1]) : def;
};
const only = num('--section', -1);

const buf = fs.readFileSync(path);
const u32 = (at) => (at >= 0 && at + 4 <= buf.length ? buf.readUInt32LE(at) : null);
const table = (o) => {
  if (!Number.isInteger(o) || o <= 4 || o + 8 > buf.length) return null;
  try { return lib.tableAt(buf, o); } catch (_e) { return null; }
};
const root = table(lib.readHeader(buf).root);

function inventory(entries, label, depth) {
  const stats = new Map();
  for (const e of entries) {
    if (!e) continue;
    for (const f of e.fields) {
      const key = f.field;
      if (!stats.has(key)) stats.set(key, { sizes: new Map(), n: 0, table: 0, vec: 0, samples: [] });
      const rec = stats.get(key);
      rec.n += 1;
      rec.sizes.set(f.size, (rec.sizes.get(f.size) || 0) + 1);
      if (f.size === 4) {
        const v = u32(f.at);
        const tgt = f.at + v;
        if (table(tgt)) rec.table += 1;
        else {
          const c = u32(tgt);
          if (c !== null && c <= 1000000 && tgt + 4 + c * 4 <= buf.length) rec.vec += 1;
        }
      }
      if (rec.samples.length < 3) {
        rec.samples.push(f.size === 1 ? buf.readUInt8(f.at) : f.size === 2 ? buf.readUInt16LE(f.at)
          : f.size === 4 ? u32(f.at) : '0x' + buf.subarray(f.at, f.at + f.size).toString('hex'));
      }
    }
  }
  console.log('  ' + label + ' entries=' + entries.length + ' fields:');
  for (const [id, rec] of [...stats.entries()].sort((a, b) => a[0] - b[0])) {
    console.log('    f' + id + ': n=' + rec.n + ' sizes=' + [...rec.sizes.entries()].map(([s, c]) => s + 'x' + c).join(',') +
      ' table=' + rec.table + ' vec=' + rec.vec + ' e.g. ' + JSON.stringify(rec.samples));
  }
  return stats;
}

for (const rf of root.fields) {
  if (only >= 0 && rf.field !== only) continue;
  const childAt = rf.at + u32(rf.at);
  const child = table(childAt);
  if (!child) { console.log('S' + rf.field + ': no child table'); continue; }
  let vec = null;
  for (const cf of child.fields) {
    const t = cf.at + (u32(cf.at) || 0);
    const c = u32(t);
    if (c === null || c > 500000) continue;
    vec = { at: t, count: c };
    break;
  }
  console.log('\nS' + rf.field + ' child@' + childAt + ' count=' + (vec ? vec.count : 'none'));
  if (!vec) continue;
  const entries = [];
  for (let i = 0; i < vec.count; i += 1) {
    const slot = vec.at + 4 + i * 4;
    const rel = u32(slot);
    entries.push(rel ? table(slot + rel) : null);
  }
  inventory(entries, 'entry', 0);
  // child tables: collect by field id
  const childEntries = [];
  for (const e of entries) {
    if (!e) continue;
    for (const f of e.fields) {
      if (f.size !== 4) continue;
      const t = table(f.at + u32(f.at));
      if (t) childEntries.push(t);
    }
  }
  if (childEntries.length) inventory(childEntries, 'child', 1);
}
