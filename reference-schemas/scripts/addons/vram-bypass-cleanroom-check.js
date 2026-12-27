#!/usr/bin/env node
'use strict';

// Re-runs the offline verification for the cleanroom VRAM bypass addon:
//   1. the compiled core test binary must report 52 checks and 0 failures
//   2. src/ and tests/ must contain no reference-only literals
// Exits 0 only when both hold.

const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');

const repo = path.resolve(__dirname, '..', '..');
const addon = path.join(repo, 'addons', 'wwe-2k26-vram-bypass-1-08-by-banshee');
const testExe = path.join(addon, 'build', 'test_core.exe');

if (!fs.existsSync(testExe)) {
  console.error(`missing test binary: ${testExe} (build it with clang++ -std=c++20 -I src src/vram_engine.cpp tests/test_core.cpp)`);
  process.exit(1);
}

const run = cp.spawnSync(testExe, [], { encoding: 'utf8' });
const output = `${run.stdout || ''}${run.stderr || ''}`.trim();
console.log(output);
if (run.status !== 0) {
  console.error(`test binary exited ${run.status}`);
  process.exit(1);
}
if (!/52 checks, 0 failures/.test(output)) {
  console.error('unexpected test output');
  process.exit(1);
}

const literals = ['VRAMBypass', 'alexm', 'MinHook.x64.dll', 'SteamAPI_', 'steam_api64', 'Banshee'];
const offenders = [];
for (const dir of ['src', 'tests']) {
  for (const name of fs.readdirSync(path.join(addon, dir), { recursive: true })) {
    const file = path.join(addon, dir, String(name));
    if (!fs.statSync(file).isFile()) continue;
    const text = fs.readFileSync(file, 'utf8');
    for (const literal of literals) {
      if (text.includes(literal)) offenders.push(`${dir}/${name}: ${literal}`);
    }
  }
}
if (offenders.length) {
  console.error('reference literals found:\n' + offenders.join('\n'));
  process.exit(1);
}

console.log(`cleanroom check: ${path.basename(addon)} - tests pass, no reference literals`);
