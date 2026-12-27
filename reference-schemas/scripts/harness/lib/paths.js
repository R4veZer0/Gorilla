'use strict';

// Canonical paths for the Phase 0 harness. State lives under .local/harness so
// snapshots, task records and evidence never enter git. The known-good manifest
// and the write policy are tracked source.

const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const DEFAULT_STATE_DIR = path.join(REPO_ROOT, '.local', 'harness');
const DEFAULT_MANIFEST = path.join(__dirname, '..', 'known-good.json');
const DEFAULT_POLICY = path.join(__dirname, '..', 'policy.json');

function stateDir() {
  return path.resolve(process.env.HARNESS_STATE_DIR || DEFAULT_STATE_DIR);
}

function manifestPath() {
  return path.resolve(process.env.HARNESS_MANIFEST_PATH || DEFAULT_MANIFEST);
}

function policyPath() {
  return path.resolve(process.env.HARNESS_POLICY_PATH || DEFAULT_POLICY);
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function resolveRepoPath(target) {
  if (!target) throw new Error('a path is required');
  return path.isAbsolute(target) ? path.normalize(target) : path.resolve(REPO_ROOT, target);
}

function repoRelative(target) {
  const abs = path.resolve(target);
  const rel = path.relative(REPO_ROOT, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return abs.split(path.sep).join('/');
  }
  return rel.split(path.sep).join('/');
}

function isInside(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

module.exports = {
  REPO_ROOT,
  DEFAULT_STATE_DIR,
  DEFAULT_MANIFEST,
  DEFAULT_POLICY,
  stateDir,
  manifestPath,
  policyPath,
  ensureDir,
  resolveRepoPath,
  repoRelative,
  isInside,
};
