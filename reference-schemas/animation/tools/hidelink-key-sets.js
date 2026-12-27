#!/usr/bin/env node
'use strict';

/*
 * Compares the entry key sets of two .hidelink.jsfb files per section and tests
 * whether new keys can be explained by bytes already present in the other file.
 *
 *   node animation/tools/hidelink-key-sets.js <a.jsfb> <b.jsfb> [--section N]
 */

const fs = require('fs');
const lib = require('./jsfb-append-lib');

const num = (flag, def) => {
  const i = process.argv.indexOf(flag);
  return i > 0 ? Number(process.argv[i + 1]) : def;
};
const aPath = process.argv[2];
const bPath = process.argv[3];
const only = num('--section', -1);

function readModel(buf) {
  const u32 = (at) => (at >= 0 && at + 4 <= buf.length ? buf.readUInt32LE(at) : null);
  const table = (o) => {
    if (!Number.isInteger(o) || o <= 4 || o + 8 > buf.length) return null;
    try { return lib.tableAt(buf, o); } catch (_e) { return null; }
  };
  const root = table(lib.readHeader(buf).root);
  const sections = [];
  for (const rf of root.fields) {
    const childAt = rf.at + u32(rf.at);
    const child = table(childAt);
    if (!child) { sections.push({ field: rf.field, count: 0, keys: [], values: [] }); continue; }
    let vec = null;
    for (const cf of child.fields) {
      const t = cf.at + (u32(cf.at) || 0);
      const c = u32(t);
      if (!c || c > 500000) continue;
      const r0 = u32(t + 4);
      if (r0 === null || !table(t + 4 + r0)) continue;
      vec = { at: t, count: c };
      break;
    }
    const keys = [];
    const values = [];
    if (vec) {
      for (let i = 0; i < vec.count; i += 1) {
        const slot = vec.at + 4 + i * 4;
        const e = table(slot + u32(slot));
        if (!e) continue;
        const kf = e.fields.find((f) => f.field === 0);
        keys.push(kf ? buf.subarray(kf.at, kf.at + kf.size).toString('hex') : '#' + i);
        values.push(e.fields.map((f) => {
          const raw = f.size === 8 ? buf.readBigUInt64LE(f.at).toString() : f.size === 4 ? u32(f.at) : f.size === 2 ? buf.readUInt16LE(f.at) : f.size === 1 ? buf.readUInt8(f.at) : buf.subarray(f.at, f.at + f.size).toString('hex');
          return 'f' + f.field + ':w' + f.size + '=' + raw;
        }).join(' '));
      }
    }
    sections.push({ field: rf.field, count: vec ? vec.count : 0, keys, values });
  }
  return sections;
}

const ab = fs.readFileSync(aPath);
const bb = fs.readFileSync(bPath);
const A = readModel(ab);
const B = readModel(bb);

console.log('a', aPath, ab.length, 'sections', A.length);
console.log('b', bPath, bb.length, 'sections', B.length);

for (let s = 0; s < Math.max(A.length, B.length); s += 1) {
  if (only >= 0 && s !== only) continue;
  const a = A[s] || { count: 0, keys: [] };
  const b = B[s] || { count: 0, keys: [] };
  const aset = new Set(a.keys);
  const bset = new Set(b.keys);
  const onlyB = b.keys.filter((k) => !aset.has(k));
  const onlyA = a.keys.filter((k) => !bset.has(k));
  // order check: relative order of shared keys must be preserved for a superset relationship
  const shared = a.keys.filter((k) => bset.has(k));
  const sharedInB = b.keys.filter((k) => aset.has(k));
  let orderOk = shared.length === sharedInB.length;
  if (orderOk) for (let i = 0; i < shared.length; i += 1) if (shared[i] !== sharedInB[i]) { orderOk = false; break; }
  if (onlyB.length === 0 && onlyA.length === 0 && a.count === b.count) continue;

  console.log('\nS' + s + ': a=' + a.count + ' b=' + b.count + ' shared=' + shared.length +
    ' onlyA=' + onlyA.length + ' onlyB=' + onlyB.length + ' orderPreserved=' + orderOk);
  if (onlyB.length) {
    const inA = onlyB.filter((k) => ab.includes(Buffer.from(k, 'hex')));
    console.log('  onlyB keys present as bytes in a: ' + inA.length + '/' + onlyB.length);
    console.log('  onlyB sample: ' + JSON.stringify(onlyB.slice(0, 4)));
  }
  if (onlyA.length) console.log('  onlyA sample: ' + JSON.stringify(onlyA.slice(0, 4)));
}
