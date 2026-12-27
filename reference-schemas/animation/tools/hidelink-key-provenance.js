#!/usr/bin/env node
'use strict';

/*
 * Tests whether the oracle's extra entry keys can be produced from ENG.sdb text
 * by the project's established name-hash conventions.
 *
 *   node animation/tools/hidelink-key-provenance.js <stock.jsfb> <oracle.jsfb> --sdb <ENG.sdb>
 */

const fs = require('fs');
const lib = require('./jsfb-append-lib');
const sdbReader = require('./sdb-2k26');

const arg = (flag, fallback) => {
  const i = process.argv.indexOf(flag);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const stockPath = process.argv[2];
const oraclePath = process.argv[3];
const sdbPath = arg('--sdb', 'D:\\games\\2k26-extracts-2\\aurora-full-extract-v116-20260903-221507\\Root\\Sdb\\ENG.sdb');

const MASK64 = (1n << 64n) - 1n;
function fnv1a64(buf) {
  let h = 0xcbf29ce484222325n;
  for (const c of buf) { h ^= BigInt(c); h = (h * 0x100000001b3n) & MASK64; }
  return h;
}

function readKeys(buf) {
  const u32 = (at) => (at >= 0 && at + 4 <= buf.length ? buf.readUInt32LE(at) : null);
  const table = (o) => {
    if (!Number.isInteger(o) || o <= 4 || o + 8 > buf.length) return null;
    try { return lib.tableAt(buf, o); } catch (_e) { return null; }
  };
  const root = table(lib.readHeader(buf).root);
  const out = [];
  for (const rf of root.fields) {
    const child = table(rf.at + u32(rf.at));
    const keys = new Set();
    if (child) {
      for (const cf of child.fields) {
        const t = cf.at + (u32(cf.at) || 0);
        const c = u32(t);
        if (c === null || c > 500000) continue;
        for (let i = 0; i < c; i += 1) {
          const slot = t + 4 + i * 4;
          const e = table(slot + (u32(slot) || 0));
          if (!e) continue;
          const kf = e.fields.find((f) => f.field === 0);
          if (kf && kf.size >= 8) keys.add(buf.readBigUInt64LE(kf.at).toString());
        }
        break;
      }
    }
    out.push(keys);
  }
  return out;
}

const stock = readKeys(fs.readFileSync(stockPath));
const oracle = readKeys(fs.readFileSync(oraclePath));

const sdbBuf = fs.readFileSync(sdbPath);
const index = sdbReader.indexRecords(sdbBuf);
const count = sdbBuf.readUInt32LE(4);
const texts = [];
for (let i = 0; i < count; i += 1) {
  const id = sdbBuf.readUInt32LE(8 + i * 12 + 8);
  const row = index.get(id);
  if (row && row.text) texts.push(row.text);
}
console.log('sdb texts', texts.length);

const hashIndex = new Map();
for (const text of texts) {
  for (const variant of [text, text.toLowerCase(), text.toUpperCase()]) {
    const h = fnv1a64(Buffer.from(variant, 'utf8'));
    if (!hashIndex.has(h.toString())) hashIndex.set(h.toString(), variant);
  }
}
console.log('fnv index', hashIndex.size);

for (let s = 0; s < Math.min(stock.length, oracle.length); s += 1) {
  const extra = [...oracle[s]].filter((k) => !stock[s].has(k));
  if (!extra.length) continue;
  const hit = extra.filter((k) => hashIndex.has(k));
  console.log('S' + s + ' new keys ' + extra.length + ' matched by ENG.sdb FNV-1a64: ' + hit.length +
    (hit.length ? ' e.g. ' + JSON.stringify(hit.slice(0, 3).map((k) => hashIndex.get(k))) : ''));
}
