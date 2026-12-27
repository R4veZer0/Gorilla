'use strict';

const { spawnSync } = require('node:child_process');
const { REPO_ROOT } = require('./paths');

function shellCommand(command, { cwd = REPO_ROOT, timeoutMs = 600000, env = process.env } = {}) {
  if (!command || !String(command).trim()) {
    throw new Error('a command is required');
  }
  const isWindows = process.platform === 'win32';
  const executable = isWindows ? 'powershell.exe' : '/bin/sh';
  const args = isWindows
    ? ['-NoProfile', '-NonInteractive', '-Command', String(command)]
    : ['-c', String(command)];
  const started = Date.now();
  const result = spawnSync(executable, args, {
    cwd,
    env,
    timeout: timeoutMs > 0 ? timeoutMs : undefined,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  let exit = result.status;
  if (exit === null) {
    exit = result.error && result.error.code === 'ETIMEDOUT' ? 124 : 127;
  }
  return {
    command: String(command),
    cwd,
    exit,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    error: result.error ? String(result.error.message || result.error) : '',
    durationMs: Date.now() - started,
    timedOut: Boolean(result.error && result.error.code === 'ETIMEDOUT'),
  };
}

function gitStatus(cwd = REPO_ROOT) {
  const result = spawnSync('git', ['status', '--porcelain=v1'], {
    cwd,
    encoding: 'utf8',
    timeout: 15000,
    windowsHide: true,
  });
  if (result.status !== 0) return null;
  return result.stdout || '';
}

function statusDelta(before, after) {
  if (before === null || after === null) return [];
  const beforeLines = new Set(before.split(/\r?\n/).filter(Boolean));
  const afterLines = new Set(after.split(/\r?\n/).filter(Boolean));
  const added = [...afterLines].filter((line) => !beforeLines.has(line));
  const removed = [...beforeLines].filter((line) => !afterLines.has(line));
  return [...removed.map((line) => `- ${line}`), ...added.map((line) => `+ ${line}`)];
}

module.exports = { shellCommand, gitStatus, statusDelta };
