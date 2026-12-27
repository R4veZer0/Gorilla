#!/usr/bin/env node
'use strict';

/*
 * Installs the versioned git guard into .git/hooks/pre-commit.
 * The guard runs scripts/verify-hidelink-artifacts.js whenever a commit stages
 * hide/unlock work, and blocks the commit when the artifacts do not verify.
 */

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const source = path.join(root, 'scripts', 'git-hooks', 'pre-commit');
const target = path.join(root, '.git', 'hooks', 'pre-commit');

if (!fs.existsSync(source)) {
  console.error('missing ' + source);
  process.exit(1);
}
if (!fs.existsSync(path.join(root, '.git'))) {
  console.error('not a git checkout: ' + path.join(root, '.git'));
  process.exit(1);
}

fs.mkdirSync(path.dirname(target), { recursive: true });
if (fs.existsSync(target)) {
  const backup = target + '.bak-' + Date.now();
  fs.copyFileSync(target, backup);
  console.log('existing hook backed up to ' + path.basename(backup));
}
fs.copyFileSync(source, target);
console.log('installed ' + target);
console.log('guard: any staged hide/unlock change must pass node scripts/verify-hidelink-artifacts.js');
