const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { gameProfile } = require('./game-profiles');

const MAX_CAKS = 32;
const MAX_PACKAGES = 16;
function sha256(filePath) { return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').toUpperCase(); }
function regularFiles(root, predicate) {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isFile() && !entry.isSymbolicLink() && predicate(entry.name)).map((entry) => entry.name).sort();
}
function validateOrder(values, available, limit, label) {
  if (!Array.isArray(values) || values.length > limit) throw new Error(`${label} order is invalid or exceeds its limit.`);
  const allowed = new Map(available.map((name) => [name.toLowerCase(), name])); const seen = new Set();
  return values.map((value) => {
    if (typeof value !== 'string' || !allowed.has(value.toLowerCase())) throw new Error(`${label} contains a file that is not an available regular direct-child entry.`);
    const key = value.toLowerCase(); if (seen.has(key)) throw new Error(`${label} contains a duplicate entry.`); seen.add(key); return allowed.get(key);
  });
}

function validateSharedSdbProviders(cakOrder, collisionResult) {
  if (!collisionResult || !collisionResult.found || !collisionResult.report) {
    throw new Error('Cannot verify shared SDB uniqueness. Run the CAK scan and resolve unreadable archives before saving the mod manifest.');
  }
  const enabled = new Set(cakOrder.map((name) => String(name).toLowerCase()));
  const unreadableEnabled = (collisionResult.errors || []).filter((entry) => enabled.has(String(entry.archive || '').toLowerCase()));
  if (unreadableEnabled.length) {
    throw new Error(`Manifest refused: an enabled CAK could not be scanned for SDB files (${unreadableEnabled.map((entry) => entry.archive).join(', ')}). Repair or disable those CAKs, then retry.`);
  }
  const conflicts = (collisionResult.report.sdbCollisions || []).map((entry) => ({
    path: entry.virtualPath,
    providers: (entry.providers || []).map((provider) => provider.archive).filter((archive) => enabled.has(String(archive).toLowerCase()))
  })).filter((entry) => entry.providers.length > 1);
  if (conflicts.length) {
    const summary = conflicts.map((entry) => `${entry.path} (${entry.providers.join(', ')})`).join('; ');
    throw new Error(`Manifest refused: only one enabled CAK may provide each shared SDB path. Merge edits into the shared ModsGoHere SDB package and disable the duplicate provider(s): ${summary}`);
  }
}

// Owner rule: no silent overwrite. Any file supplied by more than one *enabled* CAK blocks the
// manifest, not just SDB paths. The loaders refuse the same conflicts at load time.
function validateCakFileConflicts(cakOrder, collisionResult) {
  if (!collisionResult || !collisionResult.found || !collisionResult.report) {
    throw new Error('Cannot verify CAK file uniqueness. Run the CAK scan and resolve unreadable archives before saving the mod manifest.');
  }
  const enabled = new Set(cakOrder.map((name) => String(name).toLowerCase()));
  const conflicts = (collisionResult.report.collisions || []).map((entry) => ({
    path: entry.virtualPath,
    providers: (entry.providers || []).map((provider) => provider.archive).filter((archive) => enabled.has(String(archive).toLowerCase()))
  })).filter((entry) => entry.providers.length > 1);
  if (conflicts.length) {
    const summary = conflicts.slice(0, 5).map((entry) => `${entry.path} (${entry.providers.join(', ')})`).join('; ');
    const more = conflicts.length > 5 ? `; and ${conflicts.length - 5} more` : '';
    throw new Error(`Manifest refused: ${conflicts.length} file(s) are supplied by more than one enabled CAK. Disable one provider for each: ${summary}${more}`);
  }
}

// Sidecar index for the loader: per-CAK resolved paths, written beside the game's manifest so the
// game's own file format is untouched. The loader refuses conflicts from this index at load time.
const MAX_INDEX_FILES = 400000;

function writeCakIndex(modsRoot, collisionResult) {
  const report = collisionResult && collisionResult.report;
  if (!report || !report.filesByArchive) return null;
  const lines = ['# Aurora CAK file index v1', '# one "cak <name>" line, then one "file <virtual path>" line per file'];
  let total = 0;
  let archives = 0;
  for (const [archive, files] of Object.entries(report.filesByArchive)) {
    if (!Array.isArray(files) || !files.length) continue;
    if (total + files.length > MAX_INDEX_FILES) return null;
    lines.push(`cak ${archive}`);
    for (const file of files) lines.push(`file ${String(file).replace(/[\r\n]/g, '')}`);
    total += files.length;
    archives += 1;
  }
  const target = path.join(modsRoot, 'aurora-cak-index.txt');
  const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temporary, `${lines.join('\n')}\n`, 'utf8');
  try {
    fs.renameSync(temporary, target);
  } catch (error) {
    if (fs.existsSync(temporary)) fs.rmSync(temporary, { force: true });
    throw error;
  }
  return { file: target, caks: archives, files: total };
}

