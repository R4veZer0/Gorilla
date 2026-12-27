'use strict';

// CAK import stage: own the reviewed folder, the scan cache and the imported
// manifest. Contract of record:
//   loaders/Secure-DataCtrlLink-WWE2K26/docs/CAK-IMPORT-UI.md
//
// This module is only an adapter. It owns no archive knowledge:
//   * the scanner is animation/tools/cak-import-scan.js
//   * the classifier is animation/tools/cak-import-fixes.js
//   * order/limit/shared-SDB rules are mod-manifest-manager.js
// A scan writes nothing. apply-fixes never deletes. commit is the only call
// that produces the loader-visible mods/manifest.imported.json.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadBundledTool } = require('./bundled-tool-path');

const {
  validateOrder,
  validateSharedSdbProviders,
  MAX_CAKS,
  MAX_PACKAGES
} = require('./mod-manifest-manager');

const MANIFEST_IMPORTED = 'manifest.imported.json';
const MANIFEST_VERSION = 1;
const SCAN_CACHE_LIMIT = 4;
const SCAN_IMPORTED_CAP = 32;
const SCAN_REJECTED_CAP = 500;
const REJECTS_PAGE_LIMIT = 50;
const REJECTS_PAGE_MAX = 500;
const GAME_ID = 'wwe2k26';
const GAME_RUNNING_MESSAGE = 'Close WWE 2K26 before changing mod files.';
const STALE_SCAN_MESSAGE = 'That scan is no longer available. Scan the folder again.';
const OUTSIDE_FOLDER_MESSAGE = 'Aurora only changes files inside the import folder.';
const NOT_IN_SCAN_MESSAGE = 'Manifest refused: a listed file is not part of this scan. Scan the folder again.';
const NOTHING_FIXABLE_MESSAGE = 'Nothing in this list can be fixed by Aurora. Choose a different folder or remove these files yourself.';
const IMPORT_UNAVAILABLE_MESSAGE = 'The import check is not available in this build yet.';

// Fixed user-facing reasons (CAK-IMPORT-UI.md section 5). The scanner's own
// technical text travels in `detail`, never in `reason`.
const REASONS = Object.freeze({
  'not-a-cak': 'This file could not be opened as a CAK archive, so nothing was added.',
  'catalog-names': 'This file could not be opened as a CAK archive, so nothing was added.',
  'wrong-key': 'This file could not be opened as a CAK archive, so nothing was added.',
  truncated: 'This file could not be opened as a CAK archive, so nothing was added.',
  'unknown-rejection': 'This file could not be opened as a CAK archive, so nothing was added.',
  'duplicate-name': 'Another mod in this folder already uses this name.',
  'older-generation': 'This archive uses a version this loader does not read.',
  'newer-generation': 'This archive uses a version this loader does not read.',
  oversized: 'This file is larger than the loader can open in one piece.',
  'table-conflict': 'This mod replaces a shared SDB file that another selected mod also replaces.'
});

const LIMIT_REASON = 'This file was left out because the mod set already holds the 32 archives the loader reads at once.';
const DEFAULT_WHY = 'This cannot be fixed here.';
// Fix kinds the import stage can perform without rebuilding an archive. The
// current classifier proposes only rebuilds (rewrap/rebake), which need the
// authoring folder, so nothing is executable here yet.
const EXECUTABLE_FIXES = new Set(['rename', 'copy']);

function oneLine(value) {
  return String(value === undefined || value === null ? '' : value).replace(/\s+/g, ' ').trim();
}

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex').toUpperCase();
}

