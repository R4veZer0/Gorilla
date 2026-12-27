import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import {
  discoverSteamAndGame,
  findLargestGameExe,
  isValidWWE2K26GameDir,
  readGorillaPathsConfig,
  writeGorillaPathsConfig,
} from './services/steamDiscovery';
import {
  checkSystemPrerequisites,
  quarantineConflictingLoaders,
  rollbackRemoveLoader,
} from './services/systemRequirementsService';
import { resolveBundledResource } from './services/appPaths';
import {
  cleanupLegacyFirewallRules,
  disableFullOfflineProtection,
  enableFullOfflineProtection,
  getOfflineProtectionStatus,
  launchGameViaSteamProtocol,
  setupFirewallTasksElevated,
} from './services/offlineGuard';
import {
  getHookState,
  mergeHookIntoDiscovery,
  startHookWatcher,
  stopHookWatcher,
  waitForLiveHook,
} from './services/processHook';
import {
  copyResourceSyncCacheToBackups,
  createSaveBackup,
  getSaveGuardMeta,
  isProcessRunning,
  listBackups,
  restoreSaveBackup,
  togglePinBackup,
  verifyBackupIntegrity,
} from './services/saveGuard';
import { detect7ZipExe, scanModInput } from './services/modCompatibilityScanner';
import { buildStockPathIndex, getStockIndexStatus } from './services/stockPathIndex';
import {
  disableStagedMod,
  enableStagedMod,
  listStagedMods,
  removeStagedMod,
  stripAndStageMod,
} from './services/modStagingService';
import {
  bisectDisableMods,
  checkLastLaunchResult,
  startTestSnapshot,
} from './services/modRuntimeVerifier';
import {
  attachLiveUnlockerToPid,
  evaluateBuildGuard,
  getNativeUnlockerStatus,
  importLoaderDll,
  loadSignatures,
  loadUnlockerConfig,
  saveSignatures,
  saveUnlockerConfig,
  syncNativeUnlockerDeployment,
} from './services/unlockerService';
import {
  applyModsAndBake,
  ingestModPackage,
  listMods,
  removeMod,
  toggleModEnabled,
} from './services/modManager';
import { makeAllUnlocksPermanent } from './services/permanentUnlocker';
import {
  applyCarnagePresets,
  getCarnagePresetsState,
  RingsideCarnagePresetId,
  WEAPON_CATALOGUE,
  WEAPON_WHEEL_PRESETS,
  WeaponWheelPresetId,
} from './services/weaponCarnageService';
import {
  BACKUP_SAVES_ROOT,
  batchConvertImagesToDds,
  BatchDdsItem,
  createFolderSaveBackup,
  isWwe2k26Running,
  listFolderSaveBackups,
  openBackupSavesFolder,
  resolveRemoteSaveFolder,
  restoreFolderSaveBackup,
} from './services/customImageBackupService';
import {
  CreationLogoTarget,
  injectCreationSuiteLogo,
  listInjectedCreationLogos,
  removeInjectedCreationLogo,
} from './services/creationLogoInjector';
import {
  encodeAndInjectImage,
  EncodeAndInjectPayload,
  readImageFileForRenderer,
  stageCustomImagePackage,
} from './services/imageStudio';
import {
  getCustomMusicState,
  installCustomMusicTrack,
  removeCustomMusicTrack,
  listVideoTargets,
  detectVideoChannelSpecs,
  extractVideoPreviewFrame,
  listCustomVideos,
  deleteCustomVideo,
  injectCustomVideo,
} from './services/mediaStudio';
import {
  getEmulatorStatus,
  startLocalEmulator,
  startOfflineUniverseMode,
  startLiveCapture,
  switchCaptureToOffline,
  stopLocalEmulator,
  launchGameWithEmulator,
  queueImageForEmulator,
  removeQueuedEmulatorImage,
} from './services/localServerEmulator';
import {
  bakeNativeWrestler,
  exportForBlender,
  extractAndLoadSuperstar,
  indexInGameRoster,
  parseMdlFile,
  runCawQuickEdit,
  saveMdlEdits,
} from './services/wrestlerBuilder';
import {
  MdlModelData,
  NativeWrestlerPayload,
  RosterSuperstarEntry,
  SignaturesManifest,
  SteamDiscoveryResult,
  UnlockerConfig,
} from './types';

// Enable crisp 4K High-DPI rendering on Windows
app.commandLine.appendSwitch('high-dpi-support', '1');

let mainWindow: BrowserWindow | null = null;
let cachedDiscovery: SteamDiscoveryResult | null = null;
let hookWatcherStarted = false;

async function getDiscovery(forceRefresh = false): Promise<SteamDiscoveryResult> {
  if (!cachedDiscovery || forceRefresh) {
    cachedDiscovery = await discoverSteamAndGame();
  }
  return mergeHookIntoDiscovery(cachedDiscovery, getHookState());
}

async function broadcastConfigUpdated(discovery: SteamDiscoveryResult): Promise<{
  discovery: SteamDiscoveryResult;
  buildGuard: ReturnType<typeof evaluateBuildGuard>;
  offlineStatus: Awaited<ReturnType<typeof getOfflineProtectionStatus>>;
  nativeStatus: ReturnType<typeof getNativeUnlockerStatus>;
}> {
  const signatures = loadSignatures(discovery.stagingPath);
  const buildGuard = evaluateBuildGuard(discovery, signatures);
  const offlineStatus = await getOfflineProtectionStatus(discovery);
  const nativeStatus = getNativeUnlockerStatus(discovery);

  const payload = { discovery, buildGuard, offlineStatus, nativeStatus };
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('gorilla:config-updated', payload);
    }
  }
  return payload;
}

/**
 * If auto-discovery could not find a valid WWE 2K26 folder containing bakedfile01.cak,
 * automatically opens the native Windows folder picker and saves the verified path to config.json.
 */
