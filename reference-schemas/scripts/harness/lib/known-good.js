'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { digestPath } = require('./hash');
const { ensureDir, resolveRepoPath, repoRelative } = require('./paths');

function samePath(a, b) {
  const left = path.normalize(resolveRepoPath(a));
  const right = path.normalize(resolveRepoPath(b));
  if (process.platform === 'win32') return left.toLowerCase() === right.toLowerCase();
  return left === right;
}

class KnownGood {
  constructor({ manifestPath } = {}) {
    if (!manifestPath) throw new Error('KnownGood requires a manifestPath');
    this.manifestPath = path.resolve(manifestPath);
  }

  read() {
    if (!fs.existsSync(this.manifestPath)) {
      return { version: 1, entries: [] };
    }
    const data = JSON.parse(fs.readFileSync(this.manifestPath, 'utf8'));
    if (!data || !Array.isArray(data.entries)) {
      throw new Error(`invalid known-good manifest: ${this.manifestPath}`);
    }
    return data;
  }

  write(data) {
    ensureDir(path.dirname(this.manifestPath));
    const tmp = `${this.manifestPath}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    fs.copyFileSync(tmp, this.manifestPath);
    fs.rmSync(tmp, { force: true });
  }

  add({ id, target, note = '', replace = false }) {
    if (!id) throw new Error('known-good add requires --id');
    if (!target) throw new Error('known-good add requires a path');
    const data = this.read();
    const existing = data.entries.find((entry) => entry.id === id);
    if (existing && !replace) {
      throw new Error(`known-good entry already exists: ${id} (use --replace)`);
    }
    const abs = resolveRepoPath(target);
    const digest = digestPath(abs);
    const entry = {
      id,
      path: repoRelative(abs),
      kind: digest.kind,
      sha256: digest.sha256,
      bytes: digest.bytes,
      ...(digest.files !== undefined ? { files: digest.files } : {}),
      note,
      addedAt: new Date().toISOString(),
    };
    data.entries = data.entries.filter((item) => item.id !== id);
    data.entries.push(entry);
    data.entries.sort((a, b) => a.id.localeCompare(b.id));
    this.write(data);
    return entry;
  }

  remove(id) {
    if (!id) throw new Error('known-good remove requires --id');
    const data = this.read();
    const before = data.entries.length;
    data.entries = data.entries.filter((entry) => entry.id !== id);
    if (data.entries.length === before) {
      throw new Error(`known-good entry not found: ${id}`);
    }
    this.write(data);
    return { id, removed: true, remaining: data.entries.length };
  }

  check() {
    const data = this.read();
    return data.entries.map((entry) => {
      const abs = resolveRepoPath(entry.path);
      try {
        const digest = digestPath(abs);
        const status = digest.sha256.toLowerCase() === String(entry.sha256).toLowerCase()
          ? 'ok'
          : 'changed';
        return { ...entry, absolutePath: abs, status, actual: digest };
      } catch (error) {
        return { ...entry, absolutePath: abs, status: 'missing', error: error.message };
      }
    });
  }

  find(target) {
    const data = this.read();
    return data.entries.find((entry) => samePath(entry.path, target)) || null;
  }

  list() {
    return this.read().entries;
  }
}

function seedKnownGood(knownGood, { gameRoot, installer = '' } = {}) {
  if (!gameRoot) throw new Error('known-good seed requires --game-root');
  const root = resolveRepoPath(gameRoot);
  const candidates = [
    { id: 'loader', path: path.join(root, 'dinput8.dll'), note: 'game loader' },
    {
      id: 'cak-mod-loader',
      path: path.join(root, 'Plugins', 'AuroraForge.CAKModLoader.ftrib'),
      note: 'CAK mod loader plugin',
    },
    {
      id: 'custom-music-loader',
      path: path.join(root, 'Plugins', 'AuroraForge.CustomMusicLoader.ftrib'),
      note: 'custom music loader plugin',
    },
    {
      id: 'custom-music-cak',
      path: path.join(root, 'mods', 'CustomMusic.cak'),
      note: 'custom music CAK',
    },
  ];
  if (installer) {
    candidates.push({
      id: 'app-installer',
      path: resolveRepoPath(installer),
      note: 'app installer',
    });
  }
  const added = [];
  const missing = [];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate.path)) {
      added.push(
        knownGood.add({
          id: candidate.id,
          target: candidate.path,
          note: candidate.note,
          replace: true,
        }),
      );
    } else {
      missing.push(candidate.path);
    }
  }
  return { added, missing };
}

module.exports = { KnownGood, samePath, seedKnownGood };
