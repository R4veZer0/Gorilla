#!/usr/bin/env node
'use strict';

/*
 * Byte-parity gate for .hidelink.jsfb rebuilds.
 *
 *   node animation/tools/verify-hide-parity.js <a.jsfb> <b.jsfb>
 *
 * Exits 0 only when the two files are byte-identical. Otherwise prints, in
 * order: both sha256s, both lengths, the first differing byte offset, and a
 * structural diff (per section: entry count, key set delta, and per entry the
 * field ids, widths and values that differ).
 */

const fs = require('fs');
const crypto = require('crypto');
const lib = require('./jsfb-append-lib');

const aPath = process.argv[2];
const bPath = process.argv[3];
if (!aPath || !bPath) {
  console.error('usage: node animation/tools/verify-hide-parity.js <a.jsfb> <b.jsfb>');
  process.exit(2);
}

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();

let ab;
let bb;
try {
  ab = fs.readFileSync(aPath);
  bb = fs.readFileSync(bPath);
} catch (error) {
  console.error('read failed: ' + error.message);
  process.exit(3);
}

const shaA = sha(ab);
const shaB = sha(bb);

let firstDiff = -1;
const min = Math.min(ab.length, bb.length);
if (ab.length === bb.length) {
  for (let i = 0; i < min; i += 1) {
    if (ab[i] !== bb[i]) { firstDiff = i; break; }
  }
  if (firstDiff < 0 && ab.length !== bb.length) firstDiff = min;
} else {
  firstDiff = -1;
  for (let i = 0; i < min; i += 1) {
    if (ab[i] !== bb[i]) { firstDiff = i; break; }
  }
  if (firstDiff < 0) firstDiff = min;
}

console.log('a   ' + aPath);
console.log('sha256 a ' + shaA);
console.log('b   ' + bPath);
console.log('sha256 b ' + shaB);
console.log('length a ' + ab.length);
console.log('length b ' + bb.length);
console.log('first diff offset ' + firstDiff);

if (shaA === shaB) {
  console.log('PARITY OK');
  process.exit(0);
}
console.log('PARITY FAIL');

// ---------------------------------------------------------------- structure

function valueOf(buf, at, w) {
  if (w === 1) return buf.readUInt8(at);
  if (w === 2) return buf.readUInt16LE(at);
  if (w === 4) return buf.readUInt32LE(at);
  if (w === 8) return '0x' + buf.readBigUInt64LE(at).toString(16);
  return '0x' + buf.subarray(at, at + w).toString('hex');
}

function readModel(buf) {
  const u32 = (at) => (at >= 0 && at + 4 <= buf.length ? buf.readUInt32LE(at) : null);
  const table = (o) => {
    if (!Number.isInteger(o) || o <= 4 || o + 8 > buf.length) return null;
    try { return lib.tableAt(buf, o); } catch (_e) { return null; }
  };
  let rootAt;
  try {
    rootAt = lib.readHeader(buf).root;
  } catch (error) {
    return { error: error.message, sections: [] };
  }
  const root = table(rootAt);
  if (!root) return { error: 'no root table at ' + rootAt, sections: [] };

  const sections = [];
  for (const rf of root.fields) {
    const childAt = u32(rf.at) === null ? null : rf.at + u32(rf.at);
    const child = table(childAt);
    if (!child) { sections.push({ field: rf.field, absent: true, count: 0, entries: new Map() }); continue; }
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
    if (!vec) { sections.push({ field: rf.field, absent: true, count: 0, entries: new Map() }); continue; }

    const entries = new Map();
    for (let i = 0; i < vec.count; i += 1) {
      const slot = vec.at + 4 + i * 4;
      const rel = u32(slot);
      const entry = rel ? table(slot + rel) : null;
      if (!entry) continue;
      const keyField = entry.fields.find((f) => f.field === 0);
      const key = keyField ? valueOf(buf, keyField.at, keyField.size) : '#' + i;
      const values = new Map();
      const widths = new Map();
      for (const f of entry.fields) {
        let child = null;
        if (f.size === 4) {
          const v = u32(f.at);
          if (v) child = table(f.at + v);
        }
        if (child) {
          for (const sf of child.fields) {
            const path = 'u' + f.field + '.' + sf.field;
            values.set(path, valueOf(buf, sf.at, sf.size));
            widths.set(path, sf.size);
          }
          continue;
        }
        const path = 'f' + f.field;
        values.set(path, valueOf(buf, f.at, f.size));
        widths.set(path, f.size);
      }
      entries.set(String(key), { values, widths });
    }
    sections.push({ field: rf.field, absent: false, count: vec.count, entries });
  }
  return { error: null, sections };
}

const A = readModel(ab);
const B = readModel(bb);
if (A.error) console.log('a structure error: ' + A.error);
if (B.error) console.log('b structure error: ' + B.error);

const MAX_PER_SECTION = 8;
let shown = 0;
const n = Math.max(A.sections.length, B.sections.length);
for (let s = 0; s < n; s += 1) {
  const a = A.sections[s];
  const bmodel = B.sections[s];
  if (!a && !bmodel) continue;
  if (!a || !bmodel) {
    console.log('\nS' + s + ': present on one side only');
    continue;
  }
  const common = [];
  for (const k of a.entries.keys()) if (bmodel.entries.has(k)) common.push(k);
  const onlyA = [...a.entries.keys()].filter((k) => !bmodel.entries.has(k));
  const onlyB = [...bmodel.entries.keys()].filter((k) => !a.entries.has(k));

  const diffs = [];
  for (const k of common) {
    const ea = a.entries.get(k);
    const eb = bmodel.entries.get(k);
    for (const [path, va] of ea.values) {
      const vb = eb.values.get(path);
      const wa = ea.widths.get(path);
      const wb = eb.widths.get(path);
      if (vb === undefined) { diffs.push([k, path, wa, va, 'absent']); continue; }
      if (String(va) !== String(vb)) diffs.push([k, path, wa, va, vb]);
      else if (wa !== wb) diffs.push([k, path, wa, va, vb]);
    }
    for (const [path, vb] of eb.values) if (!ea.values.has(path)) diffs.push([k, path, ea.widths.get(path), 'absent', vb]);
  }
  if (a.count === bmodel.count && onlyA.length === 0 && onlyB.length === 0 && diffs.length === 0) continue;

  console.log('\nS' + s + ' (root field ' + a.field + '): entries a=' + a.count + ' b=' + bmodel.count +
    (a.absent ? ' [a absent]' : '') + (bmodel.absent ? ' [b absent]' : ''));
  if (onlyA.length) console.log('  keys only in a: ' + onlyA.length + ' ' + JSON.stringify(onlyA.slice(0, 5)));
  if (onlyB.length) console.log('  keys only in b: ' + onlyB.length + ' ' + JSON.stringify(onlyB.slice(0, 5)));
  if (diffs.length) console.log('  differing fields on common keys: ' + diffs.length);
  for (const [k, path, w, va, vb] of diffs.slice(0, MAX_PER_SECTION)) {
    console.log('    key ' + k + ' ' + path + ' w' + w + ': ' + va + ' -> ' + vb);
    shown += 1;
  }
  if (diffs.length > MAX_PER_SECTION) console.log('    … ' + (diffs.length - MAX_PER_SECTION) + ' more in this section');
}
console.log('\nstructural differences shown: ' + shown);
process.exit(1);
