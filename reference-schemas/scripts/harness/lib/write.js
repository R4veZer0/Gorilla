'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { digestPath, sha256File } = require('./hash');
const { resolveRepoPath, repoRelative } = require('./paths');

function writeTarget({
  target,
  source = '',
  content,
  store,
  knownGood,
  policy,
  evidence,
  allowProtected = false,
  ownerToken = '',
  task = '',
  note = '',
}) {
  const abs = resolveRepoPath(target);

  if (policy && policy.requiresOwnerToken(abs) && !policy.tokenOk(ownerToken)) {
    throw new Error(
      `owner token required to write ${abs}; set HARNESS_OWNER_TOKEN and pass --owner-token`,
    );
  }

  if (knownGood && !allowProtected) {
    const entry = knownGood.find(abs);
    if (entry && fs.existsSync(abs)) {
      const current = digestPath(abs);
      if (current.sha256.toLowerCase() === String(entry.sha256).toLowerCase()) {
        throw new Error(
          `refusing to overwrite known-good "${entry.id}" (${abs}); pass --allow-protected to override`,
        );
      }
    }
  }

  if (source && content !== undefined) {
    throw new Error('write accepts --from or --content, not both');
  }
  if (!source && content === undefined) {
    throw new Error('write requires --from <source> or --content <text>');
  }

  const existed = fs.existsSync(abs);
  const before = existed
    ? store.create(abs, { note: note || `pre-write ${abs}`, task })
    : null;

  fs.mkdirSync(path.dirname(abs), { recursive: true });
  if (source) {
    fs.copyFileSync(resolveRepoPath(source), abs);
  } else {
    fs.writeFileSync(abs, String(content), 'utf8');
  }

  const stat = fs.statSync(abs);
  const after = {
    path: repoRelative(abs),
    bytes: stat.size,
    sha256: sha256File(abs),
  };

  if (evidence) {
    evidence.append({
      op: 'write',
      path: repoRelative(abs),
      source: source ? repoRelative(resolveRepoPath(source)) : null,
      before: before ? before.id : null,
      after,
      task,
      note,
      allowProtected,
    });
  }

  return { path: abs, before, after };
}

module.exports = { writeTarget };
