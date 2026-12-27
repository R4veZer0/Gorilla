'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { digestPath, hashDirectory, sha256File } = require('./hash');
const { ensureDir, isInside, repoRelative, resolveRepoPath } = require('./paths');

class SnapshotStore {
  constructor({
    stateDir,
    evidence,
    maxFileBytes = 512 * 1024 * 1024,
    maxDirectoryBytes = 2 * 1024 * 1024 * 1024,
  } = {}) {
    if (!stateDir) throw new Error('SnapshotStore requires stateDir');
    this.stateDir = path.resolve(stateDir);
    this.objectsDir = path.join(this.stateDir, 'objects');
    this.indexFile = path.join(this.stateDir, 'snapshots.json');
    this.evidence = evidence || null;
    this.maxFileBytes = maxFileBytes;
    this.maxDirectoryBytes = maxDirectoryBytes;
  }

  ensure() {
    ensureDir(this.objectsDir);
    if (!fs.existsSync(this.indexFile)) {
      fs.writeFileSync(this.indexFile, JSON.stringify({ version: 1, entries: [] }, null, 2), 'utf8');
    }
  }

  readIndex() {
    this.ensure();
    const data = JSON.parse(fs.readFileSync(this.indexFile, 'utf8'));
    if (!data || !Array.isArray(data.entries)) {
      throw new Error(`invalid snapshot index: ${this.indexFile}`);
    }
    return data;
  }

  writeIndex(data) {
    const tmp = `${this.indexFile}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    fs.copyFileSync(tmp, this.indexFile);
    fs.rmSync(tmp, { force: true });
  }

  idFor(kind, sha256) {
    return `snap_${kind}_${Date.now().toString(36)}_${sha256.slice(0, 8)}`;
  }

  create(target, { note = '', task = '', allowLarge = false } = {}) {
    const abs = resolveRepoPath(target);
    if (isInside(abs, this.stateDir)) {
      throw new Error(`refusing to snapshot the harness state directory: ${abs}`);
    }
    const stat = fs.lstatSync(abs);
    if (stat.isSymbolicLink()) throw new Error(`symlinks are not supported: ${abs}`);

    this.ensure();
    let entry;
    if (stat.isFile()) {
      if (stat.size > this.maxFileBytes && !allowLarge) {
        throw new Error(
          `file is larger than the snapshot limit (${stat.size} > ${this.maxFileBytes}): ${abs}`,
        );
      }
      const sha256 = sha256File(abs);
      const objectPath = path.join(this.objectsDir, sha256);
      if (!fs.existsSync(objectPath)) fs.copyFileSync(abs, objectPath);
      entry = {
        id: this.idFor('file', sha256),
        kind: 'file',
        path: abs,
        repoPath: repoRelative(abs),
        sha256,
        bytes: stat.size,
        note,
        task,
        createdAt: new Date().toISOString(),
      };
    } else if (stat.isDirectory()) {
      if (isInside(this.stateDir, abs)) {
        throw new Error(
          `refusing to snapshot a directory that contains the harness state: ${abs}`,
        );
      }
      const directory = hashDirectory(abs);
      if (directory.totalBytes > this.maxDirectoryBytes && !allowLarge) {
        throw new Error(
          `directory is larger than the snapshot limit (${directory.totalBytes} > ${this.maxDirectoryBytes}): ${abs}`,
        );
      }
      for (const file of directory.files) {
        const objectPath = path.join(this.objectsDir, file.sha256);
        if (!fs.existsSync(objectPath)) fs.copyFileSync(file.abs, objectPath);
      }
      const manifest = {
        kind: 'dir',
        sha256: directory.sha256,
        files: directory.files.map((file) => ({
          rel: file.rel,
          sha256: file.sha256,
          bytes: file.bytes,
        })),
      };
      const manifestPath = path.join(this.objectsDir, `dir_${directory.sha256}.json`);
      if (!fs.existsSync(manifestPath)) {
        fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
      }
      entry = {
        id: this.idFor('dir', directory.sha256),
        kind: 'dir',
        path: abs,
        repoPath: repoRelative(abs),
        sha256: directory.sha256,
        files: directory.files.length,
        bytes: directory.totalBytes,
        note,
        task,
        createdAt: new Date().toISOString(),
      };
    } else {
      throw new Error(`unsupported path type: ${abs}`);
    }

    const index = this.readIndex();
    index.entries.push(entry);
    this.writeIndex(index);
    if (this.evidence) {
      this.evidence.append({
        op: 'snapshot',
        snapshot: entry.id,
        kind: entry.kind,
        path: entry.repoPath,
        sha256: entry.sha256,
        bytes: entry.bytes,
        note,
        task,
      });
    }
    return entry;
  }

  find(idOrPrefix) {
    if (!idOrPrefix) throw new Error('a snapshot id or path is required');
    const index = this.readIndex();
    const exact = index.entries.find((entry) => entry.id === idOrPrefix);
    if (exact) return exact;
    const prefixed = index.entries.filter((entry) => entry.id.startsWith(idOrPrefix));
    if (prefixed.length === 1) return prefixed[0];
    if (prefixed.length > 1) {
      throw new Error(
        `snapshot id is ambiguous: ${idOrPrefix} (${prefixed.map((entry) => entry.id).join(', ')})`,
      );
    }
    const byPath = index.entries
      .filter((entry) => entry.path === resolveRepoPath(idOrPrefix) || entry.repoPath === idOrPrefix)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (byPath.length) return byPath[0];
    throw new Error(`snapshot not found: ${idOrPrefix}`);
  }

  restore(idOrPrefix, { to = '', noBackup = false, note = '' } = {}) {
    const entry = this.find(idOrPrefix);
    const target = to ? resolveRepoPath(to) : entry.path;

    if (!noBackup && fs.existsSync(target)) {
      const current = digestPath(target);
      if (current.sha256.toLowerCase() === String(entry.sha256).toLowerCase()) {
        return { restored: false, reason: 'target already matches snapshot', entry, target };
      }
      this.create(target, { note: `pre-restore ${entry.id}`, task: entry.task });
    }

    if (entry.kind === 'file') {
      const objectPath = path.join(this.objectsDir, entry.sha256);
      if (!fs.existsSync(objectPath)) throw new Error(`snapshot object is missing: ${entry.sha256}`);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const tmp = `${target}.restore-tmp`;
      fs.copyFileSync(objectPath, tmp);
      fs.rmSync(target, { recursive: true, force: true });
      fs.renameSync(tmp, target);
    } else if (entry.kind === 'dir') {
      const manifestPath = path.join(this.objectsDir, `dir_${entry.sha256}.json`);
      if (!fs.existsSync(manifestPath)) {
        throw new Error(`snapshot directory manifest is missing: ${entry.sha256}`);
      }
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      fs.rmSync(target, { recursive: true, force: true });
      fs.mkdirSync(target, { recursive: true });
      for (const file of manifest.files) {
        const objectPath = path.join(this.objectsDir, file.sha256);
        if (!fs.existsSync(objectPath)) throw new Error(`snapshot object is missing: ${file.sha256}`);
        const destination = path.join(target, ...file.rel.split('/'));
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.copyFileSync(objectPath, destination);
      }
    } else {
      throw new Error(`unsupported snapshot kind: ${entry.kind}`);
    }

    if (this.evidence) {
      this.evidence.append({
        op: 'restore',
        snapshot: entry.id,
        kind: entry.kind,
        target: repoRelative(target),
        sha256: entry.sha256,
        note,
      });
    }
    return { restored: true, entry, target };
  }

  list() {
    return this.readIndex().entries;
  }
}

module.exports = { SnapshotStore };