// Chunked so a multi-gigabyte archive cannot balloon the main process heap.
function sha256File(file) {
  const fd = fs.openSync(file, 'r');
  const hash = crypto.createHash('sha256');
  const chunk = Buffer.allocUnsafe(1024 * 1024);
  try {
    for (;;) {
      const read = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (read <= 0) break;
      hash.update(chunk.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex').toUpperCase();
}

function isDirectory(candidate) {
  try {
    const stat = fs.lstatSync(candidate);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch (_error) {
    return false;
  }
}

function isInside(parent, child) {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function newScanId() {
  return 'scan-' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(2).toString('hex');
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function createCakImportService(options) {
  const settings = options || {};
  const dialog = settings.dialog;
  const getGameRoot = typeof settings.getGameRoot === 'function' ? settings.getGameRoot : () => '';
  const getModsRoot = typeof settings.getModsRoot === 'function' ? settings.getModsRoot : () => '';
  const isGameRunning = typeof settings.isGameRunning === 'function' ? settings.isGameRunning : () => false;
  const scanCakCollisions = typeof settings.scanCakCollisions === 'function' ? settings.scanCakCollisions : null;
  const getBackupsRoot = typeof settings.getBackupsRoot === 'function' ? settings.getBackupsRoot : () => '';
  const getRollbackRoot = typeof settings.getRollbackRoot === 'function' ? settings.getRollbackRoot : () => '';
  const getJournal = typeof settings.getJournal === 'function' ? settings.getJournal : () => null;
  const openArchive = settings.openArchive;
  const readDictionary = settings.readDictionary;
  const log = typeof settings.log === 'function' ? settings.log : () => {};

  const scans = new Map();

  // -------------------------------------------------------------------------
  // Engine modules (fixed names, loaded lazily so a packaged build without the
  // tool tree still starts; the panel then reports the honest "not available").
  // -------------------------------------------------------------------------

  function loadScanner() {
    try {
      const scanner = loadBundledTool('cak-import-scan');
      if (!scanner) {
        log('cak-import: scanner not found in the packaged tools folder or the repository layout');
        return null;
      }
      // The scanner needs a CAK reader. In a packaged app the repository tree its own
      // relative require points at does not exist, so hand it the reader this process
      // already ships rather than relying on where the file happens to sit.
      if (typeof scanner.setReader === 'function') {
        try { scanner.setReader(require('../cak-reader')); }
        catch (readerError) { log('cak-import: reader injection failed (' + oneLine(readerError.message) + ')'); }
      }
      return scanner;
    } catch (error) {
      log('cak-import: scanner unavailable (' + oneLine(error.message) + ')');
      return null;
    }
  }

  function loadFixes() {
    try {
      const fixes = loadBundledTool('cak-import-fixes');
      if (!fixes) log('cak-import: classifier not found in the packaged tools folder or the repository layout');
      return fixes;
    } catch (error) {
      log('cak-import: classifier unavailable (' + oneLine(error.message) + ')');
      return null;
    }
  }

  // -------------------------------------------------------------------------
  // Paths
  // -------------------------------------------------------------------------

  function gameRoot() {
    const value = String(getGameRoot() || '').trim();
    return value && isDirectory(value) ? path.resolve(value) : '';
  }

  function modsRoot() {
    const installRoot = gameRoot();
    if (installRoot) return path.join(installRoot, 'mods');
    const fallback = String(getModsRoot() || '').trim();
    if (!fallback) throw new Error('Choose the WWE 2K26 folder first.');
    return path.resolve(fallback);
  }

  function importedManifestPath() {
    return path.join(modsRoot(), MANIFEST_IMPORTED);
  }

  // Read-only view of the manifest this flow owns. Never repairs or rewrites it.
  function readImportedManifest() {
    let file = '';
    try {
      file = importedManifestPath();
    } catch (_error) {
      return null;
    }
    if (!fs.existsSync(file)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      return {
        version: parsed.version === MANIFEST_VERSION ? MANIFEST_VERSION : null,
        cakOrder: Array.isArray(parsed.cakOrder) ? parsed.cakOrder.slice() : [],
        packageOrder: Array.isArray(parsed.packageOrder) ? parsed.packageOrder.slice() : []
      };
    } catch (error) {
      log('cak-import: existing ' + MANIFEST_IMPORTED + ' is unreadable (' + oneLine(error.message) + ')');
      return null;
    }
  }

  // "add" keeps whatever the imported manifest already lists, so the scanner
  // must see that manifest. Without a configured game (or for "replace") the
  // scan runs against an empty baseline directory: nothing is written there.
  function scanBaseline(mode) {
    const root = gameRoot();
    if (mode === 'add' && root) return root;
    const sandbox = path.join(os.tmpdir(), 'auroraforge-cak-import', 'empty-baseline');
    fs.mkdirSync(sandbox, { recursive: true });
    return sandbox;
  }

  // -------------------------------------------------------------------------
  // Scan
  // -------------------------------------------------------------------------

  function runScan(folder, mode) {
    const scanner = loadScanner();
    if (!scanner) throw new Error(IMPORT_UNAVAILABLE_MESSAGE);
    const existing = mode === 'add' ? readImportedManifest() : null;
    const knownCaks = existing ? existing.cakOrder.slice() : [];
    // Contract 3.8 shape first; the shipped scanner's own entry point second.
    if (typeof scanner.scanImportFolder === 'function') {
      return scanner.scanImportFolder({
        folder,
        knownCaks,
        maxCaks: MAX_CAKS,
        maxPackages: MAX_PACKAGES,
        openArchive,
        readDictionary,
        log
      });
    }
    if (typeof scanner.scanImport === 'function') {
      // dryRun: the panel's scan is a report, not a staging action. The scanner
      // still reads the baseline manifest for its duplicate-name rule.
      return scanner.scanImport({ gameDir: scanBaseline(mode), importDir: folder, dryRun: true });
    }
    throw new Error(IMPORT_UNAVAILABLE_MESSAGE);
  }

  function classifyFix(entry) {
    const fix = entry.fix && typeof entry.fix === 'object' ? entry.fix : null;
    if (!fix) return { fixAvailable: false, fixId: null, action: '', why: oneLine(entry.why) || DEFAULT_WHY };
    const fixId = oneLine(fix.id || fix.kind || fix.type) || 'rebuild';
    return {
      fixAvailable: entry.fixable === true,
      fixId,
      action: oneLine(fix.summary || fix.action),
      why: oneLine(entry.why) || DEFAULT_WHY
    };
  }

  function normalizeScan(raw, folder, mode) {
    const accepted = Array.isArray(raw && raw.imported)
      ? raw.imported
      : (Array.isArray(raw && raw.accepted) ? raw.accepted : []);
    const rejectedSource = Array.isArray(raw && raw.rejected) ? raw.rejected : [];

    const imported = accepted.map((entry) => {
      const file = String(entry.file || path.basename(String(entry.path || '')));
      const full = String(entry.path || path.join(folder, file));
      let sha256 = oneLine(entry.sha256).toUpperCase();
      if (!sha256) {
        try {
          sha256 = sha256File(full);
        } catch (error) {
          log('cak-import: could not hash ' + file + ' (' + oneLine(error.message) + ')');
        }
      }
      const key = Number.isInteger(entry.archiveKey) ? entry.archiveKey : entry.key;
      return {
        file,
        path: full,
        bytes: Number(entry.bytes) || 0,
        sha256,
        entryCount: Number(entry.entryCount || entry.files) || 0,
        archiveKey: Number.isInteger(key) ? key : null
      };
    });

    const rejected = rejectedSource.map((entry, index) => {
      const file = String(entry.file || path.basename(String(entry.path || '')));
      const reasonCode = oneLine(entry.code || entry.reasonCode || entry.scanCode) || 'unknown-rejection';
      const fix = classifyFix(entry);
      return {
        id: 'rej-' + String(index + 1).padStart(4, '0'),
        file,
        path: String(entry.path || path.join(folder, file)),
        bytes: Number(entry.bytes) || 0,
        reasonCode,
        reason: entry.scanCode === 'limit-exceeded' ? LIMIT_REASON : (REASONS[reasonCode] || REASONS['unknown-rejection']),
        fixAvailable: fix.fixAvailable,
        fixId: fix.fixAvailable ? fix.fixId : null,
        detail: oneLine(entry.reason || entry.plain).slice(0, 500),
        action: fix.action,
        why: fix.why
      };
    });

    const extraSkipped = rejected.filter((entry) => entry.reasonCode === 'limit-exceeded').length;
    const warnings = Array.isArray(raw && raw.warnings) ? raw.warnings.map(oneLine).filter(Boolean) : [];
    if (extraSkipped > 0) {
      warnings.push('Only the first ' + MAX_CAKS + ' archives are kept. ' + extraSkipped
        + ' more were left out because the loader reads at most ' + MAX_CAKS + ' mod archives at a time.');
    }
    const filesSeen = Number(raw && (raw.filesSeen || (raw.counts && raw.counts.candidates))) || (imported.length + rejected.length);

    return {
      folder,
      mode,
      filesSeen,
      imported,
      rejected,
      fixable: rejected.filter((entry) => entry.fixAvailable).length,
      limits: {
        maxCaks: MAX_CAKS,
        maxPackages: MAX_PACKAGES,
        truncated: extraSkipped > 0,
        extraSkipped
      },
      warnings,
      raw
    };
  }

  function remember(scan) {
    scans.set(scan.scanId, scan);
    while (scans.size > SCAN_CACHE_LIMIT) scans.delete(scans.keys().next().value);
    return scan;
  }

  function requireScan(scanId) {
    const scan = scans.get(String(scanId || ''));
    if (!scan) throw new Error(STALE_SCAN_MESSAGE);
    return scan;
  }

  function publicRow(row) {
    return {
      id: row.id,
      file: row.file,
      bytes: row.bytes,
      reasonCode: row.reasonCode,
      reason: row.reason,
      fixAvailable: row.fixAvailable,
      fixId: row.fixId,
      detail: row.detail
    };
  }

  function publicImported(row) {
    return {
      file: row.file,
      bytes: row.bytes,
      sha256: row.sha256,
      entryCount: row.entryCount,
      archiveKey: row.archiveKey
    };
  }

  function scanResponse(scan) {
    return {
      ok: true,
      scanId: scan.scanId,
      folder: scan.folder,
      mode: scan.mode,
      startedAt: scan.startedAt,
      finishedAt: scan.finishedAt,
      counts: {
        filesSeen: scan.filesSeen,
        imported: scan.imported.length,
        rejected: scan.rejected.length,
        fixable: scan.fixable
      },
      imported: scan.imported.slice(0, SCAN_IMPORTED_CAP).map(publicImported),
      rejected: scan.rejected.slice(0, SCAN_REJECTED_CAP).map(publicRow),
      limits: scan.limits,
      warnings: scan.warnings
    };
  }

  // -------------------------------------------------------------------------
  // Fixes
  // -------------------------------------------------------------------------

  function backupRoot(kind) {
    const preferred = kind === 'fixes' ? String(getBackupsRoot() || '') : '';
    const base = preferred || String(getRollbackRoot() || '');
    return base ? path.resolve(base) : '';
  }

  function fixWhy(row) {
    return row.why || DEFAULT_WHY;
  }

  function planRows(scan, rejectIds) {
    const wanted = Array.isArray(rejectIds) && rejectIds.length
      ? new Set(rejectIds.map((id) => String(id)))
      : null;
    const rows = scan.rejected.filter((row) => (wanted ? wanted.has(row.id) : true));
    const planned = [];
    const notPlanned = [];
    for (const row of rows) {
      if (row.fixAvailable && EXECUTABLE_FIXES.has(String(row.fixId))) {
        planned.push({
          rejectId: row.id,
          file: row.file,
          fixId: row.fixId,
          action: row.action || 'Rename the file',
          touchesDisk: true,
          reversible: true
        });
      } else if (row.fixAvailable) {
        // The classifier names a real repair (rebuild/rewrap from the authoring
        // folder) but it is not a file operation Aurora can do in this folder.
        planned.push({
          rejectId: row.id,
          file: row.file,
          fixId: row.fixId,
          action: row.action || 'Rebuild the archive from its authoring folder',
          touchesDisk: false,
          reversible: false
        });
      } else {
        notPlanned.push({ rejectId: row.id, file: row.file, why: fixWhy(row) });
      }
    }
    return { planned, notPlanned };
  }

  // -------------------------------------------------------------------------
  // Public surface (IPC contract 3.1 - 3.7)
  // -------------------------------------------------------------------------

  async function chooseFolder() {
    const result = await dialog.showOpenDialog({
      title: 'Choose the folder of CAK mods to import',
      properties: ['openDirectory']
    });
    if (!result || result.canceled || !Array.isArray(result.filePaths) || !result.filePaths.length) {
      return { ok: false, canceled: true };
    }
    return { ok: true, folder: result.filePaths[0] };
  }

  function scan(request) {
    const input = request || {};
    const rawFolder = String(input.folder || '').trim();
    if (!rawFolder) throw new Error('Choose the folder of CAK mods to import first.');
    const folder = path.resolve(rawFolder);
    if (!isDirectory(folder)) throw new Error('The folder no longer exists. Choose it again.');
    const mode = input.mode === 'replace' ? 'replace' : 'add';
    const startedAt = new Date().toISOString();
    const report = runScan(folder, mode);
    const finishedAt = new Date().toISOString();
    const scanId = newScanId();
    const normalized = normalizeScan(report, folder, mode);
    const record = remember({
      scanId,
      folder,
      mode,
      startedAt,
      finishedAt,
      filesSeen: normalized.filesSeen,
      imported: normalized.imported,
      rejected: normalized.rejected,
      fixable: normalized.fixable,
      limits: normalized.limits,
      warnings: normalized.warnings,
      report
    });
    log('cak-import: scanned ' + folder + ' — ' + record.imported.length + ' imported, ' + record.rejected.length + ' rejected');
    return scanResponse(record);
  }

  function rejects(request) {
    const input = request || {};
    const scan = requireScan(input.scanId);
    const total = scan.rejected.length;
    const offset = Math.max(0, Math.min(total, Number(input.offset) || 0));
    const requested = Number(input.limit) || REJECTS_PAGE_LIMIT;
    const limit = Math.max(1, Math.min(REJECTS_PAGE_MAX, requested));
    return {
      ok: true,
      scanId: scan.scanId,
      total,
      offset,
      limit,
      rejected: scan.rejected.slice(offset, offset + limit).map(publicRow)
    };
  }

  function planFixes(request) {
    const input = request || {};
    const scan = requireScan(input.scanId);
    const hostsPlanFixes = loadFixes();
    if (hostsPlanFixes && typeof hostsPlanFixes.planFixes === 'function') {
      const result = hostsPlanFixes.planFixes({
        scan: scan.report,
        rejectIds: Array.isArray(input.rejectIds) ? input.rejectIds.slice() : undefined,
        backupRoot: backupRoot('fixes'),
        log
      }) || {};
      return {
        ok: true,
        scanId: scan.scanId,
        planned: Array.isArray(result.planned) ? result.planned : [],
        notPlanned: Array.isArray(result.notPlanned) ? result.notPlanned : []
      };
    }
    // The shipped classifier exports classify() only. Same shapes, derived here,
    // and nothing is written because nothing in this folder can be repaired.
    const plan = planRows(scan, input.rejectIds);
    return { ok: true, scanId: scan.scanId, planned: plan.planned, notPlanned: plan.notPlanned };
  }

  function assertInsideFolder(scan, row) {
    if (!isInside(scan.folder, row.path)) throw new Error(OUTSIDE_FOLDER_MESSAGE);
  }

  function applyFixes(request) {
    const input = request || {};
    if (input.approve !== true) throw new Error('Applying fixes needs your confirmation.');
    if (isGameRunning()) throw new Error(GAME_RUNNING_MESSAGE);
    const scan = requireScan(input.scanId);
    const wanted = Array.isArray(input.rejectIds) && input.rejectIds.length
      ? new Set(input.rejectIds.map((id) => String(id)))
      : null;
    const targets = scan.rejected.filter((row) => (wanted ? wanted.has(row.id) : true));
    // Path guard first: no target outside the scanned folder is ever touched.
    targets.forEach((row) => assertInsideFolder(scan, row));

    const fixes = loadFixes();
    const executable = targets.filter((row) => row.fixAvailable && EXECUTABLE_FIXES.has(String(row.fixId)));
    if (fixes && typeof fixes.applyFixes === 'function') {
      if (!executable.length) throw new Error(NOTHING_FIXABLE_MESSAGE);
      const root = backupRoot('fixes');
      if (!root) throw new Error('No backup folder is configured, so nothing was changed.');
      // Back up every target before the engine's first write. Never a delete.
      const folder = path.join(root, 'import-fixes-' + stamp());
      fs.mkdirSync(folder, { recursive: true });
      const backups = new Map();
      for (const row of executable) {
        const copy = path.join(folder, path.basename(row.path));
        fs.copyFileSync(row.path, copy, fs.constants.COPYFILE_EXCL);
        backups.set(row.id, copy);
      }
      const result = fixes.applyFixes({
        scan: scan.report,
        rejectIds: executable.map((row) => row.id),
        backupRoot: folder,
        approve: true,
        log
      }) || {};
      const applied = (Array.isArray(result.applied) ? result.applied : []).map((item) => ({
        ...item,
        backup: item.backup || backups.get(item.rejectId) || ''
      }));
      const stillRejected = Array.isArray(result.stillRejected) ? result.stillRejected : [];
      return {
        ok: true,
        applied,
        stillRejected,
        rescanRecommended: true,
        rescanRan: false
      };
    }
    // No executable repair exists in this build. Say so instead of pretending.
    throw new Error(NOTHING_FIXABLE_MESSAGE);
  }

  function availablePackages(existing) {
    const names = new Set((existing && existing.packageOrder ? existing.packageOrder : []).map(String));
    const root = gameRoot();
    const soundRoot = root ? path.join(root, 'sound') : '';
    if (soundRoot && isDirectory(soundRoot)) {
      for (const entry of fs.readdirSync(soundRoot, { withFileTypes: true })) {
        if (!entry.isFile() || entry.isSymbolicLink()) continue;
        if (/^custom.*\.pck$/i.test(entry.name)) names.add(entry.name);
      }
    }
    return Array.from(names);
  }

  function collisionValidation(caks) {
    const summary = { collisions: 'scanned', sharedSdbConflicts: 0, unreadableEnabled: 0 };
    if (typeof scanCakCollisions !== 'function') {
      throw new Error('Cannot verify shared SDB uniqueness. Run the CAK scan and resolve unreadable archives before saving the mod manifest.');
    }
    const result = scanCakCollisions();
    const enabled = new Set(caks.map((name) => String(name).toLowerCase()));
    const report = result && result.report ? result.report : null;
    if (report) {
      summary.sharedSdbConflicts = (report.sdbCollisions || []).filter((entry) => (entry.providers || [])
        .map((provider) => String(provider.archive || '').toLowerCase())
        .filter((archive) => enabled.has(archive)).length > 1).length;
    }
    summary.unreadableEnabled = (result && Array.isArray(result.errors) ? result.errors : [])
      .filter((entry) => enabled.has(String(entry.archive || '').toLowerCase())).length;
    validateSharedSdbProviders(caks, result);
    return summary;
  }

  function commit(request) {
    const input = request || {};
    if (isGameRunning()) throw new Error(GAME_RUNNING_MESSAGE);
    const scan = requireScan(input.scanId);

    const importedNames = scan.imported.map((row) => row.file);
    const lookup = new Map(importedNames.map((name) => [name.toLowerCase(), name]));
    const requestedCaks = Array.isArray(input.cakOrder) && input.cakOrder.length
      ? input.cakOrder.slice()
      : importedNames.slice();
    const normalizedCaks = requestedCaks.map((name) => {
      const match = typeof name === 'string' ? lookup.get(name.toLowerCase()) : null;
      if (!match) throw new Error(NOT_IN_SCAN_MESSAGE);
      return match;
    });
    const caks = validateOrder(normalizedCaks, importedNames, MAX_CAKS, 'CAK');

    const existing = readImportedManifest();
    const requestedPackages = Array.isArray(input.packageOrder) ? input.packageOrder.slice() : (existing ? existing.packageOrder : []);
    const packages = validateOrder(requestedPackages, availablePackages(existing), MAX_PACKAGES, 'Package');

    const validation = collisionValidation(caks);

    const target = importedManifestPath();
    const data = Buffer.from(JSON.stringify({ version: MANIFEST_VERSION, cakOrder: caks, packageOrder: packages }, null, 2) + '\n', 'utf8');
    const dataSha256 = sha256Buffer(data);
    fs.mkdirSync(path.dirname(target), { recursive: true });

    const timestamp = new Date().toISOString();
    let backup = '';
    let previousSha256 = '';
    if (fs.existsSync(target)) {
      const stat = fs.lstatSync(target);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('The existing imported manifest is not a regular file.');
      const root = String(getRollbackRoot() || '');
      if (!root) throw new Error('No rollback folder is configured, so the existing imported manifest was not replaced.');
      const folder = path.join(root, timestamp.replace(/[:.]/g, '-'));
      fs.mkdirSync(folder, { recursive: true });
      backup = path.join(folder, MANIFEST_IMPORTED);
      fs.copyFileSync(target, backup, fs.constants.COPYFILE_EXCL);
      previousSha256 = sha256File(backup);
    }

    // BOM-free bytes, written to a temporary sibling and renamed into place.
    const temporary = target + '.aurora-' + process.pid + '-' + Date.now() + '.tmp';
    fs.writeFileSync(temporary, data, { encoding: 'utf8', flag: 'wx' });
    try {
      if (fs.existsSync(target)) fs.unlinkSync(target);
      fs.renameSync(temporary, target);
    } catch (error) {
      if (backup && !fs.existsSync(target)) fs.copyFileSync(backup, target);
      throw error;
    }

    const installedSha256 = sha256File(target);
    if (installedSha256 !== dataSha256) throw new Error('The imported manifest did not read back as written, so the change was not accepted.');

    let operationId = '';
    const journal = getJournal();
    if (journal && typeof journal.record === 'function') {
      const operation = journal.record({
        operation: 'write-imported-manifest',
        timestamp,
        target,
        backup,
        previousSha256,
        installedSha256,
        caks: caks.length,
        packages: packages.length,
        result: 'verified'
      });
      operationId = operation && operation.id ? operation.id : '';
    }

    return {
      ok: true,
      importedManifest: target,
      sha256: installedSha256,
      caks: caks.length,
      packages: packages.length,
      skippedRejected: scan.rejected.length,
      operationId,
      validation
    };
  }

  function discard(request) {
    const input = request || {};
    const scanId = String(input.scanId || '');
    if (!scans.has(scanId)) throw new Error(STALE_SCAN_MESSAGE);
    scans.delete(scanId);
    return { ok: true, discarded: true };
  }

  // Exposed for tests and for the smoke harness; not an IPC channel.
  function scanCount() {
    return scans.size;
  }

  return {
    chooseFolder,
    scan,
    rejects,
    planFixes,
    applyFixes,
    commit,
    discard,
    scanCount
  };
}

module.exports = {
  createCakImportService,
  MAX_CAKS,
  MAX_PACKAGES,
  MANIFEST_IMPORTED,
  GAME_RUNNING_MESSAGE,
  STALE_SCAN_MESSAGE,
  OUTSIDE_FOLDER_MESSAGE,
  NOT_IN_SCAN_MESSAGE,
  NOTHING_FIXABLE_MESSAGE,
  REASONS
};
