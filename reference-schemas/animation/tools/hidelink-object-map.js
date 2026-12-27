#!/usr/bin/env node
'use strict';

/*
 * Dumps the decoded object graph of one section: entry tables, their fields,
 * every uoffset target (table or vector), so the writer's byte layout can be
 * inferred.
 *
 *   node animation/tools/hidelink-object-map.js <jsfb> --section N [--limit M]
 */

const fs = require('fs');
const lib = require('./jsfb-append-lib');

const path = process.argv[2];
const num = (flag, def) => {
  const i = process.argv.indexOf(flag);
  return i > 0 ? Number(process.argv[i + 1]) : def;
};
const want = num('--section', 33);
const limit = num('--limit', 4);

const buf = fs.readFileSync(path);
const u32 = (at) => (at >= 0 && at + 4 <= buf.length ? buf.readUInt32LE(at) : null);
const table = (o) => {
  if (!Number.isInteger(o) || o <= 4 || o + 8 > buf.length) return null;
  try { return lib.tableAt(buf, o); } catch (_e) { return null; }
};
const hex = (at, n) => buf.subarray(at, at + n).toString('hex').replace(/(..)/g, '$1 ').trim();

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
console.log('S' + want + ' childTable@' + childAt + ' hex: ' + hex(childAt, child.osize));
console.log('  fields ' + child.fields.map((f) => f.field + '@+' + f.rel + '(w' + f.size + ')=' + u32(f.at)).join(' '));
console.log('  child vtable@' + child.vtable + ' vsize=' + child.vsize + ' osize=' + child.osize + ' hex ' + hex(child.vtable, child.vsize));
console.log('vec@' + vec.at + ' count=' + vec.count + ' first slots: ' + [0, 1, 2].map((i) => u32(vec.at + 4 + i * 4)).join(',') +
  ' last slots: ' + [vec.count - 2, vec.count - 1].map((i) => u32(vec.at + 4 + i * 4)).join(','));

for (let i = 0; i < Math.min(vec.count, limit); i += 1) {
  const slot = vec.at + 4 + i * 4;
  const rel = u32(slot);
  const e = rel ? table(slot + rel) : null;
  console.log('\nentry[' + i + '] slot@' + slot + ' rel=' + rel + ' table@' + (e ? e.table : '-'));
  if (!e) continue;
  console.log('   table hex ' + hex(e.table, e.osize) + '  vtable@' + e.vtable + ' vsize=' + e.vsize + ' osize=' + e.osize);
  for (const f of e.fields) {
    const raw = f.size === 1 ? buf.readUInt8(f.at) : f.size === 2 ? buf.readUInt16LE(f.at) : f.size === 4 ? u32(f.at) : null;
    let note = '';
    if (f.size === 4) {
      const tgt = f.at + u32(f.at);
      const t = table(tgt);
      if (t) {
        note = ' -> TABLE@' + tgt + ' hex[' + hex(tgt, t.osize) + '] vtable@' + t.vtable + ' vsize=' + t.vsize + ' osize=' + t.osize + ' fields ' +
          t.fields.map((sf) => sf.field + '@+' + sf.rel + '(w' + sf.size + ')=' + (sf.size === 1 ? buf.readUInt8(sf.at) : sf.size === 2 ? buf.readUInt16LE(sf.at) : sf.size === 4 ? u32(sf.at) : '?')).join(' ');
      } else {
        const cnt = u32(tgt);
        if (cnt !== null && cnt > 0 && cnt < 100000 && tgt + 4 + cnt * 4 <= buf.length) note = ' -> maybe VECTOR@' + tgt + ' count=' + cnt + ' slots=' + [0, 1].map((k) => u32(tgt + 4 + k * 4)).join(',');
      }
    }
    console.log('   f' + f.field + ' @' + f.at + ' w' + f.size + ' = ' + raw + note);
  }
}
