#!/usr/bin/env node
'use strict';

/*
 * Plain hexdump of a byte range of a file.
 *
 *   node animation/tools/hexdump-range.js <file> <start> <end>
 */

const fs = require('fs');

const path = process.argv[2];
const start = Number(process.argv[3]);
const end = Number(process.argv[4]);
const buf = fs.readFileSync(path);
const from = Math.max(0, start);
const to = Math.min(buf.length, end);
for (let at = from; at < to; at += 16) {
  const slice = buf.subarray(at, Math.min(at + 16, to));
  const hex = slice.toString('hex').replace(/(..)/g, '$1 ').trim().padEnd(48);
  const ascii = slice.toString('latin1').replace(/[^\x20-\x7e]/g, '.');
  console.log(String(at).padStart(9) + '  ' + hex + '  |' + ascii + '|');
}
