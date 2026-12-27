#!/usr/bin/env node
'use strict';

/*
 * Tests the one documented cross-file link to the hide table: EntranceListData
 * rows carry a hideId (u64) and a nameString (u32, ENG.sdb id).
 *
 *   node animation/tools/hidelink-hideid-overlap.js --hide <jsfb> --entrance <EntranceListData.jsfb>
 *
 * Reports how many non-zero EntranceListData hideIds exist in the hide table,
 * and prints the resolved names for any that do.
 */

const fs = require('fs');
const lib = require('./jsfb-append-lib');
const sdbReader = require('./sdb-2k26');

function arg(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const HIDE = arg('--hide', 'D:\\WWE2k26-resources\\demo\\test\\Hide\\HideCtrlData.hidelink.jsfb');
const ENTRANCE = arg('--entrance', 'D:\\games\\2k26-extracts-2\\aurora-full-extract-v116-20260903-221507\\Root\\Entrances\\EntranceListData.jsfb');
const SDB = arg('--sdb', 'D:\\games\\2k26-extracts-2\\aurora-full-extract-v116-20260903-221507\\Root\\Sdb\\ENG.sdb');

function reader(buf) {
  const u32 = (at) => (at >= 0 && at + 4 <= buf.length ? buf.readUInt32LE(at) : null);
  const table = (o) => { if (!Number.isInteger(o) || o <= 4 || o + 8 > buf.length) return null; try { return lib.tableAt(buf, o); } catch (e) { return null; } };
  return { u32, table };
}

// ---- hide keys
const hideBuf = fs.readFileSync(HIDE);
const h = reader(hideBuf);
const hideRoot = h.table(lib.readHeader(hideBuf).root);
const hideKeys = new Set();
for (const rf of hideRoot.fields) {
  const child = h.table(rf.at + h.u32(rf.at));
  if (!child) continue;
  let vec = null;
  for (const cf of child.fields) {
    const t = cf.at + h.u32(cf.at);
    const c = h.u32(t);
    if (!c || c > 500000) continue;
    const r0 = h.u32(t + 4);
    if (r0 === null || !h.table(t + 4 + r0)) continue;
    vec = { at: t, count: c };
    break;
  }
  if (!vec) continue;
  for (let i = 0; i < vec.count; i += 1) {
    const e = h.table(vec.at + 4 + i * 4 + h.u32(vec.at + 4 + i * 4));
    if (!e) continue;
    const kf = e.fields.find((f) => f.field === 0);
    if (!kf) continue;
    if (kf.size === 8) hideKeys.add(hideBuf.readBigUInt64LE(kf.at));
    else if (kf.size === 12) hideKeys.add(hideBuf.readBigUInt64LE(kf.at));
  }
}
console.log('hide keys (8-byte view)', hideKeys.size);

// ---- entrance rows
const entBuf = fs.readFileSync(ENTRANCE);
const e = reader(entBuf);
const entRoot = e.table(lib.readHeader(entBuf).root);
const rows = [];
for (const rf of entRoot.fields) {
  const child = e.table(rf.at + e.u32(rf.at));
  if (!child) continue;
  let vec = null;
  for (const cf of child.fields) {
    const t = cf.at + e.u32(cf.at);
    const c = e.u32(t);
    if (!c || c > 200000) continue;
    const r0 = e.u32(t + 4);
    if (r0 === null || !e.table(t + 4 + r0)) continue;
    vec = { at: t, count: c };
    break;
  }
  if (!vec) continue;
  for (let i = 0; i < vec.count; i += 1) {
    const r = e.table(vec.at + 4 + i * 4 + e.u32(vec.at + 4 + i * 4));
    if (!r) continue;
    const get = (id) => r.fields.find((f) => f.field === id);
    const idf = get(0);
    const namef = get(2);
    const hidef = get(1) && get(1).size === 8 ? get(1) : r.fields.find((f) => f.size === 8);
    const row = {
      section: rf.field,
      index: i,
      id: idf && idf.size === 4 ? entBuf.readUInt32LE(idf.at) : null,
      nameString: namef && namef.size === 4 ? entBuf.readUInt32LE(namef.at) : null,
      hideId: hidef ? entBuf.readBigUInt64LE(hidef.at) : null,
      hideField: hidef ? hidef.field : null,
    };
    rows.push(row);
  }
}
const nonZero = rows.filter((r) => r.hideId !== null && r.hideId !== 0n);
console.log('entrance rows', rows.length, 'with non-zero hideId', nonZero.length);

// ---- strings
const sdbBuf = fs.readFileSync(SDB);
const ix = sdbReader.indexRecords(sdbBuf);
const name = (id) => { const r = ix.get(id); return r && r.text ? r.text.slice(0, 60) : null; };

let hit = 0;
const examples = [];
for (const r of nonZero) {
  if (!hideKeys.has(r.hideId)) continue;
  hit += 1;
  if (examples.length < 10) examples.push({ hideId: r.hideId.toString(), nameString: r.nameString, name: name(r.nameString) });
}
console.log('non-zero hideIds present in the hide table:', hit);
if (examples.length) console.log(JSON.stringify(examples, null, 1));
else {
  console.log('sample non-zero hideIds:', JSON.stringify(nonZero.slice(0, 5).map((r) => ({ hideId: r.hideId.toString(), name: name(r.nameString) }))));
}
