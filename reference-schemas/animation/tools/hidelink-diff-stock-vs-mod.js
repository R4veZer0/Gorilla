#!/usr/bin/env node
'use strict';

/*
 * Diffs a stock .hidelink.jsfb against a modified one and reports, per section
 * and per child/inner field, exactly which values changed.
 *
 *   node animation/tools/hidelink-diff-stock-vs-mod.js --stock <jsfb> --mod <jsfb>
 */

const fs = require('fs');
const lib = require('./jsfb-append-lib');

function arg(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const STOCK = arg('--stock', 'D:\\games\\2k26-extracts-2\\aurora-full-extract-v116-20260903-221507\\Root\\Hide\\HideCtrlData.hidelink.jsfb');
const MOD = arg('--mod', 'D:\\WWE2k26-resources\\demo\\test\\Hide\\HideCtrlData.hidelink.jsfb');
const MAX_SAMPLES = Number(arg('--samples', '3'));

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
      const target = cf.at + u32(cf.at);
      const count = u32(target);
      if (!count || count > 500000) continue;
      const rel0 = u32(target + 4);
      if (rel0 === null || !table(target + 4 + rel0)) continue;
      vec = { at: target, count };
      break;
    }
    if (!vec) { sections.push(null); continue; }

    const entries = new Map();
    for (let i = 0; i < vec.count; i += 1) {
      const entry = table(vec.at + 4 + i * 4 + u32(vec.at + 4 + i * 4));
      if (!entry) continue;
      const kf = entry.fields.find((f) => f.field === 0);
      if (!kf) continue;
      const key = kf.size === 8 ? b.readBigUInt64LE(kf.at).toString(16)
        : kf.size === 12 ? b.subarray(kf.at, kf.at + 12).toString('hex')
          : String(u32(kf.at));
      const values = new Map();
      for (const f of entry.fields) {
        if (f.size === 4) {
          const v = u32(f.at);
          const sub = v === null ? null : table(f.at + v);
          if (sub) {
            for (const sf of sub.fields) {
              const path = 'u' + f.field + '.' + sf.field;
              if (sf.size === 1) values.set(path, b.readUInt8(sf.at));
              else if (sf.size === 2) values.set(path, b.readUInt16LE(sf.at));
              else if (sf.size === 4) values.set(path, b.readUInt32LE(sf.at));
              else if (sf.size === 8) values.set(path, b.readBigUInt64LE(sf.at));
            }
            continue;
          }
        }
        if (f.size === 1) values.set('f' + f.field, b.readUInt8(f.at));
        else if (f.size === 2) values.set('f' + f.field, b.readUInt16LE(f.at));
        else if (f.size === 4) values.set('f' + f.field, u32(f.at));
      }
      entries.set(key, values);
    }
    sections.push({ count: vec.count, entries });
  }
  return { bytes: b.length, sections };
}

const stock = read(STOCK);
const mod = read(MOD);
console.log('stock', stock.bytes, 'sections', stock.sections.length);
console.log('mod  ', mod.bytes, 'sections', mod.sections.length);

let grand = 0;
for (let s = 0; s < Math.max(stock.sections.length, mod.sections.length); s += 1) {
  const a = stock.sections[s];
  const c = mod.sections[s];
  if (!a || !a.entries || !c || !c.entries) {
    console.log('\nS' + s + ': not comparable (stock ' + (a ? a.count : 'none') + ', mod ' + (c ? c.count : 'none') + ')');
    continue;
  }

  const common = [];
  for (const k of c.entries.keys()) if (a.entries.has(k)) common.push(k);

  const stats = new Map();
  const changedKeys = new Set();
  for (const k of common) {
    const av = a.entries.get(k);
    const cv = c.entries.get(k);
    for (const [path, value] of cv) {
      if (!av.has(path)) continue;
      const before = av.get(path);
      if (String(before) === String(value)) continue;
      changedKeys.add(k);
      if (!stats.has(path)) stats.set(path, { n: 0, toZero: 0, fromZero: 0, samples: [] });
      const rec = stats.get(path);
      rec.n += 1;
      if (String(value) === '0') rec.toZero += 1;
      if (String(before) === '0') rec.fromZero += 1;
      if (rec.samples.length < MAX_SAMPLES) rec.samples.push(before + ' -> ' + value);
    }
  }

  console.log('\nS' + s, 'stock', a.count, 'mod', c.count, 'common', common.length, 'entriesChanged', changedKeys.size);
  const rows = [...stats.entries()].sort((x, y) => y[1].n - x[1].n).slice(0, 8);
  for (const [path, rec] of rows) {
    console.log('   ' + path.padEnd(28) + ' n=' + String(rec.n).padStart(6) +
      ' toZero=' + String(rec.toZero).padStart(6) + ' fromZero=' + String(rec.fromZero).padStart(5) +
      '  ' + rec.samples.join(' | '));
    grand += rec.n;
  }
}
console.log('\ntotal changed field values', grand);
