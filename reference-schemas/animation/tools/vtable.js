#!/usr/bin/env node
'use strict';

/*
 * Decodes and prints one table's vtable and field layout precisely.
 *
 *   node animation/tools/vtable.js <file> <tableOffset>
 */

const fs = require('fs');
const lib = require('./jsfb-append-lib');

const path = process.argv[2];
const at = Number(process.argv[3]);
const buf = fs.readFileSync(path);
const t = lib.tableAt(buf, at);
if (!t) { console.log('not a table at ' + at); process.exit(1); }
console.log('table@' + at + ' soff=' + buf.readInt32LE(at) + ' vtable@' + t.vtable + ' vsize=' + t.vsize + ' osize=' + t.osize);
const hex = (o, n) => buf.subarray(o, o + n).toString('hex').replace(/(..)/g, '$1 ').trim();
console.log('vtable hex ' + hex(t.vtable, t.vsize));
const rels = [];
for (let i = 0; i + 2 <= t.vsize - 4; i += 2) rels.push(buf.readUInt16LE(t.vtable + 4 + i));
console.log('rels ' + rels.join(','));
for (const f of t.fields) {
  const raw = f.size === 1 ? buf.readUInt8(f.at) : f.size === 2 ? buf.readUInt16LE(f.at) : f.size === 4 ? buf.readUInt32LE(f.at) : null;
  console.log('  f' + f.field + ' rel=+' + f.rel + ' at=' + f.at + ' w' + f.size + ' raw=' + raw +
    (f.size > 4 ? ' hex=' + hex(f.at, f.size) : '') +
    (f.size === 4 ? ' uoff->' + (f.at + buf.readUInt32LE(f.at)) : ''));
}
