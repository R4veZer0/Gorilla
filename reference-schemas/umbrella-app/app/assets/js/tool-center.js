(function () {
  'use strict';

  var storageOrder = ['projectsFolder', 'exportsFolder', 'modsFolder', 'backupFolder'];
  var gameOrder = ['gameFolder', 'game25Folder'];
  var externalOrder = ['blender', 'imageEditor', 'audioEditor', 'videoTool'];
  var labels = {
    projectsFolder: 'Projects folder',
    exportsFolder: 'Exports folder',
    modsFolder: 'Mod workspace folder',
    backupFolder: 'Backup folder',
    gameFolder: 'WWE 2K26 game folder',
    game25Folder: 'WWE 2K25 game folder',
    blender: 'Blender',
    imageEditor: 'Image editor',
    audioEditor: 'Audio editor',
    videoTool: 'Video/BK2 tool'
  };
  var descriptions = {
    projectsFolder: 'Main folder for project files, references, notes, screenshots, and working assets.',
    exportsFolder: 'Main folder for final handoff packs and completed exports.',
    gameFolder: 'Used for read-only game and Aurora loader presence checks.',
    game25Folder: 'WWE 2K25 game folder, used for the free 2K25 loader and CAK mods.',
    blender: 'Mesh, UV, material-slot, hierarchy, and weight work through your supported addon workflow.',
    imageEditor: 'Photoshop, GIMP, Krita, or another editor used for PNG and texture work.',
    audioEditor: 'Audio editor used to prepare entrance-music files for your current workflow.',
    videoTool: 'Entrance-video or BK2 helper used by your current workflow.',
    modsFolder: 'Working staging folder for extracted originals, modified copies, and bake input.',
    backupFolder: 'Separate backup location for untouched originals, save backups, and known-good builds.'
  };

  function byId(id) { return document.getElementById(id); }
  function desktop() { return window.WWE2K26Desktop; }
  function status(message, isError) {
    var el = byId('toolCenterStatus');
    if (!el) return;
    el.textContent = message || '';
    el.classList.toggle('error-status', Boolean(isError));
  }
  function escapeHtml(value) {
    return String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  function renderGroup(containerId, ids, config) {
    var grid = byId(containerId);
    if (!grid) return;
    grid.innerHTML = ids.map(function (id) {
      var item = config[id] || { id: id, label: labels[id] || id, kind: 'file', path: '', exists: false };
      var state = !item.path ? 'Not configured' : (item.exists ? 'Ready' : 'Path missing');
      var stateClass = !item.path ? 'neutral' : (item.exists ? 'ready' : 'missing');
      return '<article class="tool-config-card" data-tool-id="' + id + '">' +
        '<div class="tool-config-head"><div><strong>' + escapeHtml(item.label) + '</strong><small>' + escapeHtml(descriptions[id]) + '</small></div>' +
        '<span class="tool-state ' + stateClass + '">' + state + '</span></div>' +
        '<div class="tool-path" title="' + escapeHtml(item.path) + '">' + escapeHtml(item.path || 'Choose a local path') + '</div>' +
        '<div class="ai-actions compact-actions">' +
        '<button class="ai-btn secondary" type="button" data-action="choose">Choose</button>' +
        '<button class="ai-btn secondary" type="button" data-action="open"' + (item.exists ? '' : ' disabled') + '>Open</button>' +
        '<button class="ai-btn ghost" type="button" data-action="clear"' + (item.path ? '' : ' disabled') + '>Clear</button>' +
        '</div></article>';
    }).join('');

    grid.querySelectorAll('.tool-config-card').forEach(function (card) {
      var id = card.dataset.toolId;
      card.querySelector('[data-action="choose"]').addEventListener('click', function () { choose(id); });
      card.querySelector('[data-action="open"]').addEventListener('click', function () { openTool(id); });
      card.querySelector('[data-action="clear"]').addEventListener('click', function () { clearTool(id); });
    });
  }
  function render(config) {
    renderGroup('storageLocationGrid', storageOrder, config);
    renderGroup('gameLocationGrid', gameOrder, config);
    renderGroup('externalToolGrid', externalOrder, config);
    renderGroup('toolGrid', storageOrder.concat(gameOrder, externalOrder), config);
  }

  async function refresh() {
    if (!desktop() || !desktop().getToolConfig) {
      status('Native desktop helpers are unavailable. Run the portable AuroraForge app.', true);
      render({});
      return;
    }
    try {
      render(await desktop().getToolConfig());
      status('Saved locations checked.');
    } catch (error) {
      status('Could not load tool paths: ' + error.message, true);
    }
  }

  async function choose(id) {
    try {
      var result = await desktop().chooseToolPath(id);
      if (result && result.ok) {
        status('Path saved for ' + result.tool.label + '.');
        await refresh();
      }
    } catch (error) {
      status('Could not save path: ' + error.message, true);
    }
  }

  async function openTool(id) {
    try {
      var result = await desktop().openConfiguredTool(id);
      status(result && result.ok ? 'Opened configured tool or folder.' : 'Could not open: ' + (result.error || 'unknown error'), !(result && result.ok));
    } catch (error) {
      status('Could not open configured path: ' + error.message, true);
    }
  }

  async function clearTool(id) {
    try {
      await desktop().clearToolPath(id);
      status('Saved path cleared.');
      await refresh();
    } catch (error) {
      status('Could not clear path: ' + error.message, true);
    }
  }

  function selectedLoaderGame() {
    var select = byId('setupLoaderGame');
    return select && select.value ? select.value : 'wwe2k26';
  }

  async function checkAuroraLoader() {
    var report = byId('auroraLoaderReport');
    if (!desktop() || !desktop().loaderStatus) {
      report.innerHTML = '<div class="validation-result missing"><strong>Desktop bridge unavailable.</strong><span>Run the portable app.</span></div>';
      return;
    }
    try {
      var result = await desktop().loaderStatus(selectedLoaderGame());
      var label = result.gameLabel || 'WWE 2K26';
      if (!result.ok) {
        report.innerHTML = '<div class="validation-result missing"><strong>' + escapeHtml(label) + ' loader not checked.</strong><span>' + escapeHtml(result.reason || 'Choose the game folder in Setup.') + '</span></div>';
        return;
      }
      report.innerHTML = '<div class="validation-summary ' + (result.installed ? 'ready' : 'attention') + '"><strong>Loader ' +
        escapeHtml(result.loaderVersion) + ' · ' + (result.installed ? 'installed and current' : 'not fully installed') + '</strong><span>' +
        escapeHtml(result.gameFolder) + '</span></div>' +
        (result.files || []).map(function (file) {
          var state = file.state === 'current' ? 'ready' : 'missing';
          return '<div class="validation-result ' + state + '"><strong>' + escapeHtml(file.state) + ': ' + escapeHtml(file.relativePath) +
            '</strong><span>' + escapeHtml(file.installed ? file.installed : 'not on disk') + '</span></div>';
        }).join('');
    } catch (error) {
      report.innerHTML = '<div class="validation-result missing"><strong>Check failed.</strong><span>' + escapeHtml(error.message) + '</span></div>';
    }
  }

  async function installAuroraLoader() {
    var report = byId('auroraLoaderReport');
    if (!desktop() || !desktop().installLoaders) {
      report.innerHTML = '<div class="validation-result missing"><strong>Desktop bridge unavailable.</strong><span>Run the portable app.</span></div>';
      return;
    }
    report.innerHTML = '<div class="validation-result neutral"><strong>Installing the loader…</strong><span>The game must be closed. Existing loader files are backed up.</span></div>';
    try {
      var result = await desktop().installLoaders(selectedLoaderGame());
      report.innerHTML = '<div class="validation-summary ready"><strong>Loader ' + escapeHtml(result.loaderVersion) + ' installed and verified.</strong><span>' +
        escapeHtml(result.gameFolder) + '</span></div>' +
        (result.installed || []).map(function (file) {
          return '<div class="validation-result ready"><strong>Installed: ' + escapeHtml(file.relativePath) + '</strong><span>' + escapeHtml(file.sha256) + '</span></div>';
        }).join('') +
        '<div class="validation-result neutral"><strong>Next</strong><span>Launch WWE 2K26 from Steam. Loader messages go to ' + escapeHtml(result.logPath) + '. If DDR asks, mods are mounted by the CAK Mod Loader plugin.</span></div>' +
        ((result.backups || []).length ? '<div class="validation-result neutral"><strong>Previous files backed up</strong><span>' + escapeHtml(result.backups.join('; ')) + '</span></div>' : '');
    } catch (error) {
      report.innerHTML = '<div class="validation-result missing"><strong>Loader install failed.</strong><span>' + escapeHtml(error.message) + '</span></div>';
    }
  }

  window.installAuroraLoaderSetup = installAuroraLoader;

  async function checkRuntimeSignatures() {
    var report = byId('auroraLoaderReport');
    if (!desktop() || !desktop().runtimeSignatureSurvey) {
      report.innerHTML = '<div class="validation-result missing"><strong>Desktop bridge unavailable.</strong><span>Run the portable app.</span></div>';
      return;
    }
    report.innerHTML = '<div class="validation-result neutral"><strong>Verifying runtime signatures…</strong><span>Hashing the installed executable. This can take a few seconds.</span></div>';
    try {
      var result = await desktop().runtimeSignatureSurvey();
      if (!result || !result.ok) {
        report.innerHTML = '<div class="validation-result missing"><strong>Could not verify.</strong><span>' + escapeHtml((result && result.error) || 'Unknown error') + '</span></div>';
        return;
      }
      var survey = result.report;
      var stateFor = { resolved: 'ready', blocked: 'missing', unresolved: 'neutral' };
      report.innerHTML = '<div class="validation-summary ' + (survey.verdict === 'ok' ? 'ready' : 'attention') + '"><strong>' +
        escapeHtml(survey.build.known ? ('Build ' + survey.build.name) : 'Unrecognized build') + '</strong><span>' +
        escapeHtml(survey.sha256) + '</span></div>' +
        '<div class="validation-result neutral"><strong>' + survey.summary.resolved + ' resolved · ' + survey.summary.blocked + ' blocked · ' + survey.summary.unresolved + ' unresolved</strong><span>' + escapeHtml(survey.verdict) + '</span></div>' +
        survey.capabilities.map(function (capability) {
          var detail = capability.status === 'blocked' && capability.failedAnchors.length
            ? capability.failedAnchors.map(function (anchor) { return anchor.reason; }).join('; ')
            : (capability.anchors.length + ' anchor(s) verified');
          return '<div class="validation-result ' + (stateFor[capability.status] || 'neutral') + '"><strong>' +
            escapeHtml(capability.title) + ' — ' + escapeHtml(capability.status) + '</strong><span>' + escapeHtml(detail) + '</span></div>';
        }).join('');
    } catch (error) {
      report.innerHTML = '<div class="validation-result missing"><strong>Check failed.</strong><span>' + escapeHtml(error.message) + '</span></div>';
    }
  }

  window.refreshToolCenter = refresh;
  window.checkAuroraLoaderSetup = checkAuroraLoader;
  window.checkRuntimeSignaturesSetup = checkRuntimeSignatures;
  document.addEventListener('DOMContentLoaded', refresh);
})();
