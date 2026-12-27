#!/usr/bin/env node
'use strict';

/*
 * Applies the WWE 2K26 hide-file unlock edit set to a stock
 * Hide/HideCtrlData.hidelink.jsfb, writing a new file.
 *
 *   node animation/tools/hidelink-rebuild.js --stock <in.jsfb> --out <out.jsfb>
 *
 * Edit set applied (all width-preserving value writes; the source layout and
 * every table/vtable offset stay valid by construction):
 *   1. Hide_Data.type (inner field 0) = 0 on every entry of every section.
 *   2. The per-section structural removals the unlock file performs: the
 *      listed Hide_Data fields are cleared.
 *
 * Exit 0 only when the output file was written.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const lib = require('./jsfb-append-lib');

function arg(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const STOCK = arg('--stock', null);
const OUT = arg('--out', null);
if (!STOCK || !OUT) {
  console.error('usage: node animation/tools/hidelink-rebuild.js --stock <in.jsfb> --out <out.jsfb>');
  process.exit(2);
}

const u32 = (buf, at) => (at >= 0 && at + 4 <= buf.length ? buf.readUInt32LE(at) : null);
const tableAt = (buf, at) => {
  if (!Number.isInteger(at) || at <= 4 || at + 8 > buf.length) return null;
  try { return lib.tableAt(buf, at); } catch (_e) { return null; }
};

// Structural removals the unlock file performs, per root section, on the
// entry's Hide_Data child table.
const REMOVALS = {
  1: [7], 4: [7], 7: [5], 9: [7, 12, 13], 11: [5], 14: [7, 5], 17: [5],
  18: [5], 21: [5], 28: [12, 13], 30: [7, 11, 12, 13, 16], 33: [11, 12, 13, 16],
};

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex').toUpperCase();
}

const source = fs.readFileSync(STOCK);
if (path.resolve(STOCK).toLowerCase() === path.resolve(OUT).toLowerCase()) {
  console.error('refusing to overwrite the stock file');
  process.exit(3);
}
const out = Buffer.from(source);

const header = lib.readHeader(source);
const root = tableAt(source, header.root);
if (!root) {
  console.error('stock root table is unreadable');
  process.exit(4);
}

// A Hide_Data table is identified structurally: a 1-byte field 0 (the type),
// a 4-byte field 2 and a 4-byte field 8.
function isHideData(t) {
  const f0 = t.fields.find((f) => f.field === 0);
  const f2 = t.fields.find((f) => f.field === 2);
  const f8 = t.fields.find((f) => f.field === 8);
  return Boolean(f0 && f0.size === 1 && f2 && f2.size === 4 && f8 && f8.size === 4);
}

let sections = 0;
let entries = 0;
let hideTables = 0;
let typeWrites = 0;
let removalWrites = 0;
const perSection = [];

for (const rf of root.fields) {
  const child = tableAt(source, rf.at + u32(source, rf.at));
  if (!child) { perSection.push({ section: rf.field, skipped: 'no child table' }); continue; }
  let vector = null;
  for (const cf of child.fields) {
    const target = cf.at + (u32(source, cf.at) || 0);
    const count = u32(source, target);
    if (count === null || count > 500000) continue;
    vector = { at: target, count };
    break;
  }
  if (!vector) { perSection.push({ section: rf.field, skipped: 'no entry vector' }); continue; }
  sections += 1;
  const removals = REMOVALS[rf.field] || [];
  const stat = { section: rf.field, entries: vector.count, typeZeroed: 0, fieldsCleared: 0 };

  for (let i = 0; i < vector.count; i += 1) {
    const slot = vector.at + 4 + i * 4;
    const entry = tableAt(source, slot + (u32(source, slot) || 0));
    if (!entry) continue;
    entries += 1;
    for (const f of entry.fields) {
      if (f.size !== 4) continue;
      const sub = tableAt(source, f.at + u32(source, f.at));
      if (!sub || !isHideData(sub)) continue;
      hideTables += 1;
      const typeField = sub.fields.find((x) => x.field === 0);
      const at = typeField.at;
      if (out[at] !== 0) { out[at] = 0; typeWrites += 1; stat.typeZeroed += 1; }
      for (const id of removals) {
        const target = sub.fields.find((x) => x.field === id);
        if (!target) continue;
        const width = Math.min(target.size, 8);
        let any = false;
        for (let k = 0; k < width; k += 1) if (out[target.at + k] !== 0) any = true;
        if (!any) continue;
        out.fill(0, target.at, target.at + width);
        removalWrites += 1;
        stat.fieldsCleared += 1;
      }
    }
  }
  perSection.push(stat);
}

fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
fs.writeFileSync(OUT, out);

console.log(JSON.stringify({
  stock: path.resolve(STOCK),
  stockBytes: source.length,
  stockSha256: sha256(source),
  out: path.resolve(OUT),
  outBytes: out.length,
  outSha256: sha256(out),
  sections,
  entries,
  hideDataTables: hideTables,
  typeValuesZeroed: typeWrites,
  removedFieldsCleared: removalWrites,
  perSection,
}, null, 2));
process.exit(0);
