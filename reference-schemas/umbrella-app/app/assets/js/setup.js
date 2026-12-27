(function () {
  'use strict';

  function desktop() { return window.WWE2K26Desktop || null; }
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  var PREFS_KEY = 'aurora_forge_preferences';
  var defaults = {
    defaultSize: '2048',
    helpLevel: 'beginner',
    confirmFileActions: true,
    rememberSection: true
  };

  function byId(id) { return document.getElementById(id); }
  function status(message) {
    var el = byId('setupStatus');
    if (!el) return;
    el.textContent = message || '';
    if (message) setTimeout(function () { if (el.textContent === message) el.textContent = ''; }, 3500);
  }
  function readPreferences() {
    try {
      return Object.assign({}, defaults, JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'));
    } catch (_error) {
      return Object.assign({}, defaults);
    }
  }
  function applyPreferences() {
    var preferences = readPreferences();
    if (byId('setupDefaultSize')) byId('setupDefaultSize').value = preferences.defaultSize;
    if (byId('setupHelpLevel')) byId('setupHelpLevel').value = preferences.helpLevel;
    if (byId('setupConfirmFileActions')) byId('setupConfirmFileActions').checked = Boolean(preferences.confirmFileActions);
    if (byId('setupRememberSection')) byId('setupRememberSection').checked = Boolean(preferences.rememberSection);
  }
  function collectPreferences() {
    return {
      defaultSize: byId('setupDefaultSize') ? byId('setupDefaultSize').value : defaults.defaultSize,
      helpLevel: byId('setupHelpLevel') ? byId('setupHelpLevel').value : defaults.helpLevel,
      confirmFileActions: byId('setupConfirmFileActions') ? byId('setupConfirmFileActions').checked : defaults.confirmFileActions,
      rememberSection: byId('setupRememberSection') ? byId('setupRememberSection').checked : defaults.rememberSection
    };
  }
  function saveSetupPreferences() {
    localStorage.setItem(PREFS_KEY, JSON.stringify(collectPreferences()));
    status('Preferences saved.');
    loadSetupInfo();
  }
  function resetSetupPreferences() {
    localStorage.setItem(PREFS_KEY, JSON.stringify(defaults));
    applyPreferences();
    status('Preferences reset.');
    loadSetupInfo();
  }
  async function loadSetupInfo() {
    var el = byId('setupAppInfo');
    if (!el) return;
    var preferences = readPreferences();
    var lines = [
      'Default texture size: ' + preferences.defaultSize + ' × ' + preferences.defaultSize,
      'Help style: ' + (preferences.helpLevel === 'advanced' ? 'Advanced reference first' : 'Simple step-by-step help'),
      'File-action reminders: ' + (preferences.confirmFileActions ? 'On' : 'Off')
    ];
    if (!window.WWE2K26Desktop) {
      lines.push('', 'Open the portable AuroraForge app to choose and check local folders.');
      el.textContent = lines.join('\n');
      return;
    }
    try {
      var info = await window.WWE2K26Desktop.getAppInfo();
      lines.push(
        '',
        'Mods folder: ' + info.defaultProjectsPath,
        'Exports folder: ' + info.defaultExportsPath,
        '',
        'Use Check Everything above to refresh saved program and folder locations.'
      );
      el.textContent = lines.join('\n');
    } catch (error) {
      lines.push('', 'Could not read folder locations: ' + error.message);
      el.textContent = lines.join('\n');
    }
  }
  // ---- Mod CAKs: enable or disable without hand-editing the manifest ----
  function modCaksSay(message, isError) {
    var el = byId('modCaksStatus');
    if (!el) return;
    el.textContent = message || '';
    el.classList.toggle('error-status', Boolean(isError));
  }
  // Files supplied by more than one enabled CAK are refused at save time, so show them
  // before the save: the same rule the loaders enforce at load time.
  var modCakConflicts = [];
  function conflictPeers(name) {
    var lower = String(name).toLowerCase();
    var peers = [];
    modCakConflicts.forEach(function (entry) {
      var mine = entry.providers.some(function (provider) { return String(provider).toLowerCase() === lower; });
      if (!mine) return;
      entry.providers.forEach(function (provider) {
        if (String(provider).toLowerCase() !== lower && peers.indexOf(provider) < 0) peers.push(provider);
      });
    });
    return peers;
  }

  async function loadModCaks() {
    var list = byId('modCaksList');
    var pathLabel = byId('modCaksPath');
    var save = byId('modCaksSave');
    if (!list) return;
    if (!desktop() || !desktop().getModManifest) {
      list.innerHTML = '<div class="validation-result missing"><strong>The desktop bridge is unavailable.</strong><span>Run the installed app rather than the page on its own.</span></div>';
      return;
    }
    try {
      var manifest = await desktop().getModManifest();
      if (pathLabel) pathLabel.textContent = (manifest.mods || 'mods folder unknown') + '  ·  ' + (manifest.manifest || 'no manifest yet');
      var caks = Array.isArray(manifest.caks) ? manifest.caks : [];
      if (!caks.length) {
        list.innerHTML = '<div class="validation-result neutral"><strong>No .cak files found.</strong><span>' + escapeHtml(manifest.mods || 'mods folder unknown') + '</span></div>';
        if (save) save.disabled = true;
        modCaksSay('Read ' + (manifest.mods || 'the mods folder') + ' — no .cak files there.');
        return;
      }
      modCakConflicts = [];
      try {
        if (desktop().getCakCollisionReport) {
          var report = await desktop().getCakCollisionReport();
          if (report && Array.isArray(report.collisions)) {
            modCakConflicts = report.collisions
              .map(function (entry) {
                return {
                  path: entry.virtualPath,
                  providers: (entry.providers || []).map(function (provider) { return provider.archive; })
                };
              })
              .filter(function (entry) { return entry.providers.length > 1; });
          }
        }
      } catch (_conflictError) { modCakConflicts = []; }
      list.innerHTML = caks.map(function (cak) {
        var peers = conflictPeers(cak.name);
        var detail = peers.length
          ? '<span style="color:#f0b132">shares a file with ' + escapeHtml(peers.slice(0, 3).join(', ')) + (peers.length > 3 ? ' and ' + (peers.length - 3) + ' more' : '') + '</span>'
          : '<span>' + (cak.enabled ? 'loads' : 'not mounted') + '</span>';
        return '<label class="validation-result ready" style="display:flex;gap:10px;align-items:flex-start;cursor:pointer">' +
          '<input type="checkbox" data-cak="' + escapeHtml(cak.name) + '"' + (cak.enabled ? ' checked' : '') + '>' +
          '<span><strong>' + escapeHtml(cak.name) + '</strong>' + detail + '</span></label>';
      }).join('');
      var resolveButton = byId('modCaksResolve');
      if (resolveButton) {
        var clashes = 0;
        modCakConflicts.forEach(function (entry) {
          var ticked = entry.providers.filter(function (name) {
            var box = list.querySelector('input[data-cak="' + name.replace(/"/g, '') + '"]');
            return box && box.checked;
          });
          if (ticked.length > 1) clashes += 1;
        });
        resolveButton.disabled = clashes === 0;
      }
      if (save) save.disabled = false;
      modCaksSay(caks.filter(function (cak) { return cak.enabled; }).length + ' of ' + caks.length + ' enabled.');
    } catch (error) {
      list.innerHTML = '<div class="validation-result missing"><strong>Could not read the manifest.</strong><span>' + escapeHtml(error.message) + '</span></div>';
      if (save) save.disabled = true;
      modCaksSay('Could not read the mods folder: ' + error.message, true);
    }
  }
  function resolveDuplicateCaks() {
    var list = byId('modCaksList');
    if (!list) return;
    var unticked = [];
    modCakConflicts.forEach(function (entry) {
      var boxes = entry.providers
        .map(function (name) { return list.querySelector('input[data-cak="' + name.replace(/"/g, '') + '"]'); })
        .filter(function (box) { return box && box.checked; });
      boxes.slice(1).forEach(function (box) {
        box.checked = false;
        unticked.push(box.getAttribute('data-cak'));
      });
    });
    if (!unticked.length) {
      modCaksSay('No file is supplied by two enabled CAKs, so there is nothing to resolve.');
      return;
    }
    modCaksSay('Un-ticked ' + unticked.length + ' duplicate(s): ' + unticked.join(', ') + '. Press Save enabled mods.');
    var resolveButton = byId('modCaksResolve');
    if (resolveButton) resolveButton.disabled = true;
  }

  async function saveModCaks() {
    var list = byId('modCaksList');
    if (!list) return;
    if (!desktop() || !desktop().saveModManifest) {
      modCaksSay('The desktop bridge is unavailable, so the manifest was not written.', true);
      return;
    }
    var enabled = Array.prototype.slice.call(list.querySelectorAll('input[data-cak]'))
      .filter(function (box) { return box.checked; })
      .map(function (box) { return box.getAttribute('data-cak'); });
    modCaksSay('Saving the manifest…');
    try {
      var current = await desktop().getModManifest();
      var packages = (current.packages || []).filter(function (item) { return item.enabled; }).map(function (item) { return item.name; });
      var result = await desktop().saveModManifest({ cakOrder: enabled, packageOrder: packages });
      modCaksSay('Saved. ' + enabled.length + ' CAK(s) will load.');
      await loadModCaks();
      if (result && result.cakIndex && result.cakIndex.ok === false) modCaksSay('Manifest saved, but the loader index was not written: ' + result.cakIndex.reason, true);
    } catch (error) {
      modCaksSay('Could not save: ' + error.message, true);
      if (/Manifest refused/.test(String(error.message))) {
        var resolveAfter = byId('modCaksResolve');
        if (resolveAfter) resolveAfter.disabled = false;
      }
    }
  }

  // ---- Imports: scan a folder of CAKs and import the ones ticked ----
  var importState = { folder: '', scanId: '' };
  function importSay(message, isError) {
    var el = byId('importStatus');
    if (!el) return;
    el.textContent = message || '';
    el.classList.toggle('error-status', Boolean(isError));
  }
  async function chooseImportFolder() {
    if (!desktop() || !desktop().cakImport) return;
    var picked = await desktop().cakImport.chooseFolder();
    if (!picked || !picked.ok || !picked.folder) return;
    importState.folder = picked.folder;
    importState.scanId = '';
    var label = byId('importFolderPath');
    if (label) label.textContent = picked.folder;
    var scan = byId('importScan');
    if (scan) scan.disabled = false;
    var commit = byId('importCommit');
    if (commit) commit.disabled = true;
    importSay('Folder chosen. Press Scan folder.');
  }
  async function autoSelectImportFolder() {
    if (!desktop() || !desktop().cakImport || !desktop().cakImport.defaultFolder) return;
    try {
      var result = await desktop().cakImport.defaultFolder();
      if (!result || !result.ok || !result.folder) {
        var reasonEl = byId('importFolderPath');
        if (reasonEl && result && result.reason) reasonEl.textContent = result.reason;
        return;
      }
      importState.folder = result.folder;
      var label = byId('importFolderPath');
      if (label) label.textContent = result.folder;
      var scan = byId('importScan');
      if (scan) scan.disabled = false;
      importSay('Imports folder selected. Add your old CAKs, then press Scan folder.');
    } catch (_error) { /* the Choose imports folder button remains available */ }
  }
  async function scanImportFolder() {
    if (!desktop() || !desktop().cakImport || !importState.folder) return;
    var list = byId('importList');
    importSay('Scanning…');
    try {
      var result = await desktop().cakImport.scan({ folder: importState.folder, mode: 'add' });
      importState.scanId = result.scanId || '';
      var imported = Array.isArray(result.imported) ? result.imported : [];
      var counts = result.counts || {};
      if (!imported.length) {
        list.innerHTML = '<div class="validation-result neutral"><strong>No CAKs Aurora can import in that folder.</strong><span>' +
          escapeHtml((counts.rejected || 0) + ' rejected') + '</span></div>';
        var commitNone = byId('importCommit');
        if (commitNone) commitNone.disabled = true;
        importSay('Nothing importable.');
        return;
      }
      list.innerHTML = imported.map(function (row) {
        var name = row.file || row.name || '';
        return '<label class="validation-result ready" style="display:flex;gap:10px;align-items:center;cursor:pointer">' +
          '<input type="checkbox" data-import="' + escapeHtml(name) + '" checked>' +
          '<span><strong>' + escapeHtml(name) + '</strong></span></label>';
      }).join('');
      var commit = byId('importCommit');
      if (commit) commit.disabled = false;
      importSay(imported.length + ' importable, ' + (counts.rejected || 0) + ' rejected.');
    } catch (error) {
      list.innerHTML = '<div class="validation-result missing"><strong>Scan failed.</strong><span>' + escapeHtml(error.message) + '</span></div>';
      importSay('Scan failed: ' + error.message, true);
    }
  }
  async function commitImport() {
    var list = byId('importList');
    if (!list || !desktop() || !desktop().cakImport || !importState.scanId) return;
    var chosen = Array.prototype.slice.call(list.querySelectorAll('input[data-import]'))
      .filter(function (box) { return box.checked; })
      .map(function (box) { return box.getAttribute('data-import'); });
    if (!chosen.length) {
      importSay('Tick at least one CAK to import.', true);
      return;
    }
    importSay('Importing ' + chosen.length + ' CAK(s)…');
    try {
      var result = await desktop().cakImport.commit({ scanId: importState.scanId, cakOrder: chosen });
      importSay('Imported ' + chosen.length + ' CAK(s). The mod list above is refreshing.');
      await loadModCaks();
      if (result && result.ok === false) importSay('Import reported a problem: ' + (result.reason || 'unknown'), true);
    } catch (error) {
      importSay('Import failed: ' + error.message, true);
    }
  }

  // ---- Mods folder, restore points, folder check ----
  function modsApi() {
    return window.WWE2K26Desktop && window.WWE2K26Desktop.mods;
  }
  function modsSay(message) {
    var el = byId('modsStatus');
    if (!el) return;
    el.textContent = message || '';
    if (message) setTimeout(function () { if (el.textContent === message) el.textContent = ''; }, 6000);
  }
  function formatBytes(value) {
    var size = Number(value) || 0;
    if (size < 1024) return size + ' B';
    if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB';
    if (size < 1024 * 1024 * 1024) return (size / (1024 * 1024)).toFixed(1) + ' MB';
    return (size / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  }
  function resultRow(tone, title, detail, action) {
    var row = document.createElement('div');
    row.className = 'validation-result ' + (tone || 'neutral');
    var strong = document.createElement('strong');
    strong.textContent = title;
    row.appendChild(strong);
    if (detail) {
      var span = document.createElement('span');
      span.textContent = detail;
      row.appendChild(span);
    }
    if (action) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'ai-btn secondary';
      button.textContent = action.label;
      button.addEventListener('click', action.run);
      row.appendChild(button);
    }
    return row;
  }
  async function refreshModsFolder() {
    var el = byId('modsFolderState');
    if (!el) return;
    var api = modsApi();
    if (!api) {
      el.textContent = 'Open the desktop app to choose and check your mods folder.';
      return;
    }
    try {
      var response = await api.state();
      var state = response.state;
      if (!state.configured) {
        el.textContent = 'No mods folder chosen yet. Suggested: ' + state.defaultRoot;
      } else if (!state.exists) {
        el.textContent = 'Missing: ' + state.modsGoHere + ' — choose it again.';
      } else {
        el.textContent = state.modsGoHere + ' · ' + state.files + ' file(s), ' + state.caks + ' CAK mod(s)';
      }
      await refreshBackups();
    } catch (error) {
      el.textContent = 'Could not read the mods folder: ' + error.message;
    }
  }
  async function createModsFolder() {
    var api = modsApi();
    if (!api) return;
    try {
      var response = await api.create();
      modsSay('Created your mods folder at ' + response.state.modsGoHere + '.');
      await refreshModsFolder();
    } catch (error) {
      modsSay('Could not create the mods folder: ' + error.message);
    }
  }

  async function chooseModsFolder() {    var api = modsApi();
    if (!api) return;
    try {
      var response = await api.choose();
      if (!response || response.canceled) return;
      modsSay('Using ' + response.state.modsGoHere + ' as your mods folder.');
      await refreshModsFolder();
    } catch (error) {
      modsSay('Could not use that folder: ' + error.message);
    }
  }
  async function openModsFolder() {
    var api = modsApi();
    if (!api) return;
    try {
      var response = await api.openFolder();
      if (response && response.error) modsSay(response.error);
    } catch (error) {
      modsSay('Choose your mods folder first.');
    }
  }
  async function backupModsNow() {
    var api = modsApi();
    if (!api) return;
    modsSay('Saving a restore point…');
    try {
      var response = await api.backupNow();
      modsSay('Restore point saved (' + response.snapshot.totals.files + ' file(s), ' + formatBytes(response.snapshot.totals.bytes) + ').');
      await refreshModsFolder();
    } catch (error) {
      modsSay('Could not save a restore point: ' + error.message);
    }
  }
  async function restoreBackup(id) {
    var api = modsApi();
    if (!api) return;
    var confirmed = window.confirm('Restore this point? Your current files are copied first, so you can undo the restore.');
    if (!confirmed) return;
    modsSay('Restoring…');
    try {
      var response = await api.restore(id);
      var result = response.result;
      var note = result.restored + ' file(s) restored';
      if (result.untracked.length) note += ', ' + result.untracked.length + ' newer file(s) kept';
      modsSay(note + '. Your previous state was saved as a restore point.');
      await refreshModsFolder();
    } catch (error) {
      modsSay('Restore failed: ' + error.message);
    }
  }
  async function refreshBackups() {
    var list = byId('modsBackupList');
    if (!list) return;
    var api = modsApi();
    if (!api) return;
    var response = await api.backups(10);
    var backups = response.backups || [];
    list.textContent = '';
    if (!backups.length) {
      list.appendChild(resultRow('neutral', 'No restore points yet.', 'They are created automatically when your folder changes.'));
      return;
    }
    backups.forEach(function (backup) {
      var when = backup.createdAt ? new Date(backup.createdAt).toLocaleString() : backup.id;
      var label = backup.reason === 'automatic' ? 'Automatic' : (backup.reason === 'before-restore' ? 'Before a restore' : (backup.reason === 'manual' ? 'Manual' : backup.reason));
      list.appendChild(resultRow('neutral', when + ' · ' + label,
        backup.files + ' file(s), ' + formatBytes(backup.bytes),
        { label: 'Restore', run: function () { restoreBackup(backup.id); } }));
    });
  }
  async function verifyMods() {
    var box = byId('modsVerifyResult');
    if (!box) return;
    var api = modsApi();
    if (!api) return;
    box.textContent = '';
    box.appendChild(resultRow('neutral', 'Checking every CAK…', ''));
    try {
      var response = await api.verify();
      var report = response.report;
      box.textContent = '';
      if (!report.totals.caks) {
        box.appendChild(resultRow('neutral', 'No CAK mods found.',
          report.totals.otherFiles + ' other file(s) in the folder. Put your .cak mods there, then check again.'));
        return;
      }
      box.appendChild(resultRow(report.ok ? 'pass' : 'fail',
        report.totals.valid + ' of ' + report.totals.caks + ' CAK mod(s) look good.',
        report.ok ? 'Every mod opened with the Aurora reader.' : 'Problems are listed below.'));
      report.items.forEach(function (item) {
        if (item.status === 'valid') return;
        box.appendChild(resultRow('fail', item.name + ' — ' + item.status, item.message || ''));
      });
      report.conflicts.forEach(function (conflict) {
        box.appendChild(resultRow('fail', 'Duplicate: ' + conflict.name, conflict.files.join('  ·  ')));
      });
    } catch (error) {
      box.textContent = '';
      box.appendChild(resultRow('fail', 'Could not check the folder.', error.message));
    }
  }

  window.saveSetupPreferences = saveSetupPreferences;
  window.resetSetupPreferences = resetSetupPreferences;
  window.AuroraForgePreferences = { read: readPreferences };

  document.addEventListener('DOMContentLoaded', function () {
    var handlers = {
      setupCheckAuroraLoader: window.checkAuroraLoaderSetup,
      setupInstallLoaders: window.installAuroraLoaderSetup,
      setupOpenProjects: window.openDefaultProjectsFolder,
      setupOpenExports: window.openDefaultExportsFolder,
      setupSavePreferences: saveSetupPreferences,
      setupResetPreferences: resetSetupPreferences,
      modsChooseFolder: chooseModsFolder,
      modsCreateFolder: createModsFolder,
      modsOpenFolder: openModsFolder,
      modsBackupNow: backupModsNow,
      modsVerify: verifyMods,
      modCaksRefresh: loadModCaks,
      modCaksSave: saveModCaks,
      modCaksResolve: resolveDuplicateCaks,
      importChooseFolder: chooseImportFolder,
      importScan: scanImportFolder,
      importCommit: commitImport
    };
    Object.keys(handlers).forEach(function (id) {
      var button = byId(id);
      if (button && typeof handlers[id] === 'function') button.addEventListener('click', handlers[id]);
    });
    var loaderGame = byId('setupLoaderGame');
    if (loaderGame) {
      loaderGame.addEventListener('change', function () {
        var report = byId('auroraLoaderReport');
        if (report) report.innerHTML = '<div class="validation-result neutral"><strong>Not checked yet.</strong><span>Press Check Loader Files for the selected game.</span></div>';
      });
    }
    applyPreferences();
    loadSetupInfo();
    refreshModsFolder();
    loadModCaks();
    autoSelectImportFolder();
  });
})();
