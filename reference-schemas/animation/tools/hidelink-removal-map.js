#!/usr/bin/env node
'use strict';

/*
 * Characterises the structural edit the unlock CAK performs.
 *
 *   node animation/tools/hidelink-removal-map.js --stock <jsfb> --mod <jsfb>
 *
 * For each section it compares the child-table field sets of entries that exist
 * in both files, and reports: fields present only in stock (removed), fields
 * present only in the modified file (added), and width changes per field id.
 * Output is a per-section removal map.
 */

const fs = require('fs');
const lib = require('./jsfb-append-lib');

function arg(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const STOCK = arg('--stock', 'D:\\games\\2k26-extracts-2\\aurora-full-extract-v116-20260903-221507\\Root\\Hide\\HideCtrlData.hidelink.jsfb');
const MOD = arg('--mod', 'D:\\WWE2k26-resources\\demo\\test\\Hide\\HideCtrlData.hidelink.jsfb');
const SAMPLE = Number(arg('--sample', '60'));

function read(path) {
  const b = fs.readFileSync(path);
  const u32 = (at) => (at >= 0 && at + 4 <= b.length ? b.readUInt32LE(at) : null);
  const table = (o) => { if (!Number.isInteger(o) || o <= 4 || o + 8 > b.length) return null; try { return lib.tableAt(b, o); } catch (e) { return null; } };
  const root = table(lib.readHeader(b).root);
  const sections = [];
  for (const rf of root.fields) {
    const child = table(rf.at + u32(rf.at));
    if (!child) { sections.push(null); continue; }
    let vec = null;
    for (const cf of child.fields) {
      const t = cf.at + u32(cf.at);
      const c = u32(t);
      if (!c || c > 500000) continue;
      const r0 = u32(t + 4);
      if (r0 === null || !table(t + 4 + r0)) continue;
      vec = { at: t, count: c }; break;
    }
    if (!vec) { sections.push(null); continue; }
    const entries = new Map();
    for (let i = 0; i < vec.count; i += 1) {
      const e = table(vec.at + 4 + i * 4 + u32(vec.at + 4 + i * 4));
      if (!e) continue;
      const kf = e.fields.find((f) => f.field === 0);
      if (!kf) continue;
      const key = kf.size === 8 ? b.readBigUInt64LE(kf.at).toString(16)
        : kf.size === 12 ? b.subarray(kf.at, kf.at + 12).toString('hex')
          : String(u32(kf.at));
      const children = [];
      for (const f of e.fields) {
        if (f.size !== 4) continue;
        const v = u32(f.at);
        const sub = v === null ? null : table(f.at + v);
        if (!sub) continue;
        children.push({ id: f.field, fields: sub.fields.map((sf) => ({ id: sf.field, w: sf.size })) });
      }
      entries.set(key, children);
    }
    sections.push({ count: vec.count, entries });
  }
  return sections;
}

const stock = read(STOCK);
const mod = read(MOD);

for (let s = 0; s < stock.length; s += 1) {
  const a = stock[s];
  const c = mod[s];
  if (!a || !c) { console.log('S' + s + ': only one side'); continue; }

  const common = [];
  for (const k of c.entries.keys()) if (a.entries.has(k)) { common.push(k); if (common.length >= SAMPLE) break; }
  if (!common.length) { console.log('S' + s + ': no common keys'); continue; }

  const report = new Map();
  for (const k of common) {
    const ac = a.entries.get(k);
    const cc = c.entries.get(k);
    const ids = new Set([...ac.map((x) => x.id), ...cc.map((x) => x.id)]);
    for (const id of ids) {
      const af = ac.find((x) => x.id === id);
      const cf = cc.find((x) => x.id === id);
      const key = 'child u' + id;
      if (!report.has(key)) report.set(key, { onlyStock: new Map(), onlyMod: new Map(), widthChanged: new Map(), same: 0 });
      const rec = report.get(key);
      if (af && !cf) { for (const f of af.fields) rec.onlyStock.set(f.id + ':w' + f.w, (rec.onlyStock.get(f.id + ':w' + f.w) || 0) + 1); continue; }
      if (!af && cf) { for (const f of cf.fields) rec.onlyMod.set(f.id + ':w' + f.w, (rec.onlyMod.get(f.id + ':w' + f.w) || 0) + 1); continue; }
      for (const f of af.fields) {
        const other = cf.fields.find((x) => x.id === f.id);
        if (!other) { rec.onlyStock.set(f.id + ':w' + f.w, (rec.onlyStock.get(f.id + ':w' + f.w) || 0) + 1); continue; }
        if (other.w !== f.w) {
          const kk = f.id + ':' + f.w + '->' + other.w;
          rec.widthChanged.set(kk, (rec.widthChanged.get(kk) || 0) + 1);
        }
      }
      for (const f of cf.fields) if (!af.fields.find((x) => x.id === f.id)) rec.onlyMod.set(f.id + ':w' + f.w, (rec.onlyMod.get(f.id + ':w' + f.w) || 0) + 1);
      rec.same += 1;
    }
  }

  console.log('\nS' + s + ' common sampled ' + common.length);
  for (const [child, rec] of report) {
    const parts = [];
    if (rec.onlyStock.size) parts.push('removed fields: ' + [...rec.onlyStock.entries()].map(([k, n]) => k + ' x' + n).join(', '));
    if (rec.onlyMod.size) parts.push('added fields: ' + [...rec.onlyMod.entries()].map(([k, n]) => k + ' x' + n).join(', '));
    if (rec.widthChanged.size) parts.push('width changed: ' + [...rec.widthChanged.entries()].map(([k, n]) => k + ' x' + n).join(', '));
    console.log('   ' + child + ': ' + (parts.length ? parts.join(' | ') : 'identical field set'));
  }
}
