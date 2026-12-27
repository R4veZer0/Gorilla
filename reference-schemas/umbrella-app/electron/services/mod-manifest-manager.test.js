'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createGameInstallRegistry } = require('./game-install-registry');
const { createOperationJournal } = require('./operation-journal');
const { createModManifestManager } = require('./mod-manifest-manager');

test('mod manifest refuses multiple enabled CAKs supplying one SDB path', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-manifest-sdb-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const game = path.join(root, 'game');
  fs.mkdirSync(path.join(game, 'mods'), { recursive: true });
  fs.mkdirSync(path.join(game, 'sound'), { recursive: true });
  fs.writeFileSync(path.join(game, 'mods', 'Aurora-Core.cak'), 'a');
  fs.writeFileSync(path.join(game, 'mods', 'Other-Mod.cak'), 'b');
  const registry = createGameInstallRegistry(path.join(root, 'config.json'));
  registry.set('wwe2k26', game);
  const journal = createOperationJournal(path.join(root, 'data'));
  const scan = {
    found: true,
    report: { sdbCollisions: [{ virtualPath: 'Sdb/ENG.sdb', providers: [{ archive: 'Aurora-Core.cak' }, { archive: 'Other-Mod.cak' }] }] },
    errors: []
  };
  const manager = createModManifestManager({ installRegistry: registry, journal, isGameRunning: () => false, scanCakCollisions: () => scan });
  const manifest = path.join(game, 'mods', 'manifest.json');

  assert.throws(
    () => manager.save({ cakOrder: ['Aurora-Core.cak', 'Other-Mod.cak'], packageOrder: [] }),
    /only one enabled CAK may provide each shared SDB path.*Sdb\/ENG\.sdb/
  );
  assert.equal(fs.existsSync(manifest), false);

  const result = manager.save({ cakOrder: ['Aurora-Core.cak'], packageOrder: [] });
  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(manifest, 'utf8')).cakOrder, ['Aurora-Core.cak']);
});

test('mod manifest refuses an enabled CAK that could not be scanned', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-manifest-unreadable-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const game = path.join(root, 'game');
  fs.mkdirSync(path.join(game, 'mods'), { recursive: true });
  fs.mkdirSync(path.join(game, 'sound'), { recursive: true });
  fs.writeFileSync(path.join(game, 'mods', 'Unreadable.cak'), 'bad');
  const registry = createGameInstallRegistry(path.join(root, 'config.json'));
  registry.set('wwe2k26', game);
  const journal = createOperationJournal(path.join(root, 'data'));
  const manager = createModManifestManager({
    installRegistry: registry,
    journal,
    isGameRunning: () => false,
    scanCakCollisions: () => ({ found: true, report: { sdbCollisions: [] }, errors: [{ archive: 'Unreadable.cak', error: 'bad catalog' }] })
  });

  assert.throws(() => manager.save({ cakOrder: ['Unreadable.cak'], packageOrder: [] }), /enabled CAK could not be scanned for SDB files/);
  assert.equal(fs.existsSync(path.join(game, 'mods', 'manifest.json')), false);
});

test('mod manifest refuses any file supplied by more than one enabled CAK', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-manifest-files-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const game = path.join(root, 'game');
  fs.mkdirSync(path.join(game, 'mods'), { recursive: true });
  fs.mkdirSync(path.join(game, 'sound'), { recursive: true });
  fs.writeFileSync(path.join(game, 'mods', 'Aurora-Core.cak'), 'a');
  fs.writeFileSync(path.join(game, 'mods', 'Other-Mod.cak'), 'b');
  const registry = createGameInstallRegistry(path.join(root, 'config.json'));
  registry.set('wwe2k26', game);
  const journal = createOperationJournal(path.join(root, 'data'));
  const scan = {
    found: true,
    errors: [],
    report: {
      sdbCollisions: [],
      collisions: [{ virtualPath: 'Audio/MusicList.jsfb', providers: [{ archive: 'Aurora-Core.cak' }, { archive: 'Other-Mod.cak' }] }],
      filesByArchive: { 'Aurora-Core.cak': ['Audio/MusicList.jsfb'], 'Other-Mod.cak': ['Audio/MusicList.jsfb'] }
    }
  };
  const manager = createModManifestManager({ installRegistry: registry, journal, isGameRunning: () => false, scanCakCollisions: () => scan });

  assert.throws(
    () => manager.save({ cakOrder: ['Aurora-Core.cak', 'Other-Mod.cak'], packageOrder: [] }),
    /supplied by more than one enabled CAK/
  );
  assert.equal(fs.existsSync(path.join(game, 'mods', 'manifest.json')), false);
  assert.equal(fs.existsSync(path.join(game, 'mods', 'aurora-cak-index.txt')), false);

  // Disabling one provider saves the manifest and writes the loader index.
  const saved = manager.save({ cakOrder: ['Aurora-Core.cak'], packageOrder: [] });
  assert.equal(saved.ok, true);
  assert.ok(saved.cakIndex && saved.cakIndex.files === 2, 'index should list both CAK file sets');
  const index = fs.readFileSync(path.join(game, 'mods', 'aurora-cak-index.txt'), 'utf8');
  assert.match(index, /^cak Aurora-Core\.cak$/m);
  assert.match(index, /^file Audio\/MusicList\.jsfb$/m);
});

test('Setup can write the loader index without a manifest save', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-index-auto-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const game = path.join(root, 'game');
  fs.mkdirSync(path.join(game, 'mods'), { recursive: true });
  fs.writeFileSync(path.join(game, 'mods', 'Aurora-Core.cak'), 'a');
  const registry = createGameInstallRegistry(path.join(root, 'config.json'));
  registry.set('wwe2k26', game);
  const journal = createOperationJournal(path.join(root, 'data'));
  const scan = {
    found: true,
    errors: [],
    report: { sdbCollisions: [], collisions: [], filesByArchive: { 'Aurora-Core.cak': ['Audio/MusicList.jsfb'] } }
  };
  const manager = createModManifestManager({ installRegistry: registry, journal, isGameRunning: () => false, scanCakCollisions: () => scan });
  const result = manager.ensureIndex();
  assert.equal(result.ok, true);
  assert.ok(fs.existsSync(path.join(game, 'mods', 'aurora-cak-index.txt')));
  assert.match(fs.readFileSync(path.join(game, 'mods', 'aurora-cak-index.txt'), 'utf8'), /^cak Aurora-Core\.cak$/m);
  assert.equal(fs.existsSync(path.join(game, 'mods', 'manifest.json')), false, 'creating the index must not invent a manifest');
});
