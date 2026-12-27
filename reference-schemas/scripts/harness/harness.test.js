'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { REPO_ROOT } = require('./lib/paths');
const { EvidenceLog } = require('./lib/evidence');
const { SnapshotStore } = require('./lib/snapshot');
const { KnownGood, seedKnownGood } = require('./lib/known-good');
const { Policy } = require('./lib/policy');
const { TaskStore, checkTaskPath } = require('./lib/task');
const { writeTarget } = require('./lib/write');

const root = path.join(REPO_ROOT, '.local', 'harness', `test-${process.pid}-${Date.now()}`);
const state = path.join(root, 'state');
const manifest = path.join(root, 'known-good.json');
const policyFile = path.join(root, 'policy.json');
const tasksDir = path.join(root, 'tasks');
const evidence = new EvidenceLog({ file: path.join(root, 'evidence.jsonl'), session: 'test' });

before(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(root, { recursive: true });
});

after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

test('file snapshot and restore', () => {
  const file = path.join(root, 'file.txt');
  fs.writeFileSync(file, 'one', 'utf8');
  const store = new SnapshotStore({ stateDir: state, evidence });
  const snapshot = store.create(file, { note: 'before edit' });
  assert.equal(snapshot.kind, 'file');

  fs.writeFileSync(file, 'two', 'utf8');
  const result = store.restore(snapshot.id);
  assert.equal(result.restored, true);
  assert.equal(fs.readFileSync(file, 'utf8'), 'one');
});

test('directory snapshot and restore', () => {
  const dir = path.join(root, 'dir');
  fs.mkdirSync(path.join(dir, 'nested'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'alpha', 'utf8');
  fs.writeFileSync(path.join(dir, 'nested', 'b.txt'), 'beta', 'utf8');

  const store = new SnapshotStore({ stateDir: state, evidence });
  const snapshot = store.create(dir, { note: 'before edit' });
  assert.equal(snapshot.kind, 'dir');
  assert.equal(snapshot.files, 2);

  fs.writeFileSync(path.join(dir, 'a.txt'), 'changed', 'utf8');
  fs.rmSync(path.join(dir, 'nested', 'b.txt'), { force: true });
  fs.writeFileSync(path.join(dir, 'c.txt'), 'new', 'utf8');

  const result = store.restore(snapshot.id);
  assert.equal(result.restored, true);
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'alpha');
  assert.equal(fs.readFileSync(path.join(dir, 'nested', 'b.txt'), 'utf8'), 'beta');
  assert.equal(fs.existsSync(path.join(dir, 'c.txt')), false);
});

test('known-good refuses an overwrite and allows an explicit override', () => {
  const file = path.join(root, 'protected.txt');
  fs.writeFileSync(file, 'v1', 'utf8');
  const knownGood = new KnownGood({ manifestPath: manifest });
  knownGood.add({ id: 'protected', target: file, note: 'test entry' });
  assert.equal(knownGood.check()[0].status, 'ok');

  const policy = new Policy({ path: policyFile });
  const store = new SnapshotStore({ stateDir: state, evidence });

  assert.throws(
    () =>
      writeTarget({
        target: file,
        content: 'v2',
        store,
        knownGood,
        policy,
        evidence,
      }),
    /known-good/,
  );

  writeTarget({
    target: file,
    content: 'v2',
    store,
    knownGood,
    policy,
    evidence,
    allowProtected: true,
  });
  assert.equal(fs.readFileSync(file, 'utf8'), 'v2');
  assert.equal(knownGood.check()[0].status, 'changed');
});

test('policy requires an owner token for game paths only', () => {
  fs.writeFileSync(
    policyFile,
    JSON.stringify({
      version: 1,
      ownerTokenPatterns: ['**/WWE 2K26/**', '**/HideCtrlData.hidelink.jsfb'],
    }),
    'utf8',
  );
  const policy = new Policy({ path: policyFile });
  assert.equal(
    policy.requiresOwnerToken('C:/SteamLibrary/steamapps/common/WWE 2K26/mods/CustomMusic.cak'),
    true,
  );
  assert.equal(policy.requiresOwnerToken('C:/nt100-codebasemain/umbrella-app/x.js'), false);

  const previous = process.env.HARNESS_OWNER_TOKEN;
  delete process.env.HARNESS_OWNER_TOKEN;
  assert.equal(policy.tokenOk('secret'), false);
  process.env.HARNESS_OWNER_TOKEN = 'secret';
  assert.equal(policy.tokenOk('secret'), true);
  if (previous === undefined) delete process.env.HARNESS_OWNER_TOKEN;
  else process.env.HARNESS_OWNER_TOKEN = previous;
});

test('task allowed and forbidden paths are enforced', () => {
  const task = {
    slug: 'scope',
    allowed: [root],
    forbidden: [path.join(root, 'secret')],
  };
  assert.doesNotThrow(() => checkTaskPath(task, path.join(root, 'a.txt')));
  assert.throws(
    () => checkTaskPath(task, path.join(root, 'secret', 'x.txt')),
    /forbids/,
  );
  assert.throws(
    () => checkTaskPath(task, path.join(root, '..', 'outside.txt')),
    /does not allow/,
  );
});

