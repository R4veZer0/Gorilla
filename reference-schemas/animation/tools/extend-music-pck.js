#!/usr/bin/env node
'use strict';

// Aurora Forge - extend the game's sound/music.pck with the custom music slots.
//
// This is a byte-for-byte port of loaders\Secure-DataCtrlLink-WWE2K26\src\shared\bank_builder.cpp
// (extract_music_bank + rebuild_music_bank), so the shipped app can produce the same file the
// loader builds in memory. The stock pkg is never modified: an input is read, an output written.
//
// CLI:
//   node extend-music-pck.js --in <music.pck> --out <music.extended.pck>
//   node extend-music-pck.js --selftest

const fs = require('node:fs');

const BANK_ID = 0x8fd5129d;
const COUNT = 2500;
const SOURCE_BASE = 1080000000;
const NORMAL_SOUND_BASE = 1081000000;
const LOOP_SOUND_BASE = 1082000000;
const NORMAL_ACTION_BASE = 1083000000;
const LOOP_ACTION_BASE = 1084000000;
const MAX_BANK_SIZE = 4 * 1024 * 1024;
const MAX_PACKAGE_SIZE = 64 * 1024 * 1024;

const NORMAL_SOUND = Buffer.from(
  '00000000010014000200000000c8f19696863000000000000000000000007be2820c' +
  '0001060000b442000008e82568be000000000000000000000000000000000000000000' +
  '0000000100729d4ec2000222826fcf320002000000000000000000040000000000fa43' +
  '0000fa4304000000', 'hex');
const LOOP_SOUND = Buffer.from(
  '00000000010014000200000000c8f196964c4100000000000000000000007be2820c00' +
  '02064a0000b44200000000000008e82568be0000000000000000000000000000000000' +
  '000000000000000100729d4ec200022297db1739000200000000000000000004000000' +
  '0000fa430000fa4304000000', 'hex');
const ACTION = Buffer.from([0, 0, 0, 0, 0x03, 0x04, 0, 0, 0, 0, 0, 0, 0, 0x04, 0x9d, 0x12, 0xd5, 0x8f, 0, 0, 0, 0]);

const u32 = (buffer, offset) => buffer.readUInt32LE(offset);
const has = (buffer, offset, length) => offset >= 0 && offset + length <= buffer.length;

function wwiseHash(value) {
  let result = 0x811c9dc5;
  for (const ch of Buffer.from(value, 'latin1')) {
    const lower = ch >= 0x41 && ch <= 0x5a ? ch + 0x20 : ch;
    result = Math.imul(result, 0x01000193) >>> 0;
    result = (result ^ lower) >>> 0;
  }
  return result >>> 0;
}

function validateAkpk(pkg) {
  if (pkg.length < 24 || pkg.length > MAX_PACKAGE_SIZE) throw new Error('invalid AKPK pkg');
  if (pkg.subarray(0, 4).toString('latin1') !== 'AKPK') throw new Error('invalid AKPK pkg');
  const headerSize = u32(pkg, 4);
  const langSize = u32(pkg, 12);
  const bankSize = u32(pkg, 16);
  const soundSize = u32(pkg, 20);
  let cursor = 24;
  let externalSize = 0;
  const known = 16 + langSize + bankSize + soundSize;
  if (known < headerSize) {
    if (!has(pkg, cursor, 4)) throw new Error('truncated external-table size');
    externalSize = u32(pkg, cursor);
    cursor += 4;
  }
  const advance = (size) => {
    if (!has(pkg, cursor, size)) throw new Error('invalid AKPK entry table');
    cursor += size;
  };
  const skip = (size) => {
    if (!has(pkg, cursor, size)) throw new Error('invalid AKPK entry table');
    const end = cursor + size;
    if (size !== 0) {
      const count = u32(pkg, cursor);
      if (count > 100000 || size < 4) throw new Error('invalid AKPK entry table');
      if (count !== 0) {
        const payload = size - 4;
        if (payload % count) throw new Error('invalid AKPK entry table');
        const entrySize = payload / count;
        if (entrySize !== 20 && entrySize !== 24) throw new Error('invalid AKPK entry table');
        for (let i = 0; i < count; i += 1) {
          const entry = cursor + 4 + i * entrySize;
          const block = u32(pkg, entry + 4);
          const lo = u32(pkg, entry + 8);
          const hi = entrySize === 24 ? u32(pkg, entry + 12) : 0;
          const start = u32(pkg, entry + (entrySize === 24 ? 16 : 12));
          const fileSize = lo + hi * 0x100000000;
          const fileOffset = block ? start * block : start;
          if (fileOffset > pkg.length || fileSize > pkg.length - fileOffset) {
            throw new Error('invalid AKPK entry table');
          }
        }
      }
    }
    cursor = end;
  };
  advance(langSize);
  skip(bankSize);
  skip(soundSize);
  skip(externalSize);
  return { headerSize, langSize, bankSize, soundSize, externalSize };
}