async function ensureValidGameDirOrPrompt(): Promise<SteamDiscoveryResult> {
  const discovery = await getDiscovery(true);
  if (discovery.gameFound && isValidWWE2K26GameDir(discovery.gameInstallPath)) {
    return discovery;
  }

  const picked = await dialog.showOpenDialog({
    title: 'Select WWE 2K26 Game Folder (must contain bakedfile01.cak)',
    properties: ['openDirectory'],
  });
  if (picked.canceled || picked.filePaths.length === 0) {
    return discovery;
  }

  const selectedDir = picked.filePaths[0];
  if (!isValidWWE2K26GameDir(selectedDir)) {
    throw new Error(
      `The selected folder (${selectedDir}) does not contain bakedfile01.cak and a game .exe.`
    );
  }

  const detectedExe = findLargestGameExe(selectedDir);
  writeGorillaPathsConfig({
    manualGameDir: selectedDir,
    cachedGameDir: selectedDir,
    cachedExePath: detectedExe,
  });

  const refreshed = await getDiscovery(true);
  await broadcastConfigUpdated(refreshed);
  return refreshed;
}

function resolveWindowIconPath(): string | undefined {
  const candidates = [
    path.join(app.getAppPath(), 'build', 'icon.ico'),
    path.join(process.resourcesPath || '', 'build', 'icon.ico'),
    path.join(__dirname, '..', 'build', 'icon.ico'),
    path.join(app.getAppPath(), 'build', 'icon.png'),
  ];
  return candidates.find((p) => p && fs.existsSync(p));
}

