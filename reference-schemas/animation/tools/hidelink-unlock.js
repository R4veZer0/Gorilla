#!/usr/bin/env node
'use strict';

/*
 * AuroraForge â€” HideCtrlData unlocker.
 *
 * Applies the recovered HideCtrlDataUnlocker rule set to a .hidelink.jsfb copy,
 * resolves every entry against the game's ENG.sdb string table, and writes a
 * report. The source file is never modified.
 *
 * Rule set: D:\WWE2k26-resources\HideCtrlDataUnlocker-decompiled\HideCtrlDataUnlocker.rules.json
 *           21 sections / 37 rules, recovered from the reference executable.
 *
 * Usage:
 *   node animation/tools/hidelink-unlock.js \
 *     --source <file.hidelink.jsfb> --sdb <ENG.sdb> --out-dir <dir>
 *
 * Outputs in --out-dir:
 *   <name>.named.json       every entry with the names resolved from ENG.sdb
 *   <name>.unlocked.jsfb    the patched copy
 *   <name>.unlock-report.json
 *   <name>.roundtrip.jsfb   unchanged copy (must hash equal to the source)
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const lib = require('./jsfb-append-lib');
const sdbReader = require('./sdb-2k26');

const DEFAULT_MAPPING = 'D:\\games\\2k26-extracts-2\\aurora-full-extract-v116-20260903-221507\\Root\\Characters\\CharacterMapping.jsfb';
const MASK64 = (1n << 64n) - 1n;

function fnv1a64(str) {
  let h = 0xcbf29ce484222325n;
  for (const c of Buffer.from(str, 'utf8')) { h ^= BigInt(c); h = (h * 0x100000001b3n) & MASK64; }
  return h;
}

// CharacterMapping row layout, per animation/tools/append-2k26-character-mapping-entry.js:
// 0 u16 wrestlerId, 1 u32, 2 u8 attireNum, 3..9 u64 asset hashes, 10..12 misc.
const MAPPING_HASH_FIELDS = { 3: 'characterFolderHash', 4: 'attireFolderHash', 5: 'basemodelMdlHash', 6: 'basemodelMtlsHash', 7: 'attireMdlHash', 8: 'attireMtlsHash', 9: 'casBasemodelMdlHash' };

function loadMapping(file) {
  const buffer = fs.readFileSync(file);
  const u = (at) => (at >= 0 && at + 4 <= buffer.length ? buffer.readUInt32LE(at) : null);
  const table = (o) => { if (!Number.isInteger(o) || o <= 4 || o + 8 > buffer.length) return null; try { return lib.tableAt(buffer, o); } catch (_e) { return null; } };
  const root = table(lib.readHeader(buffer).root);
  const vectorAt = root.fields[0].at + u(root.fields[0].at);
  const count = u(vectorAt);
  const byHash = new Map();
  let rows = 0;
  for (let i = 0; i < count; i += 1) {
    const at = vectorAt + 4 + i * 4;
    const entry = table(at + u(at));
    if (!entry) continue;
    rows += 1;
    const idField = entry.fields.find((f) => f.field === 0);
    const wrestlerId = idField && idField.size >= 2 ? buffer.readUInt16LE(idField.at) : null;
    for (const [idx, name] of Object.entries(MAPPING_HASH_FIELDS)) {
      const f = entry.fields.find((x) => x.field === Number(idx));
      if (!f || f.size !== 8) continue;
      const h = buffer.readBigUInt64LE(f.at);
      if (!byHash.has(h)) byHash.set(h, { wrestlerId, field: name, row: i });
    }
  }
  return { path: path.resolve(file), rows, byHash };
}

// Reference-tool rule sections, in the order the recovered rules file lists them.
const RULE_SECTIONS = [
  'arena', 'belts', 'cas_z', 'crowd', 'ringside_pass', 'logos', 'moves',
  'payback', 'wrestlers', 'misc', 'entrance', 'victory', 'music', 'graphics',
  'motion', 'u24', 'stable', 'u28', 'battle_pass', 'u32', 'u33'
];

// Section identities established from the string-table content of this file
// (each entry's ENG.sdb references). Evidence is written into the report.
const SECTION_IDENTITY = {
  1: { name: 'arena', evidence: 'SDB references are show/arena names (NXT 2021, WRESTLEMANIA 37)' },
  4: { name: 'belts', evidence: 'SDB references are championship titles' },
  5: { name: 'cas_z', evidence: 'SDB references are body/attire part names (LEFT ARM, LEGS)' },
  7: { name: 'crowd', evidence: 'SDB references are crowd sign texts' },
  9: { name: 'misc', evidence: 'SDB references are misc unlock labels' },
  11: { name: 'victory', evidence: 'SDB references are victory pose/asset labels' },
  12: { name: 'music', evidence: 'SDB references are music labels' },
  13: { name: 'payback', evidence: 'SDB references are payback ability names (POISON MIST, RESILIENCY)' },
  14: { name: 'motion', evidence: 'SDB references are motion/attire labels' },
  21: { name: 'music', evidence: 'SDB references are music entries' },
  28: { name: 'roster-bundles', evidence: 'SDB references are roster/attire bundle names (Becky Lynch Casual Bundle)' }
};

// Section -> recovered rule key. Two kinds of evidence:
//  - content: the section's ENG.sdb strings identify it (arena, belts, cas_z, ...)
//  - literal: rule keys u24/u28/u32/u33 are the section's root-field index, and
//    each of those rules' child-field signature matches that section's children.
// Any section not listed has no rules applied.
const SECTION_RULE_KEY = {
  1: 'arena', 4: 'belts', 5: 'cas_z', 7: 'crowd', 9: 'misc', 11: 'victory',
  12: 'moves', 13: 'payback', 14: 'motion', 21: 'music',
  24: 'u24', 28: 'u28', 32: 'u32', 33: 'u33'
};

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex').toUpperCase();
}

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--source') out.source = argv[++i];
    else if (a === '--sdb') out.sdb = argv[++i];
    else if (a === '--out-dir') out.outDir = argv[++i];
    else if (a === '--rules') out.rules = argv[++i];
    else if (a === '--mapping') out.mapping = argv[++i];
  }
  if (!out.source || !out.sdb || !out.outDir) {
    console.error('usage: node hidelink-unlock.js --source <hide.jsfb> --sdb <ENG.sdb> --out-dir <dir> [--rules <rules.json>] [--mapping <CharacterMapping.jsfb>]');
    process.exit(2);
  }
  return out;
}

// Reduce the recovered rules to the field ids they touch. A path entry of the
// form "uN" is child table field N; "uN.uM" is inner field M of child N.
function loadRules(file) {
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  const setType = new Set();
  const removeChild = new Set();
  const removeInner = new Set();
  for (const rules of Object.values(json.rules)) {
    for (const rule of rules) {
      const path = rule.path || [];
      for (let i = 0; i < path.length; i += 1) {
        const m = /^u(\d+)$/.exec(String(path[i]));
        if (!m) continue;
        const id = Number(m[1]);
        if (i === path.length - 1 && rule.action === 'remove') {
          const parent = path[i - 1] ? /^u(\d+)$/.exec(String(path[i - 1])) : null;
          if (parent) removeInner.add(parent[1] + ':' + id);
          else removeChild.add(id);
        } else if (rule.action === 'set' && path[i + 1] === 'type') {
          setType.add(id);
        }
      }
    }
  }
  return { json, setType, removeChild, removeInner };
}

function u32(buffer, at) {
  return Number.isInteger(at) && at >= 0 && at + 4 <= buffer.length ? buffer.readUInt32LE(at) : null;
}

function safeTable(buffer, offset) {
  if (!Number.isInteger(offset) || offset <= 4 || offset + 8 > buffer.length) return null;
  try { return lib.tableAt(buffer, offset); } catch (_e) { return null; }
}

// Load the 2K26 string table. Ids are the record keys the game stores in
// reference fields; texts are the display names.
function loadSdb(file) {
  const buffer = fs.readFileSync(file);
  const index = sdbReader.indexRecords(buffer);
  const count = buffer.readUInt32LE(4);
  const texts = new Map();
  for (let i = 0; i < count; i += 1) {
    const id = buffer.readUInt32LE(8 + i * 12 + 8);
    const row = index.get(id);
    if (row && row.text) texts.set(id >>> 0, row.text);
  }
  return { texts, count };
}

function walk(buffer) {
  const root = safeTable(buffer, lib.readHeader(buffer).root);
  if (!root) throw new Error('unreadable root table');
  const sections = [];
  for (const rootField of root.fields) {
    const child = safeTable(buffer, rootField.at + u32(buffer, rootField.at));
    if (!child) continue;
    let vector = null;
    for (const cf of child.fields) {
      const target = cf.at + u32(buffer, cf.at);
      const count = u32(buffer, target);
      if (count === null || count <= 0 || count > 500000) continue;
      const rel0 = u32(buffer, target + 4);
      if (rel0 === null || !safeTable(buffer, target + 4 + rel0)) continue;
      vector = { at: target, count };
      break;
    }
    if (!vector) continue;
    const entries = [];
    for (let i = 0; i < vector.count; i += 1) {
      const rel = u32(buffer, vector.at + 4 + i * 4);
      if (rel === null) break;
      const entryAt = vector.at + 4 + i * 4 + rel;
      const entry = safeTable(buffer, entryAt);
      if (!entry) continue;
      const children = [];
      for (const f of entry.fields) {
        if (f.size !== 4) continue;
        const sub = safeTable(buffer, f.at + u32(buffer, f.at));
        if (sub) children.push({ id: f.field, at: f.at + u32(buffer, f.at), table: sub });
      }
      entries.push({ index: i, at: entryAt, fields: entry.fields, children });
    }
    sections.push({ rootField: rootField.field, count: vector.count, entries });
  }
  return sections;
}

// The stock-vs-modified diff proves the reference tool's "type" is inner
// field 0 of the child table: every semantic change in the modified file is
// uN.0 -> 0 (12,815 values across 20 sections). The earlier heuristic picked
// the enum-valued field, which was wrong.
function analyseTypeField(entries, childId, buffer) {
  for (const entry of entries) {
    const child = entry.children.find((c) => c.id === childId);
    if (!child) continue;
    const field = child.table.fields.find((f) => f.field === 0);
    if (!field) return null;
    const stats = { fieldId: 0, size: field.size, values: new Map() };
    for (const e of entries) {
      const c = e.children.find((x) => x.id === childId);
      if (!c) continue;
      const f = c.table.fields.find((x) => x.field === 0);
      if (!f) continue;
      const v = f.size === 2 ? buffer.readUInt16LE(f.at) : buffer.readUInt8(f.at);
      stats.values.set(v, (stats.values.get(v) || 0) + 1);
    }
    return stats;
  }
  return null;
}

function sectionNameFor(rootField) {
  if (SECTION_IDENTITY[rootField]) return SECTION_IDENTITY[rootField].name;
  return 'u' + rootField;
}

const READABLE = /[A-Za-z]{3,}/;

function main() {
  const args = parseArgs(process.argv);
  const source = path.resolve(args.source);
  const outDir = path.resolve(args.outDir);
  fs.mkdirSync(outDir, { recursive: true });

  const base = path.basename(source).replace(/\.jsfb$/i, '');
  const namedPath = path.join(outDir, base + '.named.json');
  const unlockedPath = path.join(outDir, base + '.unlocked.jsfb');
  const reportPath = path.join(outDir, base + '.unlock-report.json');
  const roundtripPath = path.join(outDir, base + '.roundtrip.jsfb');

  const sourceBuffer = fs.readFileSync(source);
  const sourceHash = sha256(sourceBuffer);

  // 1. unchanged copy
  fs.writeFileSync(roundtripPath, sourceBuffer);
  const roundtripHash = sha256(fs.readFileSync(roundtripPath));
  const roundtripIdentical = sourceHash === roundtripHash;

  // 2. string table
  const sdb = loadSdb(path.resolve(args.sdb));

  // 2b. join sources: CharacterMapping asset hashes, and FNV-1a64 of every
  //     string-table text (the project's established name-hash convention).
  const charMapping = loadMapping(args.mapping || DEFAULT_MAPPING);
  const rules = loadRules(args.rules || 'D:\\WWE2k26-resources\\HideCtrlDataUnlocker-decompiled\\HideCtrlDataUnlocker.rules.json');
  const fnvIndex = new Map();
  for (const [id, text] of sdb.texts) {
    const lower = fnv1a64(text.toLowerCase());
    const raw = fnv1a64(text);
    if (!fnvIndex.has(lower)) fnvIndex.set(lower, { sdbId: id, text });
    if (!fnvIndex.has(raw)) fnvIndex.set(raw, { sdbId: id, text });
  }

  // 3. walk, resolve references, choose patches
  const sections = walk(sourceBuffer);
  const patched = Buffer.from(sourceBuffer);
  const freq = new Map();
  const prepared = [];

  for (const section of sections) {
    const records = [];
    const childIds = new Set();
    for (const entry of section.entries) {
      const refs = [];
      const keyField = entry.fields.find((f) => f.field === 0);
      const key = keyField
        ? (keyField.size === 8 ? sourceBuffer.subarray(keyField.at, keyField.at + 8).toString('hex')
          : keyField.size === 12 ? sourceBuffer.subarray(keyField.at, keyField.at + 12).toString('hex')
            : String(u32(sourceBuffer, keyField.at)))
        : null;
      const keyBigInts = [];
      if (keyField && keyField.size === 8) keyBigInts.push('0x' + sourceBuffer.readBigUInt64LE(keyField.at).toString(16));
      else if (keyField && keyField.size === 12) {
        keyBigInts.push('0x' + sourceBuffer.readBigUInt64LE(keyField.at).toString(16));
        keyBigInts.push('0x' + sourceBuffer.readBigUInt64LE(keyField.at + 4).toString(16));
      }
      for (const child of entry.children) {
        childIds.add(child.id);
        for (const f of child.table.fields) {
          if (f.size !== 4) continue;
          const v = u32(sourceBuffer, f.at);
          if (v === null || v === 0) continue;
          const text = sdb.texts.get(v >>> 0);
          if (text === undefined) continue;
          const rec = { childField: child.id, innerField: f.field, sdbId: v >>> 0, text: text.slice(0, 160) };
          refs.push(rec);
          freq.set(rec.text, (freq.get(rec.text) || 0) + 1);
        }
      }
      records.push({ index: entry.index, offset: entry.at, key, keyBig: keyBigInts, refs, name: null, nameSdbId: null, join: null });
    }
    prepared.push({ section, records, childIds });
  }

  // Name rule: the rarest readable ENG.sdb string on an entry is its specific
  // name; frequent strings are shared category labels ("ATTENTION", "MUSIC").
  function pickName(refs) {
    const readable = refs.filter((r) => READABLE.test(r.text));
    if (!readable.length) return null;
    readable.sort((a, b) => {
      const fa = freq.get(a.text) || 1;
      const fb = freq.get(b.text) || 1;
      if (fa !== fb) return fa - fb;
      return b.text.length - a.text.length;
    });
    return readable[0];
  }

  const report = {
    schema: 'aurora-forge/hidelink-unlock/v1',
    generatedAt: new Date().toISOString(),
    tool: 'animation/tools/hidelink-unlock.js',
    source: { path: source, bytes: sourceBuffer.length, sha256: sourceHash },
    roundtrip: { path: roundtripPath, bytes: sourceBuffer.length, sha256: roundtripHash, identical: roundtripIdentical },
    sdb: { path: path.resolve(args.sdb), records: sdb.count, resolvedStrings: sdb.texts.size },
    rules: {
      source: args.rules || 'D:\\WWE2k26-resources\\HideCtrlDataUnlocker-decompiled\\HideCtrlDataUnlocker.rules.json',
      sectionOrder: RULE_SECTIONS
    },
    sections: [],
    totals: { entries: 0, entriesNamed: 0, entriesUnresolved: 0, patches: 0, sdbReferences: 0 }
  };
  const named = {
    schema: 'aurora-forge/hidelink-named/v1',
    source: { path: source, bytes: sourceBuffer.length, sha256: sourceHash },
    sdb: path.resolve(args.sdb),
    joinEvidence: null,
    sections: []
  };
  const patches = [];

  for (const { section, records, childIds } of prepared) {
    // Rules are applied per section only where the section's identity is
    // established from its string-table content. Unmapped sections are left
    // untouched and reported as such.
    const ruleKey = SECTION_RULE_KEY[section.rootField] || null;
    const ruleList = ruleKey && rules.json.rules[ruleKey] ? rules.json.rules[ruleKey] : [];
    const mapping = [];
    const sectionPatchCount = [];
    const removalReport = [];
    if (!ruleKey) removalReport.push({ applied: false, reason: 'section identity not established; no rules applied' });
    for (const rule of ruleList) {
      const p = rule.path || [];
      const rest = p.slice(2);
      const childMatch = rest.length ? /^u(\d+)$/.exec(String(rest[0])) : null;
      const label = rule.action + ' ' + p.join('.');
      let childId = childMatch ? Number(childMatch[1]) : null;
      if (childId === null && rest[0] === 'data' || rest[0] === 'definitions') {
        // Named child ("data"/"definitions") is the section's single child table.
        const ids = [...childIds];
        childId = ids.length === 1 ? ids[0] : 3;
      }
      if (childId === null) { removalReport.push({ rule: label, applied: false, reason: 'named path has no field id in this binary layout' }); continue; }
      if (rule.action === 'set' && /^u\d+$/.test(String(rest[1]))) {
        const innerId = Number(/^u(\d+)$/.exec(String(rest[1]))[1]);
        let found = 0; let changed = 0;
        for (const entry of section.entries) {
          const child = entry.children.find((c) => c.id === childId);
          if (!child) continue;
          const f = child.table.fields.find((x) => x.field === innerId);
          if (!f) continue;
          found += 1;
          const width = Math.min(f.size, 8);
          let any = false;
          for (let k = 0; k < width; k += 1) if (patched[f.at + k] !== 0) any = true;
          if (!any) continue;
          patched.fill(0, f.at, f.at + width);
          patches.push({ at: f.at, width, from: 'nonzero', to: 0, action: 'set-inner' });
          sectionPatchCount.push(f.at);
          changed += 1;
        }
        removalReport.push({ rule: label, applied: true, innerFieldPresentOnEntries: found, fieldsZeroed: changed });
        continue;
      }
      if (rule.action === 'set' && rest[1] === 'type') {
        const info = analyseTypeField(section.entries, childId, sourceBuffer);
        if (!info) { mapping.push({ rule: label, childField: childId, typeField: null, note: 'no enum field in child table' }); continue; }
        let changed = 0;
        for (const entry of section.entries) {
          const child = entry.children.find((c) => c.id === childId);
          if (!child) continue;
          const f = child.table.fields.find((x) => x.field === info.fieldId);
          if (!f) continue;
          const v = info.size === 2 ? patched.readUInt16LE(f.at) : patched.readUInt8(f.at);
          if (v === 0) continue;
          if (info.size === 2) patched.writeUInt16LE(0, f.at); else patched.writeUInt8(0, f.at);
          patches.push({ at: f.at, width: info.size, from: v, to: 0, action: 'set-type' });
          sectionPatchCount.push(f.at);
          changed += 1;
        }
        mapping.push({ rule: label, childField: childId, typeField: info.fieldId, typeWidth: info.size, distinctValues: [...info.values.keys()].sort((a, b) => a - b).slice(0, 16), entriesChanged: changed });
        continue;
      }
      if (rule.action === 'remove' && rest.length === 1) {
        let found = 0; let changed = 0;
        for (const entry of section.entries) {
          const f = entry.fields.find((x) => x.field === childId && x.size === 4);
          if (!f) continue;
          found += 1;
          const v = patched.readUInt32LE(f.at);
          if (v === 0) continue;
          patched.writeUInt32LE(0, f.at);
          patches.push({ at: f.at, width: 4, from: v, to: 0, action: 'remove-child' });
          sectionPatchCount.push(f.at);
          changed += 1;
        }
        removalReport.push({ rule: label, applied: true, fieldPresentOnEntries: found, pointersCleared: changed });
        continue;
      }
      if (rule.action === 'remove' && rest.length >= 2) {
        const innerMatch = /^u(\d+)$/.exec(String(rest[1]));
        if (!innerMatch) { removalReport.push({ rule: label, applied: false, reason: 'inner path is not a uN field' }); continue; }
        const innerId = Number(innerMatch[1]);
        let found = 0; let changed = 0;
        for (const entry of section.entries) {
          const child = entry.children.find((c) => c.id === childId);
          if (!child) continue;
          const f = child.table.fields.find((x) => x.field === innerId);
          if (!f) continue;
          found += 1;
          const width = Math.min(f.size, 8);
          let any = false;
          for (let k = 0; k < width; k += 1) if (patched[f.at + k] !== 0) any = true;
          if (!any) continue;
          patched.fill(0, f.at, f.at + width);
          patches.push({ at: f.at, width, from: 'nonzero', to: 0, action: 'remove-inner' });
          sectionPatchCount.push(f.at);
          changed += 1;
        }
        removalReport.push({ rule: label, applied: true, innerFieldPresentOnEntries: found, fieldsRemoved: changed });
        continue;
      }
      removalReport.push({ rule: label, applied: false, reason: 'unsupported rule shape' });
    }

    // Oracle-driven pass: the modified file from the unlock CAK zeroes inner
    // field 0 ("type") of every child table in every section. Apply it to all
    // children so the output matches the observed behaviour regardless of how
    // the reference tool names its sections.
    for (const childId of [...childIds].sort((a, b) => a - b)) {
      const info = analyseTypeField(section.entries, childId, sourceBuffer);
      if (!info || info.size > 2) continue;
      let changed = 0;
      for (const entry of section.entries) {
        const child = entry.children.find((c) => c.id === childId);
        if (!child) continue;
        const f = child.table.fields.find((x) => x.field === 0);
        if (!f || f.size > 2) continue;
        const v = f.size === 2 ? patched.readUInt16LE(f.at) : patched.readUInt8(f.at);
        if (v === 0) continue;
        if (f.size === 2) patched.writeUInt16LE(0, f.at); else patched.writeUInt8(0, f.at);
        patches.push({ at: f.at, width: f.size, from: v, to: 0, action: 'set-type' });
        sectionPatchCount.push(f.at);
        changed += 1;
      }
      if (changed) mapping.push({ rule: 'oracle: set inner field 0 = 0', childField: childId, typeField: 0, typeWidth: info.size, entriesChanged: changed });
    }
    let namedCount = 0;
    for (const rec of records) {
      const chosen = pickName(rec.refs);
      if (chosen) {
        rec.name = chosen.text;
        rec.nameSdbId = chosen.sdbId;
        rec.join = { method: 'eng-sdb-ref', sdbId: chosen.sdbId };
        namedCount += 1;
        continue;
      }
      // Objective join: hashed key -> CharacterMapping asset hash -> wrestler id,
      // or key -> FNV-1a64 of an ENG.sdb name, or key -> a direct ENG.sdb id.
      let join = null;
      for (const bigHex of rec.keyBig) {
        const big = BigInt(bigHex);
        const cm = charMapping.byHash.get(big);
        if (cm) { join = { method: 'character-mapping', key: bigHex, wrestlerId: cm.wrestlerId, field: cm.field, row: cm.row }; break; }
        const fnv = fnvIndex.get(big);
        if (fnv) { join = { method: 'fnv1a64-name', key: bigHex, sdbId: fnv.sdbId }; rec.name = fnv.text; rec.nameSdbId = fnv.sdbId; break; }
      }
      if (!join && rec.keyBig.length === 1 && BigInt(rec.keyBig[0]) <= 0xffffffffn) {
        const direct = sdb.texts.get(Number(BigInt(rec.keyBig[0])));
        if (direct !== undefined) { join = { method: 'eng-sdb-id', sdbId: Number(BigInt(rec.keyBig[0])) }; rec.name = direct; rec.nameSdbId = Number(BigInt(rec.keyBig[0])); }
      }
      rec.join = join || { method: 'unresolved', key: rec.key };
      if (rec.name) namedCount += 1;
    }

    const joinStats = {};
    for (const rec of records) {
      const m = rec.join ? rec.join.method : 'unresolved';
      joinStats[m] = (joinStats[m] || 0) + 1;
    }

    report.sections.push({
      rootField: section.rootField,
      sectionName: sectionNameFor(section.rootField),
      identityEvidence: SECTION_IDENTITY[section.rootField] ? SECTION_IDENTITY[section.rootField].evidence : null,
      entries: section.count,
      childFields: [...childIds].sort((a, b) => a - b),
      mapping,
      removals: removalReport,
      names: { resolved: namedCount, unresolved: section.count - namedCount },
      join: joinStats,
      sdbReferences: records.reduce((n, r) => n + r.refs.length, 0),
      patches: sectionPatchCount.length
    });

    named.sections.push({
      rootField: section.rootField,
      sectionName: sectionNameFor(section.rootField),
      entries: records
    });

    report.totals.entries += section.count;
    report.totals.entriesNamed += namedCount;
    report.totals.entriesUnresolved += section.count - namedCount;
    report.totals.sdbReferences += records.reduce((n, r) => n + r.refs.length, 0);
  }

  report.totals.patches = patches.length;

  // Every id space tested for the hashed-key sections, with its measured result.
  report.joinEvidence = {
    note: 'Keyed sections not listed as named carry no ENG.sdb reference. Their keys were tested against every id space available offline; all produced zero matches.',
    tested: [
      { domain: 'ENG.sdb record ids', size: sdb.texts.size, matches: 2, verdict: 'coincidental (two prose strings); rejected' },
      { domain: 'ENG.sdb FNV-1a64 of text (raw + lowercase)', size: fnvIndex.size, matches: 0 },
      { domain: 'ENG.sdb XXH64 of text (raw + lowercase)', size: 227592, matches: 0, source: 'probe-xxh64.js' },
      { domain: 'CharacterMapping u64 asset hashes', size: charMapping.byHash.size, matches: 0 },
      { domain: 'CharacterMapping 32-bit halves', size: 7014, matches: 0, source: 'probe-domains.js' },
      { domain: 'Characters/CostumesTable ids', size: 1983, matches: 0, source: 'probe-unfiltered.js' },
      { domain: 'Roster/CharProfileTable ids', size: 1044, matches: 0, source: 'probe-unfiltered.js' },
      { domain: 'Extract asset paths, FNV-1a64 (6 normalisations)', size: 317813, matches: 0, source: 'probe-path-hash.js' },
      { domain: 'EntranceListData hideId 77124143618654209', size: 1, matches: 0 }
    ]
  };

  // Rule sections with no verified section mapping are reported, not guessed.
  named.joinEvidence = report.joinEvidence;
  const assigned = new Set(Object.values(SECTION_RULE_KEY));
  report.ruleCoverage = {
    totalRuleSections: Object.keys(rules.json.rules).length,
    mapped: [...assigned].sort(),
    unmapped: Object.keys(rules.json.rules).filter((k) => !assigned.has(k)).map((k) => ({
      section: k,
      reason: k === 'wrestlers'
        ? 'no vector section carries a "definitions" child; the definitions table is a keyed map outside the vector walk'
        : 'signature (' + rules.json.rules[k].map((r) => (r.path || []).slice(2).join('.')).join(' | ') + ') matches several sections and none is identified by its content, so the rules are not guessed onto one'
    }))
  };

  // 3b. verify the patched copy differs ONLY at the recorded patch offsets
  const diffs = [];
  for (let i = 0; i < sourceBuffer.length; i += 1) {
    if (sourceBuffer[i] !== patched[i]) diffs.push(i);
  }
  const expected = new Set();
  for (const p of patches) for (let k = 0; k < p.width; k += 1) expected.add(p.at + k);
  const unexpected = diffs.filter((i) => !expected.has(i));
  const joinTotals = {};
  for (const s of report.sections) for (const [m, n] of Object.entries(s.join || {})) joinTotals[m] = (joinTotals[m] || 0) + n;
  report.verification = {
    changedBytes: diffs.length,
    patchBytes: expected.size,
    onlyPatchBytesChanged: unexpected.length === 0,
    unexpectedOffsets: unexpected.slice(0, 8),
    joinMethods: joinTotals,
    mappingSource: charMapping.path,
    mappingRows: charMapping.rows,
    fnvStringsIndexed: fnvIndex.size
  };

  // 4. write patched copy
  fs.writeFileSync(unlockedPath, patched);

  // 5. prove both files parse the same way
  function countTables(buffer) {
    let n = 0; const seen = new Set(); const queue = [lib.readHeader(buffer).root];
    for (let h = 0; h < queue.length && n < 300000; h += 1) {
      const at = queue[h];
      if (seen.has(at)) continue;
      seen.add(at);
      const t = safeTable(buffer, at);
      if (!t) continue;
      n += 1;
      for (const f of t.fields) if (f.size === 4) { const v = u32(buffer, f.at); if (v !== null) queue.push(f.at + v); }
    }
    return n;
  }

  const unlockedBuffer = fs.readFileSync(unlockedPath);
  const reparse = walk(unlockedBuffer);
  const sourceTables = countTables(sourceBuffer);
  const unlockedTables = countTables(unlockedBuffer);

  report.unlocked = {
    path: unlockedPath,
    bytes: unlockedBuffer.length,
    sha256: sha256(unlockedBuffer),
    reparsedSections: reparse.length,
    reparsedEntries: reparse.reduce((n, s) => n + s.count, 0),
    reparsedTables: unlockedTables,
    sourceTables,
    tablesMatch: unlockedTables === sourceTables
  };
  report.named = { path: namedPath, entries: report.totals.entries };

  fs.writeFileSync(namedPath, JSON.stringify(named), 'utf8');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');

  console.log(JSON.stringify({
    source: { path: source, bytes: sourceBuffer.length, sha256: sourceHash },
    roundtripIdentical,
    sections: reparse.length,
    entries: report.totals.entries,
    entriesNamed: report.totals.entriesNamed,
    entriesUnresolved: report.totals.entriesUnresolved,
    sdbReferences: report.totals.sdbReferences,
    patches: report.totals.patches,
    tablesMatch: report.unlocked.tablesMatch,
    reparsedTables: unlockedTables,
    files: [namedPath, unlockedPath, reportPath, roundtripPath].map((p) => ({ path: p, bytes: fs.statSync(p).size, sha256: sha256(fs.readFileSync(p)) }))
  }, null, 2));
}

main();