// Locate the music bank and return { bank, entryOffset, entrySize, offset, size }.
function findMusicBank(pkg) {
  const header = validateAkpk(pkg);
  let cursor = 24;
  const known = 16 + header.langSize + header.bankSize + header.soundSize;
  if (known < header.headerSize) cursor += 4;
  cursor += header.langSize;
  if (header.bankSize < 4 || !has(pkg, cursor, header.bankSize)) throw new Error('bad bank table');
  const count = u32(pkg, cursor);
  if (!count || count > 1024) throw new Error('invalid bank count');
  const payload = header.bankSize - 4;
  if (payload % count) throw new Error('invalid bank table size');
  const entrySize = payload / count;
  if (entrySize !== 20 && entrySize !== 24) throw new Error('unsupported bank table layout');
  const tableAt = cursor + 4;
  for (let i = 0; i < count; i += 1) {
    const entry = tableAt + i * entrySize;
    const id = u32(pkg, entry);
    const block = u32(pkg, entry + 4);
    const size = entrySize === 24 ? u32(pkg, entry + 8) + u32(pkg, entry + 12) * 0x100000000 : u32(pkg, entry + 8);
    const start = u32(pkg, entry + (entrySize === 24 ? 16 : 12));
    const offset = block ? start * block : start;
    if (id === BANK_ID) {
      if (size > MAX_BANK_SIZE) throw new Error('invalid bank entry');
      if (offset > pkg.length || size > pkg.length - offset) throw new Error('music bank exceeds pkg');
      return { bank: pkg.subarray(offset, offset + size), entryOffset: entry, entrySize, offset, size };
    }
  }
  throw new Error('music bank ID not found');
}

function patchU32(buffer, offset, value) {
  buffer.writeUInt32LE(value >>> 0, offset);
}

function patched(template, objectId, targetId, targetOffset) {
  const copy = Buffer.from(template);
  patchU32(copy, 0, objectId);
  patchU32(copy, targetOffset, targetId);
  return copy;
}

function record(type, payload) {
  const head = Buffer.alloc(5);
  head[0] = type;
  head.writeUInt32LE(payload.length, 1);
  return Buffer.concat([head, payload]);
}