function createModManifestManager({ installRegistry, journal, isGameRunning, scanCakCollisions, gameId = 'wwe2k26' }) {
  const displayName = gameProfile(gameId).displayName;
  function roots() {
    const install = installRegistry.getAll()[gameId]; if (!install) throw new Error(`Choose the ${displayName} folder first.`);
    return { game: install.root, mods: path.join(install.root, 'mods'), sound: path.join(install.root, 'sound'), manifest: path.join(install.root, 'mods', 'manifest.json') };
  }
  function available() { const value = roots(); return { ...value, caks: regularFiles(value.mods, (name) => name.toLowerCase().endsWith('.cak')).slice(0, MAX_CAKS + 1), packages: regularFiles(value.sound, (name) => name.toLowerCase().startsWith('custom') && name.toLowerCase().endsWith('.pck')).slice(0, MAX_PACKAGES + 1) }; }
  function read() {
    const value = available(); let manifest = null; let error = '';
    if (fs.existsSync(value.manifest)) {
      try { const stat = fs.lstatSync(value.manifest); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024) throw new Error('Manifest is linked, not regular, or too large.'); manifest = JSON.parse(fs.readFileSync(value.manifest, 'utf8')); }
      catch (caught) { error = caught.message; }
    }
    const cakOrder = manifest && manifest.version === 1 && Array.isArray(manifest.cakOrder) ? manifest.cakOrder : value.caks;
    const packageOrder = manifest && manifest.version === 1 && Array.isArray(manifest.packageOrder) ? manifest.packageOrder : value.packages;
    return { present: fs.existsSync(value.manifest), valid: !error, error, mods: value.mods, manifest: value.manifest, sound: value.sound, caks: value.caks.map((name) => ({ name, enabled: cakOrder.some((item) => String(item).toLowerCase() === name.toLowerCase()), order: cakOrder.findIndex((item) => String(item).toLowerCase() === name.toLowerCase()) })), packages: value.packages.map((name) => ({ name, enabled: packageOrder.some((item) => String(item).toLowerCase() === name.toLowerCase()), order: packageOrder.findIndex((item) => String(item).toLowerCase() === name.toLowerCase()) })) };
  }
  function save(request) {
    if (isGameRunning()) throw new Error(`Close ${displayName} before changing the mod manifest.`);
    if (!request || Object.keys(request).some((key) => !['cakOrder', 'packageOrder'].includes(key))) throw new Error('Manifest request shape is invalid.');
    const value = available(); if (value.caks.length > MAX_CAKS || value.packages.length > MAX_PACKAGES) throw new Error('Available files exceed Secure DataCtrlLink manifest limits.');
    const data = { version: 1, cakOrder: validateOrder(request.cakOrder, value.caks, MAX_CAKS, 'CAK'), packageOrder: validateOrder(request.packageOrder, value.packages, MAX_PACKAGES, 'Package') };
    if (typeof scanCakCollisions !== 'function') throw new Error('Shared SDB collision validation is not configured; refusing to save the mod manifest.');
    const collisionResult = scanCakCollisions();
    validateSharedSdbProviders(data.cakOrder, collisionResult);
    validateCakFileConflicts(data.cakOrder, collisionResult);
    fs.mkdirSync(value.mods, { recursive: true });
    const timestamp = new Date().toISOString(); const rollbackFolder = path.join(journal.rollbackRoot, timestamp.replace(/[:.]/g, '-')); let backup = ''; let previousSha256 = '';
    if (fs.existsSync(value.manifest)) { const stat = fs.lstatSync(value.manifest); if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Existing manifest is not a regular file.'); fs.mkdirSync(rollbackFolder, { recursive: true }); backup = path.join(rollbackFolder, 'manifest.json'); fs.copyFileSync(value.manifest, backup, fs.constants.COPYFILE_EXCL); previousSha256 = sha256(backup); }
    const temporary = value.manifest + `.aurora-${process.pid}-${Date.now()}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
    try { if (fs.existsSync(value.manifest)) fs.unlinkSync(value.manifest); fs.renameSync(temporary, value.manifest); }
    catch (error) { if (backup && !fs.existsSync(value.manifest)) fs.copyFileSync(backup, value.manifest); throw error; }
    const installedSha256 = sha256(value.manifest);
    const operation = journal.record({ operation: 'save-mod-manifest', timestamp, target: value.manifest, backup, previousSha256, installedSha256, result: 'verified' });
    const cakIndex = writeCakIndex(value.mods, collisionResult);
    return { ok: true, operation, cakIndex, manifest: read() };
  }

  // Writes the loader's file index even when the user has not pressed Save. Setup is
  // now the loader install path, so it must leave the workspace mountable.
  function ensureIndex() {
    const value = roots();
    const scan = typeof scanCakCollisions === 'function' ? scanCakCollisions() : null;
    if (!scan || !scan.found || !scan.report) {
      return { ok: false, reason: 'The CAK scan did not run, so the loader index was not written.' };
    }
    const index = writeCakIndex(value.mods, scan);
    return { ok: Boolean(index), index };
  }
  return { read, save, ensureIndex };
}
module.exports = { createModManifestManager, validateOrder, validateSharedSdbProviders, MAX_CAKS, MAX_PACKAGES };
