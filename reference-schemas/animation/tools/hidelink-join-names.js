#!/usr/bin/env node
'use strict';

/*
 * Fills names into HideCtrlData.hidelink.named.json from the tables that
 * reference hide ids.
 *
 * Method: every mapped .jsfb table is scanned for 8-byte field values that
 * equal a hide-table key. For each match, the record's 4-byte fields are
 * resolved against ENG.sdb; the rarest readable string is taken as the name
 * (frequent strings are shared labels like "ATTENTION").
 *
 *   node animation/tools/hidelink-join-names.js [--hide <jsfb>] [--named <json>] [--root <extract root>]
 */

const fs = require('fs');
const path = require('path');
const lib = require('./jsfb-append-lib');
const sdbReader = require('./sdb-2k26');

function arg(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const REPO = path.join(__dirname, '..', '..');
const ROOT = arg('--root', 'D:\\games\\2k26-extracts-2\\aurora-full-extract-v116-20260903-221507\\Root');
const HIDE = arg('--hide', 'D:\\WWE2k26-resources\\demo\\test\\Hide\\HideCtrlData.hidelink.jsfb');
const NAMED = arg('--named', 'D:\\WWE2k26-resources\\demo\\test\\Hide\\HideCtrlData.hidelink.named.json');
const SDB = arg('--sdb', path.join(ROOT, 'Sdb', 'ENG.sdb'));
const TABLES_JSON = path.join(REPO, 'umbrella-app', 'app', 'data', 'jsfb-sections.json');
const OUT_REPORT = arg('--report', 'D:\\WWE2k26-resources\\demo\\test\\Hide\\HideCtrlData.hidelink.join-report.json');

// ---- hide keys, with their section/index
const hideBuf = fs.readFileSync(HIDE);
const u32 = (at) => (at >= 0 && at + 4 <= hideBuf.length ? hideBuf.readUInt32LE(at) : null);
const table = (o) => { if (!Number.isInteger(o) || o <= 4 || o + 8 > hideBuf.length) return null; try { return lib.tableAt(hideBuf, o); } catch (e) { return null; } };
const hideRoot = table(lib.readHeader(hideBuf).root);

const hideKeys = new Map();
for (const rf of hideRoot.fields) {
  const child = table(rf.at + u32(rf.at));
  if (!child) continue;
  let vec = null;
  for (const cf of child.fields) {
    const t = cf.at + u32(cf.at);
    const c = u32(t);
    if (!c || c > 500000) continue;
    const r0 = u32(t + 4);
    if (r0 === null || !table(t + 4 + r0)) continue;
    vec = { at: t, count: c };
    break;
  }
  if (!vec) continue;
  for (let i = 0; i < vec.count; i += 1) {
    const e = table(vec.at + 4 + i * 4 + u32(vec.at + 4 + i * 4));
    if (!e) continue;
    const kf = e.fields.find((f) => f.field === 0);
    if (!kf) continue;
    if (kf.size === 8) hideKeys.set(hideBuf.readBigUInt64LE(kf.at), { section: rf.field, index: i });
    else if (kf.size === 12) hideKeys.set(hideBuf.readBigUInt64LE(kf.at), { section: rf.field, index: i });
  }
}
console.log('hide keys', hideKeys.size);

// ---- string table
const sdbBuf = fs.readFileSync(SDB);
const ix = sdbReader.indexRecords(sdbBuf);
const texts = new Map();
for (let i = 0; i < sdbBuf.readUInt32LE(4); i += 1) {
  const id = sdbBuf.readUInt32LE(8 + i * 12 + 8);
  const row = ix.get(id);
  if (row && row.text) texts.set(id >>> 0, row.text);
}
console.log('sdb texts', texts.size);

// ---- scan tables
const tableList = JSON.parse(fs.readFileSync(TABLES_JSON, 'utf8')).tables || [];
const candidates = []; // { hideId, text, sdbId, table, section, field }
const scanned = [];

for (const entry of tableList) {
  const rel = entry.path;
  if (!rel || !/\.jsfb$/i.test(rel)) continue;
  const file = path.join(ROOT, ...rel.split('/'));
  if (!fs.existsSync(file)) continue;
  let buf;
  try { buf = fs.readFileSync(file); } catch (e) { continue; }
  const u = (at) => (at >= 0 && at + 4 <= buf.length ? buf.readUInt32LE(at) : null);
  const T = (o) => { if (!Number.isInteger(o) || o <= 4 || o + 8 > buf.length) return null; try { return lib.tableAt(buf, o); } catch (e) { return null; } };
  let root;
  try { root = T(lib.readHeader(buf).root); } catch (e) { root = null; }
  if (!root) continue;

  let matches = 0;
  for (const rf of root.fields) {
    const child = T(rf.at + u(rf.at));
    if (!child) continue;
    let vec = null;
    for (const cf of child.fields) {
      const t = cf.at + u(cf.at);
      const c = u(t);
      if (!c || c > 300000) continue;
      const r0 = u(t + 4);
      if (r0 === null || !T(t + 4 + r0)) continue;
      vec = { at: t, count: c };
      break;
    }
    if (!vec) continue;
    for (let i = 0; i < vec.count; i += 1) {
      const rec = T(vec.at + 4 + i * 4 + u(vec.at + 4 + i * 4));
      if (!rec) continue;
      let hitId = null;
      for (const f of rec.fields) {
        if (f.size !== 8) continue;
        const v = buf.readBigUInt64LE(f.at);
        if (hideKeys.has(v)) { hitId = v; break; }
      }
      if (hitId === null) continue;
      matches += 1;
      for (const f of rec.fields) {
        if (f.size !== 4) continue;
        const v = u(f.at);
        const text = texts.get(v >>> 0);
        if (text === undefined) continue;
        candidates.push({ hideId: hitId.toString(), text: text.slice(0, 120), sdbId: v >>> 0, table: rel, section: rf.field, field: f.field });
      }
    }
  }
  if (matches) scanned.push({ table: rel, matches });
}

console.log('tables with matches', scanned.length);
console.log('candidate strings', candidates.length);

// ---- pick the rarest readable string per hideId
const freq = new Map();
for (const c of candidates) freq.set(c.text, (freq.get(c.text) || 0) + 1);
const readable = (t) => /[A-Za-z]{3,}/.test(t);
const best = new Map();
for (const c of candidates) {
  if (!readable(c.text)) continue;
  const score = freq.get(c.text);
  const prev = best.get(c.hideId);
  if (!prev || score < prev.score || (score === prev.score && c.text.length > prev.text.length)) {
    best.set(c.hideId, { ...c, score });
  }
}
console.log('hideIds with a name', best.size);

// ---- write into named.json
const named = JSON.parse(fs.readFileSync(NAMED, 'utf8'));
let filled = 0;
const perSection = {};
for (const section of named.sections) {
  for (const e of section.entries) {
    if (e.name) continue;
    const hex = String(e.key || '');
    if (hex.length !== 16 && hex.length !== 24) continue;
    let id;
    try { id = Buffer.from(hex, 'hex').readBigUInt64LE(0).toString(); } catch (err) { continue; }
    const hit = best.get(id);
    if (!hit) continue;
    e.name = hit.text;
    e.nameSdbId = hit.sdbId;
    e.join = { method: 'cross-table-hideId', table: hit.table, tableSection: hit.section, field: hit.field };
    filled += 1;
    perSection[section.rootField] = (perSection[section.rootField] || 0) + 1;
  }
}

named.joinEvidence = {
  method: 'cross-table hideId join',
  hideKeys: hideKeys.size,
  tablesWithMatches: scanned.length,
  hideIdsNamed: best.size,
  entriesFilled: filled,
  perSection,
  tables: scanned
};
fs.writeFileSync(NAMED, JSON.stringify(named), 'utf8');
fs.writeFileSync(OUT_REPORT, JSON.stringify({ hideKeys: hideKeys.size, scanned, hideIdsNamed: best.size, entriesFilled: filled, perSection, sample: [...best.entries()].slice(0, 20).map(([k, v]) => ({ hideId: k, name: v.text, table: v.table })) }, null, 2), 'utf8');

console.log('entries filled', filled);
console.log('per section', JSON.stringify(perSection));
console.log('named.json bytes', fs.statSync(NAMED).size);
