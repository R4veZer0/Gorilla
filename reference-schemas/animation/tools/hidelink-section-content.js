#!/usr/bin/env node
'use strict';

/*
 * Prints the string-table content of every vector section in a .hidelink.jsfb,
 * so each section can be identified from its own data.
 *
 *   node animation/tools/hidelink-section-content.js --source <hide.jsfb> --sdb <ENG.sdb> [--sample N]
 */

const fs = require('fs');
const lib = require('./jsfb-append-lib');
const sdbReader = require('./sdb-2k26');

function arg(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const source = arg('--source', 'D:\\WWE2k26-resources\\demo\\test\\Hide\\HideCtrlData.hidelink.jsfb');
const sdbPath = arg('--sdb', 'D:\\games\\2k26-extracts-2\\aurora-full-extract-v116-20260903-221507\\Root\\Sdb\\ENG.sdb');
const sampleLimit = Number(arg('--sample', '1500'));

const sdbBuf = fs.readFileSync(sdbPath);
const ix = sdbReader.indexRecords(sdbBuf);
const texts = new Map();
for (let i = 0; i < sdbBuf.readUInt32LE(4); i += 1) {
  const id = sdbBuf.readUInt32LE(8 + i * 12 + 8);
  const row = ix.get(id);
  if (row && row.text) texts.set(id >>> 0, row.text);
}
console.log('sdb texts', texts.size);

const src = fs.readFileSync(source);
const u32 = (at) => (at >= 0 && at + 4 <= src.length ? src.readUInt32LE(at) : null);
const table = (o) => { if (!Number.isInteger(o) || o <= 4 || o + 8 > src.length) return null; try { return lib.tableAt(src, o); } catch (e) { return null; } };
const root = table(lib.readHeader(src).root);

for (const rf of root.fields) {
  const child = table(rf.at + u32(rf.at));
  if (!child) continue;
  let vec = null;
  for (const cf of child.fields) {
    const target = cf.at + u32(cf.at);
    const count = u32(target);
    if (!count || count > 500000) continue;
    const rel0 = u32(target + 4);
    if (rel0 === null || !table(target + 4 + rel0)) continue;
    vec = { at: target, count };
    break;
  }
  if (!vec) continue;

  const counts = new Map();
  const perEntry = [];
  const limit = Math.min(vec.count, sampleLimit);
  for (let i = 0; i < limit; i += 1) {
    const entry = table(vec.at + 4 + i * 4 + u32(vec.at + 4 + i * 4));
    if (!entry) continue;
    const found = [];
    for (const f of entry.fields) {
      if (f.size !== 4) continue;
      const v = u32(f.at);
      const sub = v === null ? null : table(f.at + v);
      if (!sub) continue;
      for (const sf of sub.fields) {
        if (sf.size !== 4) continue;
        const sv = u32(sf.at);
        const text = texts.get(sv >>> 0);
        if (text === undefined) continue;
        counts.set(text, (counts.get(text) || 0) + 1);
        if (found.length < 3) found.push(text.slice(0, 44));
      }
    }
    if (perEntry.length < 3) perEntry.push(found);
  }

  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
  console.log('\nS' + rf.field, 'entries', vec.count, 'sampled', limit, 'distinctStrings', counts.size);
  console.log('  top:', top.map(([t, n]) => n + 'x ' + JSON.stringify(t.slice(0, 40))).join('  ') || '(none)');
  console.log('  entries:', JSON.stringify(perEntry).slice(0, 360));
}