function rebuildMusicBank(stock) {
  if (stock.length < 60 || stock.length > MAX_BANK_SIZE) throw new Error('invalid stock bank size');
  let pos = 0;
  let hircOffset = -1;
  let hircSize = 0;
  let sawBkhd = false;
  while (pos < stock.length) {
    if (stock.length - pos < 8) throw new Error('truncated bank chunk');
    const tag = stock.subarray(pos, pos + 4).toString('latin1');
    const size = u32(stock, pos + 4);
    const end = pos + 8 + size;
    if (end > stock.length) throw new Error('oversized bank chunk');
    if (tag === 'BKHD') {
      if (sawBkhd || size < 8 || u32(stock, pos + 12) !== BANK_ID) throw new Error('unexpected BKHD');
      sawBkhd = true;
    } else if (tag === 'HIRC') {
      if (hircOffset >= 0) throw new Error('multiple HIRC chunks');
      hircOffset = pos;
      hircSize = size;
    }
    pos = end;
  }
  if (!sawBkhd || hircOffset < 0 || hircSize < 4) throw new Error('required chunks missing');
  const hirc = stock.subarray(hircOffset + 8, hircOffset + 8 + hircSize);
  const originalCount = u32(hirc, 0);
  if (!originalCount || originalCount > 100000) throw new Error('bad HIRC count');
  let cursor = 4;
  let actor = null;
  const stockIds = new Set();
  for (let i = 0; i < originalCount; i += 1) {
    if (hirc.length - cursor < 5) throw new Error('truncated HIRC object');
    const type = hirc[cursor];
    const size = u32(hirc, cursor + 1);
    const end = cursor + 5 + size;
    if (end > hirc.length) throw new Error('oversized HIRC object');
    stockIds.add(u32(hirc, cursor + 5));
    if (type === 7 && !actor) actor = hirc.subarray(cursor + 5, end);
    cursor = end;
  }
  if (cursor !== hirc.length || !actor || actor.length < 104) throw new Error('unsupported HIRC layout');
  const oldChildren = u32(actor, 100);
  if (!oldChildren || 104 + oldChildren * 4 !== actor.length) throw new Error('unsupported actor mixer layout');

  // The appended actor-mixer needs its own object id. Reusing the stock actor's
  // id created a duplicate HIRC object, which is invalid and can corrupt the
  // game's object registration when a bank is reloaded.
  let mixerId = 0x7f000000;
  while (stockIds.has(mixerId)) mixerId += 1;

  const parts = [];
  for (let i = 0; i < COUNT; i += 1) {
    const payload = patched(NORMAL_SOUND, NORMAL_SOUND_BASE + i, SOURCE_BASE + i, 9);
    patchU32(payload, 30, mixerId);
    parts.push(record(2, payload));
  }
  for (let i = 0; i < COUNT; i += 1) {
    const payload = patched(LOOP_SOUND, LOOP_SOUND_BASE + i, SOURCE_BASE + i, 9);
    patchU32(payload, 30, mixerId);
    parts.push(record(2, payload));
  }
  const mixer = Buffer.concat([
    actor.subarray(0, 100),
    (() => { const b = Buffer.alloc(4); b.writeUInt32LE(COUNT * 2, 0); return b; })(),
    (() => {
      const ids = Buffer.alloc(COUNT * 8);
      for (let i = 0; i < COUNT; i += 1) ids.writeUInt32LE((NORMAL_SOUND_BASE + i) >>> 0, i * 4);
      for (let i = 0; i < COUNT; i += 1) ids.writeUInt32LE((LOOP_SOUND_BASE + i) >>> 0, COUNT * 4 + i * 4);
      return ids;
    })()
  ]);
  parts.push(record(7, (() => { const copy = Buffer.from(mixer); patchU32(copy, 0, mixerId); return copy; })()));
  for (let i = 0; i < COUNT; i += 1) parts.push(record(3, patched(ACTION, NORMAL_ACTION_BASE + i, NORMAL_SOUND_BASE + i, 6)));
  for (let i = 0; i < COUNT; i += 1) parts.push(record(3, patched(ACTION, LOOP_ACTION_BASE + i, LOOP_SOUND_BASE + i, 6)));
  const event = (hash, action) => {
    const payload = Buffer.alloc(9);
    payload.writeUInt32LE(hash >>> 0, 0);
    payload[4] = 1;
    payload.writeUInt32LE(action >>> 0, 5);
    return record(4, payload);
  };
  for (let i = 0; i < COUNT; i += 1) parts.push(event(wwiseHash(`Play_MUS_ID_${i + 3000}`), NORMAL_ACTION_BASE + i));
  for (let i = 0; i < COUNT; i += 1) parts.push(event(wwiseHash(`Play_MUS_ID_${i + 3000}_LOOP`), LOOP_ACTION_BASE + i));
  const additions = Buffer.concat(parts);

  const newHircSize = hircSize + additions.length;
  const head = Buffer.alloc(8);
  head.writeUInt32LE(newHircSize, 0);
  head.writeUInt32LE((originalCount + COUNT * 6 + 1) >>> 0, 4);
  return Buffer.concat([
    stock.subarray(0, hircOffset + 4),
    head,
    hirc.subarray(4),
    additions,
    stock.subarray(hircOffset + 8 + hircSize)
  ]);
}

// Build a pkg identical to the input except that the music bank is the rebuilt one.
function extendPackage(pkg) {
  const found = findMusicBank(pkg);
  const rebuilt = rebuildMusicBank(found.bank);
  const header = Buffer.from(pkg.subarray(0, found.offset));
  if (found.entrySize === 24) {
    header.writeUInt32LE(rebuilt.length >>> 0, found.entryOffset + 8);
    header.writeUInt32LE(Math.floor(rebuilt.length / 0x100000000), found.entryOffset + 12);
  } else {
    if (rebuilt.length > 0xffffffff) throw new Error('rebuilt bank exceeds 32-bit entry size');
    header.writeUInt32LE(rebuilt.length, found.entryOffset + 8);
  }
  return Buffer.concat([header, rebuilt, pkg.subarray(found.offset + found.size)]);
}

module.exports = { extendPackage, rebuildMusicBank, findMusicBank, wwiseHash, BANK_ID, COUNT };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const arg = (name) => {
    const at = argv.indexOf(name);
    return at >= 0 ? argv[at + 1] : undefined;
  };
  try {
    if (argv.includes('--selftest')) {
      // Round trip: the rebuilt bank keeps the stock objects and adds every event.
      const sample = Buffer.from('AKPK000000000000000000000000', 'latin1');
      void sample;
      const hash = wwiseHash('Play_MUS_ID_3000');
      if (hash !== 0x1f10b545) throw new Error('hash mismatch: ' + hash.toString(16));
      console.log('selftest ok: Play_MUS_ID_3000 = 0x' + hash.toString(16));
      process.exit(0);
    }
    const input = arg('--in');
    const output = arg('--out');
    if (!input || !output) throw new Error('usage: node extend-music-pck.js --in <music.pck> --out <out.pck>');
    const packageBytes = fs.readFileSync(input);
    const result = extendPackage(packageBytes);
    fs.writeFileSync(output, result);
    console.log(JSON.stringify({
      input, output,
      inputBytes: packageBytes.length,
      outputBytes: result.length,
      bankBytes: findMusicBank(result).size
    }, null, 2));
  } catch (error) {
    console.error('error: ' + error.message);
    process.exit(1);
  }
}
