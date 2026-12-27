#!/usr/bin/env node
'use strict';

/*
 * Ledger runner — the mechanical form of the 2026-11-15 rule
 * "every command and result is logged as it runs".
 *
 *   node scripts/ledger.js run --purpose "why" -- <command...>
 *   node scripts/ledger.js note --purpose "why" --text "what happened"
 *
 * `run` executes the command, streams its output back, and appends the
 * command, exit code and output to docs/private/aug26/CURRENT-STATE.md
 * before exiting with the command's own exit code.
 * A full, untruncated copy is written under .local/ledger-output/.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const LEDGER = path.join(__dirname, '..', 'docs', 'private', 'aug26', 'CURRENT-STATE.md');
const OUTPUT_DIR = path.join(__dirname, '..', '.local', 'ledger-output');

function arg(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function stamp() {
  return new Date().toLocaleString('en-US', { timeZone: 'America/New_York', hour12: false }).replace(',', '');
}

function append(text) {
  fs.appendFileSync(LEDGER, text, { encoding: 'utf8' });
}

function truncate(text, max) {
  if (!text) return '';
  return text.length <= max ? text : text.slice(0, max) + '\n… [' + (text.length - max) + ' more chars, full copy in .local/ledger-output]';
}

const mode = process.argv[2];
const purpose = arg('--purpose', '(no purpose given)');

if (mode === 'note') {
  const text = arg('--text', '');
  append('\n### ' + stamp() + ' — NOTE — ' + purpose + '\n\n' + text + '\n');
  console.log('ledger note appended');
  process.exit(0);
}

if (mode !== 'run') {
  console.error('usage: node scripts/ledger.js run --purpose "why" -- <command...>');
  console.error('       node scripts/ledger.js note --purpose "why" --text "what happened"');
  process.exit(2);
}

const sep = process.argv.indexOf('--');
if (sep < 0 || sep === process.argv.length - 1) {
  console.error('missing -- before the command');
  process.exit(2);
}
const parts = process.argv.slice(sep + 1);
const command = parts.join(' ');

// The wrapper is the only shell entry point, so it applies the same allowlist
// to the command it is asked to run. Not a security boundary on its own — the
// deny rules and the OS are — but it stops a denylisted command being smuggled
// through the one allowed entry point.
const INNER_ALLOW = [
  /^node\s+(?!-e\b)(?:"[^"]*"|'[^']*'|\S+)/i,
  /^rg\b/i,
  /^git\s+(status|diff|log)\b/i,
  /^(get-content|get-childitem|get-filehash|test-path|select-string)\b/i
];
function innerAllowed(inner) {
  return inner.split(/&&|\|\||;/).map((s) => s.trim()).filter(Boolean).every((part) => INNER_ALLOW.some((re) => re.test(part)));
}
if (!innerAllowed(command)) {
  console.error('ledger: refused command not on the allowlist: ' + command);
  append('\n### ' + stamp() + ' — REFUSED — ' + purpose + '\n\n```\n$ ' + command + '\nrefused by ledger wrapper (not on allowlist)\n```\n');
  process.exit(3);
}

const started = Date.now();
const result = spawnSync(parts[0], parts.slice(1), {
  shell: true,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
  stdio: ['ignore', 'pipe', 'pipe']
});
const ms = Date.now() - started;
const out = result.stdout || '';
const err = result.stderr || '';
const code = result.status === null ? -1 : result.status;

process.stdout.write(out);
if (err) process.stderr.write(err);

fs.mkdirSync(OUTPUT_DIR, { recursive: true });
const logFile = path.join(OUTPUT_DIR, Date.now() + '.log');
fs.writeFileSync(logFile, '$ ' + command + '\nexit ' + code + '\n\n' + out + (err ? '\n[stderr]\n' + err : ''), 'utf8');

append(
  '\n### ' + stamp() + ' — ' + purpose + '\n\n' +
  '```\n$ ' + command + '\nexit ' + code + '  (' + ms + ' ms)\n' +
  truncate(out || '', 4000) +
  (err ? '\n[stderr]\n' + truncate(err, 2000) : '') +
  '\n```\n'
);

process.exit(code);
