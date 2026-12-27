'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { buildCollisionReport } = require('./cak-collision-service');

test('collision report isolates duplicate SDB paths for shared database policy', () => {
  const report = buildCollisionReport([
    { archiveName: 'Aurora-Core.cak', files: [{ nameResolved: true, name: 'Sdb/ENG.sdb', hash: 'a' }] },
    { archiveName: 'Other-Mod.cak', files: [{ nameResolved: true, name: 'SDB/eng.SDB', hash: 'b' }] },
    { archiveName: 'Language-Pack.cak', files: [{ nameResolved: true, name: 'Sdb/FRA.sdb', hash: 'c' }] }
  ]);

  assert.equal(report.totals.sdbCollisions, 1);
  assert.equal(report.sdbCollisions.length, 1);
  assert.equal(report.sdbCollisions[0].virtualPath, 'Sdb/ENG.sdb');
  assert.deepEqual(report.sdbCollisions[0].providers.map((provider) => provider.archive), ['Aurora-Core.cak', 'Other-Mod.cak']);
  assert.ok(report.warnings.some((warning) => warning.includes('shared SDB path')));
});

test('shared _textures.tdb is metadata, not a content conflict', () => {
  const report = buildCollisionReport([
    { archiveName: 'A.cak', files: [{ nameResolved: true, name: '_textures.tdb', hash: 'a' }] },
    { archiveName: 'B.cak', files: [{ nameResolved: true, name: '_textures.tdb', hash: 'b' }] }
  ]);
  assert.equal(report.collisions.length, 0);
  assert.ok(report.warnings.some((warning) => warning.includes('_textures.tdb')));
});
