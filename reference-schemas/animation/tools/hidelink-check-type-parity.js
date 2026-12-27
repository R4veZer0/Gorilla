#!/usr/bin/env node
'use strict';

/*
 * Asserts the semantic unlock edit: every Hide_Data child table's type field
 * (inner field 0) must be 0. Reports any entry whose type is non-zero, and any
 * key present in both files whose type differs between them.
 *
 *   node animation/tools/hidelink-check-type-parity.js <a.jsfb> <b.jsfb>
 *
 * Exit 0 when both files have no non-zero type on a common entry.
 */

const fs = require('fs');
const lib = require('./jsfb-append-lib');

const u32 = (buf, at) => (at >= 0 && at + 4 <= buf.length ? buf.readUInt32LE(at) : null);
const tableAt = (buf, at) => {
  if (!Number.isInteger(at) || at <= 4 || at + 8 > buf.length) return null;
  try { return lib.tableAt(buf, at); } catch (_e) { return null; }
};

function readTypes(file) {
  const buf = fs.readFileSync(file);
  const root = tableAt(buf, lib.readHeader(buf).root);
  const out = [];
  for (const rf of root.fields) {
    const child = tableAt(buf, rf.at + u32(buf, rf.at));
    const types = new Map();
    if (child) {
      for (const cf of child.fields) {
        const target = cf.at + (u32(buf, cf.at) || 0);
        const count = u32(buf, target);
        if (count === null || count > 500000) continue;
        for (let i = 0; i < count; i += 1) {
          const slot = target + 4 + i * 4;
          const entry = tableAt(buf, slot + (u32(buf, slot) || 0));
          if (!entry) continue;
          const kf = entry.fields.find((f) => f.field === 0);
          if (!kf || kf.size < 8) continue;
          const key = buf.readBigUInt64LE(kf.at).toString();
          for (const f of entry.fields) {
            if (f.size !== 4) continue;
            const sub = tableAt(buf, f.at + u32(buf, f.at));
            if (!sub) continue;
            const f0 = sub.fields.find((x) => x.field === 0);
            const f2 = sub.fields.find((x) => x.field === 2);
            const f8 = sub.fields.find((x) => x.field === 8);
            if (!f0 || f0.size !== 1 || !f2 || !f8) continue;
            types.set(key, buf.readUInt8(f0.at));
            break;
          }
        }
        break;
      }
    }
    out.push(types);
  }
  return out;
}

const A = readTypes(process.argv[2]);
const B = readTypes(process.argv[3]);

let nonZeroA = 0;
let nonZeroB = 0;
let differing = 0;
for (let s = 0; s < Math.max(A.length, B.length); s += 1) {
  const a = A[s] || new Map();
  const b = B[s] || new Map();
  for (const v of a.values()) if (v !== 0) nonZeroA += 1;
  for (const v of b.values()) if (v !== 0) nonZeroB += 1;
  for (const [k, va] of a) {
    if (!b.has(k)) continue;
    if (b.get(k) !== va) differing += 1;
  }
}
console.log('a non-zero types ' + nonZeroA + ', b non-zero types ' + nonZeroB + ', common keys with differing type ' + differing);
process.exit(nonZeroA === 0 && differing === 0 ? 0 : 1);
