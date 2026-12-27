'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createSharedSdbService } = require('./shared-sdb-service');

test('shared SDB setting resolves one project ModsGoHere/ENG.sdb path', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-shared-sdb-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, 'project');
  const mods = path.join(project, 'ModsGoHere');
  const eng = path.join(mods, 'Sdb', 'ENG.sdb');
  fs.mkdirSync(path.dirname(eng), { recursive: true });
  fs.writeFileSync(eng, 'sdb fixture');
  const service = createSharedSdbService({ userDataDir: path.join(root, 'user-data') });

  assert.deepEqual(service.setModsGoHere(project), {
    configured: true,
    modsGoHere: mods,
    engSdb: eng,
    exists: true
  });
  assert.equal(service.getEngSdbPath(), eng);
  assert.equal(service.getEngSdbPath(), path.join(service.resolveModsGoHere(mods), 'Sdb', 'ENG.sdb'));
});

test('shared SDB setting refuses unrelated folders, missing SDB, and linked SDB files', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-shared-sdb-reject-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const unrelated = path.join(root, 'BakeMe');
  const mods = path.join(root, 'ModsGoHere');
  fs.mkdirSync(unrelated);
  fs.mkdirSync(mods);
  const service = createSharedSdbService({ userDataDir: path.join(root, 'user-data') });

  assert.throws(() => service.setModsGoHere(unrelated), /Select the ModsGoHere folder itself/);
  service.setModsGoHere(mods);
  assert.throws(() => service.getEngSdbPath(), /shared English SDB is missing/);
  const eng = path.join(mods, 'Sdb', 'ENG.sdb');
  const target = path.join(root, 'source.sdb');
  fs.mkdirSync(path.dirname(eng), { recursive: true });
  fs.writeFileSync(target, 'target');
  try {
    fs.symlinkSync(target, eng, 'file');
    assert.throws(() => service.getEngSdbPath(), /must be a regular file, not a link/);
  } catch (error) {
    if (error.code !== 'EPERM' && error.code !== 'ENOTSUP') throw error;
  }
});