function createWindow(): void {
  const iconPath = resolveWindowIconPath();
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    ...(iconPath ? { icon: iconPath } : {}),
    backgroundColor: '#1C1C1C',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#1C1C1C',
      symbolColor: '#FFFFFF',
      height: 40,
    },
    show: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // Required so preload.ts can resolve local drop paths (webUtils.getPathForFile)
      // and Node/CommonJS imports; contextIsolation stays true and nodeIntegration false.
      sandbox: false,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL || (!app.isPackaged ? 'http://localhost:5173' : null);
  if (devUrl && !app.isPackaged) {
    mainWindow.loadURL(devUrl).catch(() => {
      mainWindow?.loadFile(path.join(__dirname, '..', 'dist-renderer', 'index.html'));
    });
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist-renderer', 'index.html'));
  }

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    console.error(`Renderer failed to load (${errorCode}): ${errorDescription}`);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('gorilla:get-initial-state', async () => {
    let discovery = await getDiscovery(true);
    if (!hookWatcherStarted) {
      hookWatcherStarted = true;
      let wasGameRunning = false;
      let postExitTimer: NodeJS.Timeout | null = null;
      startHookWatcher(discovery.stagingPath, (nextHook) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('gorilla:hook-status-changed', nextHook);
        }
        if (nextHook.isRunning) {
          wasGameRunning = true;
          if (postExitTimer) {
            clearTimeout(postExitTimer);
            postExitTimer = null;
          }
        } else if (wasGameRunning && !nextHook.isRunning) {
          wasGameRunning = false;
          if (postExitTimer) clearTimeout(postExitTimer);
          postExitTimer = setTimeout(async () => {
            postExitTimer = null;
            if (isProcessRunning('WWE2K26_x64.exe')) return;
            try {
              const latest = await getDiscovery();
              if (!latest.userdataSavePath) return;
              const cfg = readGorillaPathsConfig();
              const res = createSaveBackup(
                latest.userdataSavePath,
                latest.backupsPath,
                'post-exit',
                {
                  steamId: latest.activeAccountId,
                  buildId: latest.buildId,
                  mirrorDir: cfg.mirrorBackupsDir ?? null,
                }
              );
              if (res.ok && mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('gorilla:backups-updated', {
                  backups: listBackups(latest.backupsPath),
                  meta: getSaveGuardMeta(latest.backupsPath, cfg.mirrorBackupsDir ?? null),
                });
              }
            } catch {
              // Ignore background post-exit errors
            }
          }, 3500);
        }
      });
    }
    const hookState = getHookState();
    discovery = mergeHookIntoDiscovery(discovery, hookState);

    const signatures = loadSignatures(discovery.stagingPath);
    const buildGuard = evaluateBuildGuard(discovery, signatures);
    const offlineStatus = await getOfflineProtectionStatus(discovery);
    const backups = listBackups(discovery.backupsPath);
    const unlockerConfig = loadUnlockerConfig(discovery.stagingPath);
    const nativeStatus = syncNativeUnlockerDeployment(discovery, unlockerConfig, signatures);
    const mods = listMods(discovery.stagingPath);

    return {
      discovery,
      signatures,
      buildGuard,
      offlineStatus,
      backups,
      unlockerConfig,
      nativeStatus,
      mods,
      hookState,
    };
  });

  ipcMain.handle('gorilla:rescan-steam', async () => {
    const discovery = await getDiscovery(true);
    const signatures = loadSignatures(discovery.stagingPath);
    const buildGuard = evaluateBuildGuard(discovery, signatures);
    const offlineStatus = await getOfflineProtectionStatus(discovery);
    const backups = listBackups(discovery.backupsPath);
    const nativeStatus = getNativeUnlockerStatus(discovery);

    return {
      discovery,
      signatures,
      buildGuard,
      offlineStatus,
      backups,
      nativeStatus,
    };
  });

  ipcMain.handle('gorilla:set-game-folder', async () => {
    const picked = await dialog.showOpenDialog({
      title: 'Select WWE 2K26 Game Folder (must contain bakedfile01.cak)',
      properties: ['openDirectory'],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, message: 'Cancelled.' };
    }

    const selectedDir = picked.filePaths[0];
    if (!isValidWWE2K26GameDir(selectedDir)) {
      return {
        ok: false,
        message: `Invalid folder: "${selectedDir}" does not contain bakedfile01.cak and a game .exe.`,
      };
    }

    const detectedExe = findLargestGameExe(selectedDir);
    writeGorillaPathsConfig({
      manualGameDir: selectedDir,
      cachedGameDir: selectedDir,
      cachedExePath: detectedExe,
    });

    const discovery = await getDiscovery(true);
    const updated = await broadcastConfigUpdated(discovery);

    return {
      ok: true,
      message: detectedExe
        ? `Game folder verified (${path.basename(detectedExe)} + bakedfile01.cak).`
        : `Game folder set to ${selectedDir}.`,
      ...updated,
    };
  });

  ipcMain.handle('gorilla:import-loader-dll', async () => {
    const picked = await dialog.showOpenDialog({
      title: 'Import CakeHook (.zip / folder / dinput8.dll / cakehook.dlp)',
      properties: ['openFile', 'openDirectory'],
      filters: [
        { name: 'CakeHook / Loader Packages', extensions: ['zip', 'dll', 'dlp', 'ftrib', 'asi'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, message: 'Cancelled.' };
    }

    const discovery = await ensureValidGameDirOrPrompt();
    const unlockerConfig = loadUnlockerConfig(discovery.stagingPath);
    const signatures = loadSignatures(discovery.stagingPath);
    return importLoaderDll(picked.filePaths[0], discovery, unlockerConfig, signatures);
  });

  ipcMain.handle('gorilla:pick-game-folder', async () => {
    const picked = await dialog.showOpenDialog({
      title: 'Choose WWE 2K26 Game Folder',
      properties: ['openDirectory'],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, message: 'Cancelled.' };
    }
    const chosen = picked.filePaths[0];
    const hasExe = fs.existsSync(path.join(chosen, 'WWE2K26_x64.exe'));
    const hasOodle = fs.existsSync(path.join(chosen, 'oo2core_9_win64.dll'));
    if (!hasExe || !hasOodle) {
      return {
        ok: false,
        message: `Invalid WWE 2K26 folder: missing ${[!hasExe ? 'WWE2K26_x64.exe' : '', !hasOodle ? 'oo2core_9_win64.dll' : ''].filter(Boolean).join(' and ')}.`,
      };
    }
    writeGorillaPathsConfig({ manualGameDir: chosen, cachedGameDir: chosen });
    const discovery = await getDiscovery(true);
    await broadcastConfigUpdated(discovery);
    return { ok: true, message: `WWE 2K26 folder set to ${chosen}`, discovery };
  });

  ipcMain.handle('gorilla:pick-save-folder', async () => {
    const picked = await dialog.showOpenDialog({
      title: 'Choose WWE 2K26 Save Folder (userdata/<SteamID>/3717070 or remote)',
      properties: ['openDirectory'],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, message: 'Cancelled.' };
    }
    const chosen = picked.filePaths[0];
    writeGorillaPathsConfig({ manualSaveDir: chosen });
    const discovery = await getDiscovery(true);
    await broadcastConfigUpdated(discovery);
    return { ok: true, message: `Save folder set to ${chosen}`, discovery };
  });

  ipcMain.handle('gorilla:select-steam-account', async (_event, savePath: string) => {
    if (!savePath || !fs.existsSync(savePath)) {
      return { ok: false, message: 'Selected Steam save folder does not exist.' };
    }
    writeGorillaPathsConfig({ manualSaveDir: savePath });
    const discovery = await getDiscovery(true);
    await broadcastConfigUpdated(discovery);
    return { ok: true, message: `Active Steam save switched to ${savePath}`, discovery };
  });

  ipcMain.handle('gorilla:reset-paths-autodetect', async () => {
    writeGorillaPathsConfig({ manualGameDir: null, manualSaveDir: null });
    const discovery = await getDiscovery(true);
    await broadcastConfigUpdated(discovery);
    return { ok: true, message: 'Reset to Steam auto-detection.', discovery };
  });

  ipcMain.handle('gorilla:check-system-prerequisites', async () => {
    const discovery = await getDiscovery();
    return checkSystemPrerequisites(discovery);
  });

  ipcMain.handle('gorilla:quarantine-conflicting-loaders', async () => {
    const discovery = await getDiscovery();
    return quarantineConflictingLoaders(discovery);
  });

  ipcMain.handle('gorilla:rollback-remove-loader', async () => {
    const discovery = await getDiscovery();
    const res = rollbackRemoveLoader(discovery);
    await broadcastConfigUpdated(discovery);
    return res;
  });

  ipcMain.handle('gorilla:open-plugins-folder', async () => {
    const discovery = await getDiscovery();
    const gameDir = discovery.gameInstallPath;
    if (!gameDir || !fs.existsSync(gameDir)) {
      return { ok: false, message: 'WWE 2K26 folder is not configured.' };
    }
    const pluginsDir = path.join(gameDir, 'plugins');
    if (!fs.existsSync(pluginsDir)) {
      fs.mkdirSync(pluginsDir, { recursive: true });
    }
    await shell.openPath(pluginsDir);
    return { ok: true, message: `Opened ${pluginsDir}` };
  });

  ipcMain.handle('gorilla:pick-rad-tools-exe', async () => {
    const picked = await dialog.showOpenDialog({
      title: 'Locate RAD Video Tools (radvideo64.exe / radvideo32.exe / binkc.exe)',
      properties: ['openFile'],
      filters: [{ name: 'RAD Video Tools Executable', extensions: ['exe'] }],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, message: 'Cancelled.' };
    }
    const chosen = picked.filePaths[0];
    writeGorillaPathsConfig({ radToolsPath: chosen });
    const discovery = await getDiscovery();
    const prereqs = await checkSystemPrerequisites(discovery);
    return { ok: true, message: `RAD Video Tools set to ${chosen}`, prereqs };
  });

  ipcMain.handle('gorilla:setup-firewall-tasks', async () => {
    const discovery = await getDiscovery();
    const res = await setupFirewallTasksElevated(discovery.gameExePath);
    await broadcastConfigUpdated(discovery);
    return res;
  });

  ipcMain.handle('gorilla:get-app-config', async () => {
    const cfg = readGorillaPathsConfig();
    return {
      showHowToUseOnStartup: cfg.showHowToUseOnStartup ?? true,
      manualGameDir: cfg.manualGameDir ?? null,
      manualSaveDir: cfg.manualSaveDir ?? null,
    };
  });

  ipcMain.handle('gorilla:set-app-config', async (_event, patch: { showHowToUseOnStartup?: boolean }) => {
    const next = writeGorillaPathsConfig(patch);
    return {
      showHowToUseOnStartup: next.showHowToUseOnStartup ?? true,
    };
  });

  ipcMain.handle('gorilla:open-external-url', async (_event, url: string) => {
    if (!url || !/^https?:\/\//i.test(url)) return { ok: false, message: 'Invalid URL.' };
    await shell.openExternal(url);
    return { ok: true };
  });

  ipcMain.handle('gorilla:open-third-party-notices', async () => {
    const p = resolveBundledResource('THIRD_PARTY_NOTICES.txt');
    if (!p) return { ok: false, message: 'THIRD_PARTY_NOTICES.txt not found.' };
    await shell.openPath(p);
    return { ok: true, path: p };
  });

  ipcMain.handle('gorilla:go-offline', async () => {
    const discovery = await getDiscovery();
    return enableFullOfflineProtection(discovery);
  });

  ipcMain.handle('gorilla:disable-offline', async () => {
    const discovery = await getDiscovery();
    return disableFullOfflineProtection(discovery);
  });

  ipcMain.handle('gorilla:play-offline-now', async () => {
    const discovery = await getDiscovery();

    // 1. Automatically zip full save (3717070\) before launch (if save folder exists)
    let backupMessage = '';
    if (discovery.userdataSavePath) {
      const cfg = readGorillaPathsConfig();
      const backupRes = createSaveBackup(
        discovery.userdataSavePath,
        discovery.backupsPath,
        'pre-launch',
        {
          steamId: discovery.activeAccountId,
          buildId: discovery.buildId,
          mirrorDir: cfg.mirrorBackupsDir ?? null,
        }
      );
      if (backupRes.ok) {
        backupMessage = ' Full save backed up.';
      }
    }

    // 2. Enforce real Windows Firewall outbound block + Steam Offline Mode + Cloud protection
    const offlineRes = await enableFullOfflineProtection(discovery);
    if (!offlineRes.ok) {
      return {
        ok: false,
        requiresElevation: offlineRes.requiresElevation,
        message: offlineRes.message,
        offlineStatus: offlineRes.data ?? (await getOfflineProtectionStatus(discovery)),
        backups: listBackups(discovery.backupsPath),
      };
    }

    // 3. Launch cleanly via Steam Offline Mode (-offline -applaunch 3717070)
    const launchRes = await launchGameViaSteamProtocol(discovery);
    if (!launchRes.ok) {
      return {
        ok: false,
        message: launchRes.message,
        offlineStatus: await getOfflineProtectionStatus(discovery),
        backups: listBackups(discovery.backupsPath),
      };
    }

    // 4. Wait briefly for Process Hook Watcher to capture the live PID & exePath
    const liveHook = await waitForLiveHook(10000);
    if (liveHook && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('gorilla:hook-status-changed', liveHook);
    }

    const updatedStatus = await getOfflineProtectionStatus(discovery);
    const backups = listBackups(discovery.backupsPath);

    return {
      ok: true,
      message:
        (liveHook
          ? `Launched & Hooked PID ${liveHook.pid} in Denuvo-Safe Offline Mode.`
          : launchRes.message) + backupMessage,
      offlineStatus: updatedStatus,
      backups,
      hookState: getHookState(),
    };
  });

  ipcMain.handle(
    'gorilla:create-backup',
    async (_event, options?: { label?: string; pinned?: boolean }) => {
      const discovery = await getDiscovery();
      const cfg = readGorillaPathsConfig();
      const res = createSaveBackup(
        discovery.userdataSavePath,
        discovery.backupsPath,
        options?.pinned ? 'pinned' : 'manual',
        {
          label: options?.label,
          pinned: options?.pinned,
          steamId: discovery.activeAccountId,
          buildId: discovery.buildId,
          mirrorDir: cfg.mirrorBackupsDir ?? null,
        }
      );
      const backups = listBackups(discovery.backupsPath);
      const meta = getSaveGuardMeta(discovery.backupsPath, cfg.mirrorBackupsDir ?? null);
      return { ...res, backups, meta };
    }
  );

  ipcMain.handle(
    'gorilla:restore-backup',
    async (_event, backupId?: string, options?: { closeSteamFirst?: boolean }) => {
      const discovery = await getDiscovery();
      const cfg = readGorillaPathsConfig();
      const res = await restoreSaveBackup(
        discovery.userdataSavePath,
        discovery.backupsPath,
        backupId,
        {
          closeSteamFirst: options?.closeSteamFirst,
          steamId: discovery.activeAccountId,
          buildId: discovery.buildId,
        }
      );
      const backups = listBackups(discovery.backupsPath);
      const meta = getSaveGuardMeta(discovery.backupsPath, cfg.mirrorBackupsDir ?? null);
      return { ...res, backups, meta };
    }
  );

  ipcMain.handle('gorilla:get-save-guard-meta', async () => {
    const discovery = await getDiscovery();
    const cfg = readGorillaPathsConfig();
    const meta = getSaveGuardMeta(discovery.backupsPath, cfg.mirrorBackupsDir ?? null);
    const backups = listBackups(discovery.backupsPath);
    return { ...meta, backups };
  });

  ipcMain.handle('gorilla:toggle-pin-backup', async (_event, backupId: string) => {
    const discovery = await getDiscovery();
    const cfg = readGorillaPathsConfig();
    const res = togglePinBackup(discovery.backupsPath, backupId, cfg.mirrorBackupsDir ?? null);
    const backups = listBackups(discovery.backupsPath);
    const meta = getSaveGuardMeta(discovery.backupsPath, cfg.mirrorBackupsDir ?? null);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('gorilla:backups-updated', { backups, meta });
    }
    return { ...res, backups, meta };
  });

  ipcMain.handle('gorilla:verify-backup-integrity', async (_event, backupId: string) => {
    const discovery = await getDiscovery();
    return verifyBackupIntegrity(discovery.backupsPath, backupId);
  });

  ipcMain.handle('gorilla:open-backup-folder', async (_event, backupId?: string) => {
    const discovery = await getDiscovery();
    const backups = listBackups(discovery.backupsPath);
    const target = backupId ? backups.find((b) => b.id === backupId) : null;
    if (target && fs.existsSync(target.filePath)) {
      shell.showItemInFolder(target.filePath);
      return { ok: true, message: `Opened ${target.fileName} in Explorer.` };
    }
    if (!fs.existsSync(discovery.backupsPath)) {
      fs.mkdirSync(discovery.backupsPath, { recursive: true });
    }
    await shell.openPath(discovery.backupsPath);
    return { ok: true, message: 'Opened backups folder.' };
  });

  ipcMain.handle('gorilla:export-backup-zip', async (_event, backupId: string) => {
    const discovery = await getDiscovery();
    const backups = listBackups(discovery.backupsPath);
    const target = backups.find((b) => b.id === backupId);
    if (!target || !fs.existsSync(target.filePath)) {
      return { ok: false, message: 'Backup zip not found.' };
    }
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow!, {
      title: 'Export Save Backup Zip',
      defaultPath: target.fileName,
      filters: [{ name: 'ZIP Archive', extensions: ['zip'] }],
    });
    if (canceled || !filePath) {
      return { ok: false, message: 'Export cancelled.' };
    }
    fs.copyFileSync(target.filePath, filePath);
    shell.showItemInFolder(filePath);
    return { ok: true, message: `Exported backup to ${filePath}`, exportedPath: filePath };
  });

  ipcMain.handle('gorilla:pick-mirror-backups-dir', async () => {
    const discovery = await getDiscovery();
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow!, {
      title: 'Choose Secondary Mirror Folder for Manual & Pinned Backups',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (canceled || !filePaths[0]) {
      const cfg = readGorillaPathsConfig();
      return {
        ok: false,
        message: 'Selection cancelled.',
        mirrorDir: cfg.mirrorBackupsDir ?? null,
        meta: getSaveGuardMeta(discovery.backupsPath, cfg.mirrorBackupsDir ?? null),
      };
    }
    const chosen = path.normalize(filePaths[0]);
    writeGorillaPathsConfig({ mirrorBackupsDir: chosen });
    return {
      ok: true,
      message: `Secondary mirror folder set to ${chosen}`,
      mirrorDir: chosen,
      meta: getSaveGuardMeta(discovery.backupsPath, chosen),
    };
  });

  ipcMain.handle('gorilla:clear-mirror-backups-dir', async () => {
    const discovery = await getDiscovery();
    writeGorillaPathsConfig({ mirrorBackupsDir: null });
    return {
      ok: true,
      message: 'Secondary mirror folder cleared.',
      meta: getSaveGuardMeta(discovery.backupsPath, null),
    };
  });

  ipcMain.handle('gorilla:copy-resourcesync-cache', async () => {
    const discovery = await getDiscovery();
    const res = copyResourceSyncCacheToBackups(discovery.backupsPath);
    return {
      ok: res.ok,
      message: res.message,
      destPath: res.data?.destPath,
      copiedBytes: res.data?.copiedBytes,
    };
  });

  ipcMain.handle('gorilla:update-unlocker-config', async (_event, nextConfig: UnlockerConfig) => {
    const discovery = await getDiscovery();

    // Automatically back up Universe save before save/unlocker modification
    if (discovery.userdataSavePath) {
      createSaveBackup(discovery.userdataSavePath, discovery.backupsPath, 'pre-unlocker');
    }

    const saved = saveUnlockerConfig(discovery.stagingPath, nextConfig);
    const signatures = loadSignatures(discovery.stagingPath);
    const nativeStatus = syncNativeUnlockerDeployment(discovery, saved, signatures);

    // Live Attach Mode: if WWE 2K26 is already running, patch RAM immediately without restart
    const hook = getHookState();
    let liveAttachMessage: string | null = null;
    if (saved.masterEnabled && hook.isRunning && hook.pid) {
      const attachRes = await attachLiveUnlockerToPid(hook.pid, discovery.stagingPath);
      liveAttachMessage = attachRes.message;
    }

    const backups = listBackups(discovery.backupsPath);
    return { ok: true, config: saved, backups, nativeStatus, liveAttachMessage };
  });

  ipcMain.handle('gorilla:update-signatures', async (_event, manifest: SignaturesManifest) => {
    const discovery = await getDiscovery();
    const saveRes = saveSignatures(manifest, discovery.stagingPath);
    const signatures = loadSignatures(discovery.stagingPath);
    const buildGuard = evaluateBuildGuard(discovery, signatures);
    return {
      ...saveRes,
      signatures,
      buildGuard,
    };
  });

  ipcMain.handle('gorilla:refresh-unlocker-log', async () => {
    const discovery = await getDiscovery();
    return getNativeUnlockerStatus(discovery);
  });

  ipcMain.handle('gorilla:ingest-mod', async (_event, sourcePath: string) => {
    const discovery = await getDiscovery();
    const res = await ingestModPackage(sourcePath, discovery.stagingPath);
    const mods = listMods(discovery.stagingPath);
    return { ...res, mods };
  });

  ipcMain.handle('gorilla:pick-mod-folder', async () => {
    const discovery = await getDiscovery();
    const picked = await dialog.showOpenDialog({
      title: 'Select Mod Folder or Archive',
      properties: ['openDirectory', 'openFile', 'multiSelections'],
      filters: [
        { name: 'PWM Mod Packages', extensions: ['zip', '7z', 'rar', 'cak', 'jsfb'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, message: 'Cancelled.', mods: listMods(discovery.stagingPath) };
    }
    let lastMsg = '';
    let anyOk = false;
    for (const fp of picked.filePaths) {
      const res = await ingestModPackage(fp, discovery.stagingPath);
      lastMsg = res.message;
      if (res.ok) anyOk = true;
    }
    return { ok: anyOk, message: lastMsg, mods: listMods(discovery.stagingPath) };
  });

  ipcMain.handle('gorilla:toggle-mod', async (_event, modId: string) => {
    const discovery = await getDiscovery();
    return toggleModEnabled(discovery.stagingPath, modId);
  });

  ipcMain.handle('gorilla:remove-mod', async (_event, modId: string) => {
    const discovery = await getDiscovery();
    return removeMod(discovery.stagingPath, modId);
  });

  ipcMain.handle('gorilla:apply-mods', async () => {
    const discovery = await ensureValidGameDirOrPrompt();
    return applyModsAndBake(discovery);
  });

  ipcMain.handle('gorilla:make-unlocks-permanent', async () => {
    try {
      const discovery = await ensureValidGameDirOrPrompt();
      const unlockerConfig = loadUnlockerConfig(discovery.stagingPath);
      const result = makeAllUnlocksPermanent(discovery, unlockerConfig);
      const backups = listBackups(discovery.backupsPath);
      const nativeStatus = getNativeUnlockerStatus(discovery);
      return { ...result, backups, discovery, nativeStatus };
    } catch (err) {
      return {
        ok: false,
        message: (err as Error).message,
        backupCreated: false,
        backupFileName: null,
        saveFilesScanned: 0,
        saveFilesPatched: 0,
        jsfbTablesProcessed: 0,
        jsfbEntriesUnlocked: 0,
        overrideCakPath: null,
        overrideCakVerified: false,
        loaderDeployed: false,
        backups: [],
      };
    }
  });

  ipcMain.handle('gorilla:encode-inject-image', async (_event, payload: EncodeAndInjectPayload) => {
    const discovery = await getDiscovery();
    const result = await encodeAndInjectImage(discovery, payload);
    const backups = listBackups(discovery.backupsPath);
    const mods = listMods(discovery.stagingPath);
    return { ...result, backups, mods };
  });

  ipcMain.handle(
    'gorilla:stage-custom-image',
    async (_event, payload: Omit<EncodeAndInjectPayload, 'target'>) => {
      const discovery = await getDiscovery();
      return stageCustomImagePackage(discovery, payload);
    }
  );

  ipcMain.handle('gorilla:pick-image-file', async () => {
    const picked = await dialog.showOpenDialog({
      title: 'Select Image (.png, .jpg, .jpeg, .webp, .dds)',
      properties: ['openFile'],
      filters: [
        { name: 'Images & DDS Textures', extensions: ['png', 'jpg', 'jpeg', 'webp', 'dds'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, message: 'Cancelled.' };
    }
    return readImageFileForRenderer(picked.filePaths[0]);
  });

  ipcMain.handle('gorilla:read-image-file', async (_event, filePath: string) => {
    return readImageFileForRenderer(filePath);
  });

  ipcMain.handle('gorilla:get-folder-save-backups', async () => {
    const discovery = await getDiscovery();
    const { remotePath, steamId } = resolveRemoteSaveFolder(discovery.userdataSavePath);
    return {
      remotePath,
      steamId,
      backupsRoot: BACKUP_SAVES_ROOT,
      gameRunning: isWwe2k26Running(),
      backups: listFolderSaveBackups(),
    };
  });

  ipcMain.handle('gorilla:create-folder-save-backup', async (_event, reason?: string) => {
    const discovery = await getDiscovery();
    const res = createFolderSaveBackup(reason || 'Manual Backup', discovery.userdataSavePath);
    return { ...res, backups: listFolderSaveBackups() };
  });

  ipcMain.handle('gorilla:restore-folder-save-backup', async (_event, folderName: string) => {
    const discovery = await getDiscovery();
    const res = restoreFolderSaveBackup(folderName, discovery.userdataSavePath);
    return { ...res, backups: listFolderSaveBackups() };
  });

  ipcMain.handle('gorilla:open-backup-saves-folder', async () => {
    return openBackupSavesFolder();
  });

  ipcMain.handle('gorilla:pick-multi-image-files', async () => {
    const picked = await dialog.showOpenDialog({
      title: 'Select Images for Batch DDS Conversion (.png, .jpg, .jpeg, .webp, .dds)',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Images & DDS Textures', extensions: ['png', 'jpg', 'jpeg', 'webp', 'dds'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, files: [] };
    }
    const files = picked.filePaths.map((fp) => readImageFileForRenderer(fp));
    return { ok: true, files };
  });

  ipcMain.handle('gorilla:batch-convert-dds', async (_event, items: BatchDdsItem[]) => {
    const discovery = await getDiscovery();
    return batchConvertImagesToDds(items, discovery.stagingPath);
  });

  ipcMain.handle('gorilla:list-creation-logos', async () => {
    const discovery = await getDiscovery();
    return listInjectedCreationLogos(discovery.stagingPath);
  });

  ipcMain.handle(
    'gorilla:inject-creation-logo',
    async (_event, payload: { sourcePath: string; label: string; target: CreationLogoTarget; size: 512 | 1024 }) => {
      const discovery = await ensureValidGameDirOrPrompt();
      return injectCreationSuiteLogo(discovery, payload);
    }
  );

  ipcMain.handle('gorilla:remove-creation-logo', async (_event, entryId: string) => {
    const discovery = await ensureValidGameDirOrPrompt();
    return removeInjectedCreationLogo(discovery, entryId);
  });

  ipcMain.handle('gorilla:get-carnage-state', async () => {
    return {
      state: getCarnagePresetsState(),
      catalogue: WEAPON_CATALOGUE,
      presets: WEAPON_WHEEL_PRESETS,
    };
  });

  ipcMain.handle(
    'gorilla:apply-carnage-presets',
    async (
      _event,
      payload: {
        weaponWheelPreset: WeaponWheelPresetId;
        weaponSlots: [number, number, number, number, number, number];
        ringsidePreset: RingsideCarnagePresetId;
      }
    ) => {
      const discovery = await ensureValidGameDirOrPrompt();
      return applyCarnagePresets(discovery, payload);
    }
  );

  ipcMain.handle('gorilla:get-custom-music-state', async () => {
    const discovery = await getDiscovery();
    return getCustomMusicState(discovery);
  });

  ipcMain.handle('gorilla:pick-audio-file', async () => {
    const picked = await dialog.showOpenDialog({
      title: 'Select Custom Entrance Audio (.mp3, .wav, .ogg, .flac, .wem)',
      properties: ['openFile'],
      filters: [
        { name: 'Audio & Wwise WEM', extensions: ['mp3', 'wav', 'ogg', 'flac', 'wem'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, message: 'Cancelled.' };
    }
    return { ok: true, filePath: picked.filePaths[0] };
  });

  ipcMain.handle(
    'gorilla:install-custom-music',
    async (_event, payload: { sourcePath: string; slotIndex: number; label: string }) => {
      const discovery = await ensureValidGameDirOrPrompt();
      return installCustomMusicTrack(discovery, payload);
    }
  );

  ipcMain.handle('gorilla:remove-custom-music', async (_event, slotIndex: number) => {
    const discovery = await ensureValidGameDirOrPrompt();
    return removeCustomMusicTrack(discovery, slotIndex);
  });

  ipcMain.handle('gorilla:list-video-targets', async () => {
    const discovery = await getDiscovery();
    return listVideoTargets(discovery);
  });

  ipcMain.handle('gorilla:pick-video-file', async () => {
    const picked = await dialog.showOpenDialog({
      title: 'Select Titantron / Stage Video (.bk2, .mp4, .mkv, .mov)',
      properties: ['openFile'],
      filters: [
        { name: 'Bink & Video Files', extensions: ['bk2', 'mp4', 'mkv', 'mov', 'avi'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, message: 'Cancelled.' };
    }
    return { ok: true, filePath: picked.filePaths[0] };
  });

  ipcMain.handle('gorilla:get-video-channel-specs', async () => {
    const discovery = await getDiscovery();
    return detectVideoChannelSpecs(discovery);
  });

  ipcMain.handle('gorilla:extract-video-preview-frame', async (_event, sourcePath: string) => {
    return extractVideoPreviewFrame(sourcePath);
  });

  ipcMain.handle('gorilla:list-custom-videos', async () => {
    const discovery = await getDiscovery();
    return listCustomVideos(discovery);
  });

  ipcMain.handle('gorilla:delete-custom-video', async (_event, idOrPath: string) => {
    const discovery = await ensureValidGameDirOrPrompt();
    const res = deleteCustomVideo(discovery, idOrPath);
    const mods = listMods(discovery.stagingPath);
    return { ...res, mods };
  });

  ipcMain.handle(
    'gorilla:inject-custom-video',
    async (
      _event,
      payload: {
        sourcePath: string;
        targetRelativePath?: string;
        customTitle?: string;
        mode?: 'create-new' | 'replace-existing';
        videoCategory?:
          | 'titantron'
          | 'stage_ramp'
          | 'banner'
          | 'barricade'
          | 'ring_apron'
          | 'ring_post';
        scalingMode?: 'smart-fill' | 'letterbox' | 'stretch';
        muteAudio?: boolean;
      }
    ) => {
      const discovery = await ensureValidGameDirOrPrompt();
      const result = await injectCustomVideo(discovery, payload, (status) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('gorilla:video-progress', status);
        }
      });
      const mods = listMods(discovery.stagingPath);
      const videos = listCustomVideos(discovery);
      return { ...result, mods, videos };
    }
  );

  ipcMain.handle('gorilla:pick-mdl-file', async () => {
    const picked = await dialog.showOpenDialog({
      title: 'Open WWE 2K26 Model (.mcd, .mdl, .obj)',
      properties: ['openFile'],
      filters: [
        { name: 'WWE 2K26 & OBJ Models', extensions: ['mcd', 'mdl', 'obj'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, message: 'Cancelled.' };
    }
    return parseMdlFile(picked.filePaths[0]);
  });

  ipcMain.handle('gorilla:load-mdl-file', async (_event, mdlPath: string) => {
    return parseMdlFile(mdlPath);
  });

  ipcMain.handle('gorilla:index-roster', async (_event, forceRefresh = false) => {
    try {
      const discovery = forceRefresh ? await ensureValidGameDirOrPrompt() : await getDiscovery(true);
      return indexInGameRoster(discovery, forceRefresh, (progress) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('gorilla:roster-scan-progress', progress);
        }
      });
    } catch (err) {
      return {
        ok: false,
        success: false,
        superstars: [],
        count: 0,
        message: `Scan Game Roster failed: ${(err as Error).message}`,
        data: [],
      };
    }
  });

  ipcMain.handle('gorilla:extract-superstar', async (_event, entry: RosterSuperstarEntry) => {
    const discovery = await getDiscovery();
    return extractAndLoadSuperstar(discovery, entry);
  });

  ipcMain.handle('gorilla:save-mdl-edits', async (_event, model: MdlModelData) => {
    const discovery = await getDiscovery();
    const res = await saveMdlEdits(discovery, model);
    const mods = listMods(discovery.stagingPath);
    return { ...res, mods };
  });

  ipcMain.handle('gorilla:send-to-blender', async (_event, model: MdlModelData) => {
    const discovery = await getDiscovery();
    return exportForBlender(discovery.stagingPath, model);
  });

  ipcMain.handle('gorilla:bake-native-wrestler', async (_event, payload: NativeWrestlerPayload) => {
    const discovery = await getDiscovery();
    const res = await bakeNativeWrestler(discovery, payload);
    const mods = listMods(discovery.stagingPath);
    return { ...res, mods };
  });

  ipcMain.handle(
    'gorilla:caw-quick-edit',
    async (
      _event,
      action: 'max-attributes' | 'unlock-caw-parts' | 'copy-slot',
      options?: { sourceSlot?: number; targetSlot?: number }
    ) => {
      const discovery = await getDiscovery();
      const res = runCawQuickEdit(discovery, action, options);
      const backups = listBackups(discovery.backupsPath);
      return { ...res, backups };
    }
  );

  ipcMain.handle('gorilla:emulator-status', async () => {
    const discovery = await getDiscovery();
    return getEmulatorStatus(discovery);
  });

  ipcMain.handle('gorilla:emulator-start', async () => {
    const discovery = await ensureValidGameDirOrPrompt();
    return startLocalEmulator(discovery);
  });

  ipcMain.handle('gorilla:emulator-start-universe', async () => {
    const discovery = await ensureValidGameDirOrPrompt();
    return startOfflineUniverseMode(discovery);
  });

  ipcMain.handle('gorilla:emulator-start-capture', async () => {
    const discovery = await ensureValidGameDirOrPrompt();
    return startLiveCapture(discovery);
  });

  ipcMain.handle('gorilla:emulator-switch-offline', async () => {
    const discovery = await ensureValidGameDirOrPrompt();
    return switchCaptureToOffline(discovery);
  });

  ipcMain.handle('gorilla:emulator-stop', async () => {
    const discovery = await getDiscovery();
    return stopLocalEmulator(discovery);
  });

  ipcMain.handle('gorilla:emulator-launch-game', async () => {
    const discovery = await ensureValidGameDirOrPrompt();
    return launchGameWithEmulator(discovery);
  });

  ipcMain.handle('mod-scanner:scan-path', async (_event, targetPath: string) => {
    const discovery = await getDiscovery();
    return scanModInput(targetPath, { gameDir: discovery.gameInstallPath });
  });

  ipcMain.handle('mod-scanner:scan-folder', async (_event, mode: 'archive' | 'folder' = 'archive') => {
    const discovery = await getDiscovery();
    const props: Array<'openFile' | 'openDirectory'> =
      mode === 'folder' ? ['openDirectory'] : ['openFile'];
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow!, {
      title: mode === 'folder' ? 'Select Mod Folder to Pre-Flight Scan' : 'Select Mod Archive (.zip, .7z, .rar, .cak)',
      properties: props,
      filters:
        mode === 'archive'
          ? [{ name: 'Mod Packages', extensions: ['zip', '7z', 'rar', 'cak'] }]
          : undefined,
    });
    if (canceled || !filePaths[0]) {
      return { canceled: true };
    }
    const report = await scanModInput(filePaths[0], { gameDir: discovery.gameInstallPath });
    return { canceled: false, report };
  });

  ipcMain.handle('mod-scanner:open-test-folder', async () => {
    const testModsDir = path.join(app.getAppPath(), 'test-mods');
    fs.mkdirSync(path.join(testModsDir, 'incoming'), { recursive: true });
    await shell.openPath(testModsDir);
    return { ok: true, message: `Opened ${testModsDir}` };
  });

  ipcMain.handle('mod-scanner:get-stock-index-status', async () => {
    return getStockIndexStatus();
  });

  ipcMain.handle('mod-scanner:build-stock-index', async () => {
    const discovery = await getDiscovery();
    try {
      const status = buildStockPathIndex(discovery.gameInstallPath, discovery.buildId);
      return {
        ok: true,
        message: `Indexed ${status.indexedPathsCount} stock paths (${status.archiveCount} archives).`,
        data: status,
        status,
      };
    } catch (err) {
      const status = getStockIndexStatus();
      return {
        ok: false,
        message: `Failed to build stock index: ${(err as Error).message}`,
        status,
      };
    }
  });

  ipcMain.handle('mod-scanner:list-staged-mods', async () => {
    return listStagedMods();
  });

  ipcMain.handle('mod-scanner:stage-safe-mod', async (_event, targetPath: string) => {
    const discovery = await getDiscovery();
    const report = await scanModInput(targetPath, { gameDir: discovery.gameInstallPath });
    const res = await stripAndStageMod(targetPath, report, detect7ZipExe());
    return { ...res, staged: listStagedMods() };
  });

  ipcMain.handle('mod-scanner:enable-staged-mod', async (_event, id: string) => {
    const discovery = await getDiscovery();
    const res = enableStagedMod(id, discovery.gameInstallPath);
    return { ...res, staged: listStagedMods() };
  });

  ipcMain.handle('mod-scanner:disable-staged-mod', async (_event, id: string) => {
    const res = disableStagedMod(id);
    return { ...res, staged: listStagedMods() };
  });

  ipcMain.handle('mod-scanner:remove-staged-mod', async (_event, id: string) => {
    const res = removeStagedMod(id);
    return { ...res, staged: listStagedMods() };
  });

  ipcMain.handle('mod-scanner:start-test-snapshot', async () => {
    const discovery = await getDiscovery();
    return startTestSnapshot(discovery.gameInstallPath, discovery.buildId);
  });

  ipcMain.handle(
    'mod-scanner:check-last-launch',
    async (_event, cleanExitConfirmed = false) => {
      const discovery = await getDiscovery();
      return checkLastLaunchResult(discovery.gameInstallPath, cleanExitConfirmed);
    }
  );

  ipcMain.handle('mod-scanner:bisect-disable-mods', async (_event, ids: string[]) => {
    return bisectDisableMods(ids);
  });

  ipcMain.handle(
    'gorilla:emulator-queue-image',
    async (
      _event,
      payload: {
        name: string;
        width: number;
        height: number;
        ddsFormat: 'BC7_UNORM' | 'BC3_UNORM';
        pngBase64: string;
      }
    ) => {
      const discovery = await ensureValidGameDirOrPrompt();
      return queueImageForEmulator(discovery, payload);
    }
  );

  ipcMain.handle('gorilla:emulator-remove-image', async (_event, id: string) => {
    const discovery = await getDiscovery();
    return removeQueuedEmulatorImage(discovery, id);
  });

  ipcMain.handle('gorilla:open-folder', async (_event, targetPath: string) => {
    if (!targetPath) return { ok: false, message: 'No path provided.' };
    const err = await shell.openPath(targetPath);
    if (err) {
      return { ok: false, message: err };
    }
    return { ok: true, message: 'Opened folder.' };
  });
}

// Enforce single Gorilla.exe instance so ports :80/:443/:26117 and hosts never conflict
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    void cleanupLegacyFirewallRules();
    registerIpcHandlers();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });
}

app.on('window-all-closed', () => {
  stopHookWatcher();
  void getDiscovery()
    .then((d) => stopLocalEmulator(d))
    .catch(() => {})
    .finally(() => {
      if (process.platform !== 'darwin') {
        app.quit();
      }
    });
});
