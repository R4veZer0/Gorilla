#!/usr/bin/env node
'use strict';

/*
 * Layout inspector for .hidelink.jsfb: prints header bytes and, for each root
 * field, the resolved child table / vector positions and byte extents, so two
 * files can be compared at the container level.
 *
 *   node animation/tools/hidelink-layout.js <jsfb> [--hex N]
 */

const fs = require('fs');
const lib = require('./jsfb-append-lib');

const path = process.argv[2];
const hexN = (() => {
  const i = process.argv.indexOf('--hex');
  return i > 0 ? Number(process.argv[i + 1]) : 96;
})();
const buf = fs.readFileSync(path);
const u32 = (at) => (at >= 0 && at + 4 <= buf.length ? buf.readUInt32LE(at) : null);
const table = (o) => {
  if (!Number.isInteger(o) || o <= 4 || o + 8 > buf.length) return null;
  try { return lib.tableAt(buf, o); } catch (_e) { return null; }
};

const head = lib.readHeader(buf);
console.log('len', buf.length, 'root', head.root, 'ident', head.ident);
console.log('header hex:', buf.subarray(0, hexN).toString('hex').replace(/(..)/g, '$1 ').trim());

const root = table(head.root);
console.log('root table at', root.table, 'vtable', root.vtable, 'vsize', root.vsize, 'osize', root.osize, 'fields', root.fields.length);
console.log('root fields: ' + root.fields.map((f) => f.field + '@' + f.at + '(' + f.size + ')').join(' '));

const sections = [];
for (const rf of root.fields) {
  const v = u32(rf.at);
  const childAt = v === null ? null : rf.at + v;
  const child = table(childAt);
  if (!child) { console.log('\nS' + rf.field + ' rootfield@' + rf.at + ' w' + rf.size + ': child table unusable (' + childAt + ')'); continue; }
  let vec = null;
  for (const cf of child.fields) {
    const t = cf.at + (u32(cf.at) || 0);
    const c = u32(t);
    if (!c || c > 500000) continue;
    const r0 = u32(t + 4);
    if (r0 === null || !table(t + 4 + r0)) continue;
    vec = { at: t, count: c, via: cf.field };
    break;
  }
  if (!vec) { console.log('\nS' + rf.field + ': child table ' + childAt + ' fields ' + child.fields.map((f) => f.field + ':' + f.size).join(',') + ' no vector'); continue; }
  const slotEnd = vec.at + 4 + vec.count * 4;
  const entries = [];
  let maxEnd = 0;
  let vtMin = Infinity;
  let vtMax = -Infinity;
  for (let i = 0; i < vec.count; i += 1) {
    const slot = vec.at + 4 + i * 4;
    const rel = u32(slot);
    const e = rel ? table(slot + rel) : null;
    if (!e) continue;
    entries.push(e);
    maxEnd = Math.max(maxEnd, e.table + e.osize);
    vtMin = Math.min(vtMin, e.vtable);
    vtMax = Math.max(vtMax, e.vtable);
  }
  const first = entries[0];
  console.log('\nS' + rf.field + ' rf@' + rf.at + ' child@' + childAt + ' vec@' + vec.at + ' count=' + vec.count +
    ' slotsEnd=' + slotEnd);
  console.log('   entry0 table@' + (first ? first.table : '-') + ' vtable@' + (first ? first.vtable : '-') +
    ' vsize=' + (first ? first.vsize : '-') + ' osize=' + (first ? first.osize : '-') +
    ' fields=' + (first ? first.fields.map((f) => f.field + ':' + f.size).join(',') : '-'));
  console.log('   entries tableSpan=' + (first ? first.table : '-') + '..' + maxEnd + ' vtableSpan=' + vtMin + '..' + vtMax +
    ' distinctVtables=' + new Set(entries.map((e) => e.vtable)).size);
  sections.push({ rootField: rf.field, vec, childAt, entries });
}

// global picture: how much of the file is covered by known structures
console.log('\nsections', sections.length);
let minPos = Infinity;
for (const s of sections) { minPos = Math.min(minPos, s.vec.at, s.childAt); for (const e of s.entries) minPos = Math.min(minPos, e.table, e.vtable); }
console.log('earliest section-related byte', minPos);