test('known-good remove deletes only the named entry', () => {
  const file = path.join(root, 'removable.txt');
  fs.writeFileSync(file, 'x', 'utf8');
  const removable = new KnownGood({ manifestPath: path.join(root, 'known-good-remove.json') });
  removable.add({ id: 'first', target: file });
  removable.add({ id: 'second', target: file });
  assert.equal(removable.list().length, 2);
  const result = removable.remove('first');
  assert.equal(result.remaining, 1);
  assert.equal(removable.list()[0].id, 'second');
  assert.throws(() => removable.remove('missing'), /not found/);
});

test('known-good seed pins the standard install set', () => {
  const gameRoot = path.join(root, 'fake-game');
  fs.mkdirSync(path.join(gameRoot, 'Plugins'), { recursive: true });
  fs.mkdirSync(path.join(gameRoot, 'mods'), { recursive: true });
  fs.writeFileSync(path.join(gameRoot, 'dinput8.dll'), 'loader', 'utf8');
  fs.writeFileSync(path.join(gameRoot, 'Plugins', 'AuroraForge.CAKModLoader.ftrib'), 'cak', 'utf8');
  fs.writeFileSync(path.join(gameRoot, 'Plugins', 'AuroraForge.CustomMusicLoader.ftrib'), 'music', 'utf8');
  fs.writeFileSync(path.join(gameRoot, 'mods', 'CustomMusic.cak'), 'cak-data', 'utf8');
  const installer = path.join(gameRoot, 'installer.exe');
  fs.writeFileSync(installer, 'installer', 'utf8');

  const seeded = new KnownGood({ manifestPath: path.join(root, 'known-good-seed.json') });
  const result = seedKnownGood(seeded, { gameRoot, installer });
  assert.equal(result.added.length, 5);
  assert.equal(result.missing.length, 0);
  assert.equal(seeded.check().every((row) => row.status === 'ok'), true);
});

test('the audio CAK scenario needs the owner token and a known-good override', () => {
  const gameCak = path.join(root, 'WWE 2K26', 'mods', 'CustomMusic.cak');
  fs.mkdirSync(path.dirname(gameCak), { recursive: true });
  fs.writeFileSync(gameCak, 'working', 'utf8');

  const audioManifest = path.join(root, 'known-good-audio.json');
  const knownGood = new KnownGood({ manifestPath: audioManifest });
  knownGood.add({ id: 'custom-music-cak', target: gameCak, note: 'working CAK' });

  fs.writeFileSync(
    policyFile,
    JSON.stringify({
      version: 1,
      ownerTokenPatterns: ['**/WWE 2K26/**'],
    }),
    'utf8',
  );
  const policy = new Policy({ path: policyFile });
  const store = new SnapshotStore({ stateDir: path.join(root, 'audio-state'), evidence });
  const previous = process.env.HARNESS_OWNER_TOKEN;
  process.env.HARNESS_OWNER_TOKEN = 'owner-token';

  assert.throws(
    () =>
      writeTarget({
        target: gameCak,
        content: 'broken',
        store,
        knownGood,
        policy,
        evidence,
        ownerToken: '',
      }),
    /owner token/,
  );

  assert.throws(
    () =>
      writeTarget({
        target: gameCak,
        content: 'broken',
        store,
        knownGood,
        policy,
        evidence,
        ownerToken: 'owner-token',
      }),
    /known-good/,
  );

  writeTarget({
    target: gameCak,
    content: 'broken',
    store,
    knownGood,
    policy,
    evidence,
    ownerToken: 'owner-token',
    allowProtected: true,
  });
  assert.equal(fs.readFileSync(gameCak, 'utf8'), 'broken');

  if (previous === undefined) delete process.env.HARNESS_OWNER_TOKEN;
  else process.env.HARNESS_OWNER_TOKEN = previous;
});

test('task start requires a failing acceptance test and done requires a pass', () => {
  const accept = path.join(root, 'accept.js');
  fs.writeFileSync(
    accept,
    "const fs = require('node:fs');\n" +
      "const path = require('node:path');\n" +
      "process.exit(fs.existsSync(path.join(__dirname, 'fail.flag')) ? 1 : 0);\n",
    'utf8',
  );
  const flag = path.join(root, 'fail.flag');
  fs.writeFileSync(flag, 'x', 'utf8');
  const artifact = path.join(root, 'artifact.txt');
  fs.writeFileSync(artifact, 'artifact', 'utf8');

  const tasks = new TaskStore({ tasksDir, evidence });
  tasks.init({
    slug: 'demo',
    goal: 'demonstrate the acceptance gate',
    acceptance: `node ${accept.split(path.sep).join('/')}`,
    allowed: ['.'],
    forbidden: [],
  });

  const started = tasks.start('demo');
  assert.equal(started.task.status, 'running');
  assert.notEqual(started.acceptance.exit, 0);
  assert.throws(() => tasks.done('demo', [artifact]), /acceptance test failed/);

  fs.rmSync(flag, { force: true });
  const done = tasks.done('demo', [artifact]);
  assert.equal(done.status, 'done');
  assert.equal(done.artifacts.length, 1);
  assert.equal(fs.existsSync(path.join(tasksDir, 'demo', 'DONE.json')), true);
});

test('evidence log is append-only and readable', () => {
  const entries = evidence.tail(50);
  assert.ok(entries.length >= 5);
  for (const entry of entries) {
    assert.ok(entry.id);
    assert.ok(entry.ts);
    assert.ok(entry.op);
  }
});
