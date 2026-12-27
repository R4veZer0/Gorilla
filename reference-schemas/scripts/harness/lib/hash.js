'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function sha256Text(text) {
  return sha256Buffer(Buffer.from(text || '', 'utf8'));
}

function sha256File(file) {
  const stat = fs.statSync(file);
  if (!stat.isFile()) throw new Error(`not a file: ${file}`);
  return sha256Buffer(fs.readFileSync(file));
}

function walkFiles(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const rel = path.relative(base, abs).split(path.sep).join('/');
    if (entry.isSymbolicLink()) {
      throw new Error(`symlinks are not supported in snapshots: ${abs}`);
    }
    if (entry.isDirectory()) {
      walkFiles(abs, base, out);
    } else if (entry.isFile()) {
      out.push({ abs, rel, bytes: fs.statSync(abs).size });
    }
  }
  return out;
}

function hashDirectory(dir) {
  const stat = fs.statSync(dir);
  if (!stat.isDirectory()) throw new Error(`not a directory: ${dir}`);
  const files = walkFiles(dir)
    .map((file) => ({ ...file, sha256: sha256File(file.abs) }))
    .sort((a, b) => a.rel.localeCompare(b.rel));
  const manifest = files
    .map((file) => `${file.rel}\0${file.bytes}\0${file.sha256}`)
    .join('\n');
  return {
    sha256: sha256Text(manifest ? `${manifest}\n` : ''),
    files,
    totalBytes: files.reduce((sum, file) => sum + file.bytes, 0),
  };
}

function digestPath(target) {
  const stat = fs.statSync(target);
  if (stat.isFile()) {
    return { kind: 'file', sha256: sha256File(target), bytes: stat.size };
  }
  if (stat.isDirectory()) {
    const directory = hashDirectory(target);
    return {
      kind: 'dir',
      sha256: directory.sha256,
      bytes: directory.totalBytes,
      files: directory.files.length,
    };
  }
  throw new Error(`unsupported path type: ${target}`);
}

module.exports = {
  sha256Buffer,
  sha256Text,
  sha256File,
  walkFiles,
  hashDirectory,
  digestPath,
};
