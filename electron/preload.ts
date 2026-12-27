import { contextBridge, ipcRenderer, webUtils } from 'electron';
import {
  ActionResult,
  BackupEntry,
  BackupVerifyResult,
  BuildGuardStatus,
  CawQuickEditResult,
  ImageInjectResult,
  MdlModelData,
  ModBakeResult,
  ModEntry,
  NativeUnlockerStatus,
  NativeWrestlerPayload,
  OfflineProtectionStatus,
  PermanentUnlockResult,
  ProcessHookState,
  RosterScanProgress,
  RosterSuperstarEntry,
  SaveGuardMeta,
  SignaturesManifest,
  SteamDiscoveryResult,
  UnlockerConfig,
} from './types';

export interface InitialStatePayload {
  discovery: SteamDiscoveryResult;
  signatures: SignaturesManifest;
  buildGuard: BuildGuardStatus;
  offlineStatus: OfflineProtectionStatus;
  backups: BackupEntry[];
  unlockerConfig: UnlockerConfig;
  nativeStatus: NativeUnlockerStatus;
  mods: ModEntry[];
  hookState: ProcessHookState;
}

export interface RescanPayload {
  discovery: SteamDiscoveryResult;
  signatures: SignaturesManifest;
  buildGuard: BuildGuardStatus;
  offlineStatus: OfflineProtectionStatus;
  backups: BackupEntry[];
  nativeStatus: NativeUnlockerStatus;
}

export interface PlayOfflineResult {
  ok: boolean;
  message: string;
  requiresElevation?: boolean;
  offlineStatus?: OfflineProtectionStatus;
  backups?: BackupEntry[];
}

export interface BackupActionResult extends ActionResult<BackupEntry> {
  backups: BackupEntry[];
  steamRunning?: boolean;
  gameRunning?: boolean;
  meta?: SaveGuardMeta;
}

export interface UnlockerUpdateResult {
  ok: boolean;
  config: UnlockerConfig;
  backups: BackupEntry[];
  nativeStatus: NativeUnlockerStatus;
  liveAttachMessage?: string | null;
}

export interface SignatureUpdateResult extends ActionResult<SignaturesManifest> {
  signatures: SignaturesManifest;
  buildGuard: BuildGuardStatus;
}

const gorillaApi = {
  getInitialState: (): Promise<InitialStatePayload> =>
    ipcRenderer.invoke('gorilla:get-initial-state'),
  rescanSteam: (): Promise<RescanPayload> => ipcRenderer.invoke('gorilla:rescan-steam'),
  setGameFolder: (): Promise<
    ActionResult & Partial<Omit<RescanPayload, 'signatures' | 'backups'>>
  > => ipcRenderer.invoke('gorilla:set-game-folder'),
  importLoaderDll: (): Promise<ActionResult<NativeUnlockerStatus>> =>
    ipcRenderer.invoke('gorilla:import-loader-dll'),
  goOffline: (): Promise<ActionResult<OfflineProtectionStatus>> =>
    ipcRenderer.invoke('gorilla:go-offline'),
  disableOffline: (): Promise<ActionResult<OfflineProtectionStatus>> =>
    ipcRenderer.invoke('gorilla:disable-offline'),
  playOfflineNow: (): Promise<PlayOfflineResult> =>
    ipcRenderer.invoke('gorilla:play-offline-now'),
  createBackup: (options?: { label?: string; pinned?: boolean }): Promise<BackupActionResult> =>
    ipcRenderer.invoke('gorilla:create-backup', options),
  restoreBackup: (
    backupId?: string,
    options?: { closeSteamFirst?: boolean }
  ): Promise<BackupActionResult> =>
    ipcRenderer.invoke('gorilla:restore-backup', backupId, options),
  getSaveGuardMeta: (): Promise<SaveGuardMeta & { backups: BackupEntry[] }> =>
    ipcRenderer.invoke('gorilla:get-save-guard-meta'),
  togglePinBackup: (
    backupId: string
  ): Promise<ActionResult<BackupEntry> & { backups: BackupEntry[]; meta: SaveGuardMeta }> =>
    ipcRenderer.invoke('gorilla:toggle-pin-backup', backupId),
  verifyBackupIntegrity: (backupId: string): Promise<BackupVerifyResult> =>
    ipcRenderer.invoke('gorilla:verify-backup-integrity', backupId),
  openBackupFolder: (backupId?: string): Promise<ActionResult> =>
    ipcRenderer.invoke('gorilla:open-backup-folder', backupId),
  exportBackupZip: (backupId: string): Promise<ActionResult<{ exportedPath?: string }>> =>
    ipcRenderer.invoke('gorilla:export-backup-zip', backupId),
  pickMirrorBackupsDir: (): Promise<ActionResult & { mirrorDir: string | null; meta: SaveGuardMeta }> =>
    ipcRenderer.invoke('gorilla:pick-mirror-backups-dir'),
  clearMirrorBackupsDir: (): Promise<ActionResult & { meta: SaveGuardMeta }> =>
    ipcRenderer.invoke('gorilla:clear-mirror-backups-dir'),
  copyResourceSyncCache: (): Promise<
    ActionResult & { destPath?: string; copiedBytes?: number }
  > => ipcRenderer.invoke('gorilla:copy-resourcesync-cache'),
  onBackupsUpdated: (
    callback: (payload: { backups: BackupEntry[]; meta: SaveGuardMeta }) => void
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: { backups: BackupEntry[]; meta: SaveGuardMeta }
    ) => callback(payload);
    ipcRenderer.on('gorilla:backups-updated', listener);
    return () => ipcRenderer.removeListener('gorilla:backups-updated', listener);
  },
  updateUnlockerConfig: (config: UnlockerConfig): Promise<UnlockerUpdateResult> =>
    ipcRenderer.invoke('gorilla:update-unlocker-config', config),
  updateSignatures: (manifest: SignaturesManifest): Promise<SignatureUpdateResult> =>
    ipcRenderer.invoke('gorilla:update-signatures', manifest),
  refreshUnlockerLog: (): Promise<NativeUnlockerStatus> =>
    ipcRenderer.invoke('gorilla:refresh-unlocker-log'),
  ingestMod: (sourcePath: string): Promise<ActionResult<ModEntry> & { mods: ModEntry[] }> =>
    ipcRenderer.invoke('gorilla:ingest-mod', sourcePath),
  pickModFolder: (): Promise<ActionResult & { mods: ModEntry[] }> =>
    ipcRenderer.invoke('gorilla:pick-mod-folder'),
  toggleMod: (modId: string): Promise<ActionResult<ModEntry[]>> =>
    ipcRenderer.invoke('gorilla:toggle-mod', modId),
  removeMod: (modId: string): Promise<ActionResult<ModEntry[]>> =>
    ipcRenderer.invoke('gorilla:remove-mod', modId),
  applyMods: (): Promise<ModBakeResult> => ipcRenderer.invoke('gorilla:apply-mods'),
  makeUnlocksPermanent: (): Promise<
    PermanentUnlockResult & {
      backups: BackupEntry[];
      discovery?: SteamDiscoveryResult;
      nativeStatus?: NativeUnlockerStatus;
    }
  > => ipcRenderer.invoke('gorilla:make-unlocks-permanent'),
  encodeAndInjectImage: (payload: {
    presetId: string;
    fileNameBase: string;
    width: number;
    height: number;
    ddsFormat: 'BC7_UNORM' | 'BC3_UNORM';
    pngBase64: string;
    ddsBase64?: string;
    target: 'save-container' | 'mods-override-cak';
    slotId?: string;
  }): Promise<ImageInjectResult & { backups: BackupEntry[]; mods: ModEntry[] }> =>
    ipcRenderer.invoke('gorilla:encode-inject-image', payload),
  stageCustomImagePackage: (payload: {
    presetId: string;
    fileNameBase: string;
    width: number;
    height: number;
    ddsFormat: 'BC7_UNORM' | 'BC3_UNORM';
    pngBase64: string;
    ddsBase64?: string;
    slotId?: string;
  }): Promise<ImageInjectResult & { stagedPngPath?: string; packageDir?: string }> =>
    ipcRenderer.invoke('gorilla:stage-custom-image', payload),
  pickImageFile: (): Promise<{
    ok: boolean;
    filePath?: string;
    fileName?: string;
    ext?: string;
    dataUrl?: string;
    ddsBase64?: string;
    message?: string;
  }> => ipcRenderer.invoke('gorilla:pick-image-file'),
  readImageFile: (filePath: string): Promise<{
    ok: boolean;
    filePath?: string;
    fileName?: string;
    ext?: string;
    dataUrl?: string;
    ddsBase64?: string;
    message?: string;
  }> => ipcRenderer.invoke('gorilla:read-image-file', filePath),
  getFolderSaveBackups: (): Promise<unknown> =>
    ipcRenderer.invoke('gorilla:get-folder-save-backups'),
  createFolderSaveBackup: (reason?: string): Promise<unknown> =>
    ipcRenderer.invoke('gorilla:create-folder-save-backup', reason),
  restoreFolderSaveBackup: (folderName: string): Promise<unknown> =>
    ipcRenderer.invoke('gorilla:restore-folder-save-backup', folderName),
  openBackupSavesFolder: (): Promise<{ ok: boolean; path: string }> =>
    ipcRenderer.invoke('gorilla:open-backup-saves-folder'),
  pickMultiImageFiles: (): Promise<{ ok: boolean; files: unknown[] }> =>
    ipcRenderer.invoke('gorilla:pick-multi-image-files'),
  batchConvertDds: (items: unknown[]): Promise<unknown> =>
    ipcRenderer.invoke('gorilla:batch-convert-dds', items),
  listCreationLogos: (): Promise<unknown[]> =>
    ipcRenderer.invoke('gorilla:list-creation-logos'),
  injectCreationLogo: (payload: {
    sourcePath: string;
    label: string;
    target: 'wwe-designs' | 'superstar-logos' | 'arena-logos';
    size: 512 | 1024;
  }): Promise<unknown> => ipcRenderer.invoke('gorilla:inject-creation-logo', payload),
  removeCreationLogo: (entryId: string): Promise<unknown> =>
    ipcRenderer.invoke('gorilla:remove-creation-logo', entryId),
  getCarnageState: (): Promise<unknown> =>
    ipcRenderer.invoke('gorilla:get-carnage-state'),
  applyCarnagePresets: (payload: {
    weaponWheelPreset: string;
    weaponSlots: number[];
    ringsidePreset: string;
  }): Promise<unknown> => ipcRenderer.invoke('gorilla:apply-carnage-presets', payload),
  getCustomMusicState: (): Promise<unknown> =>
    ipcRenderer.invoke('gorilla:get-custom-music-state'),
  pickAudioFile: (): Promise<{ ok: boolean; filePath?: string; message?: string }> =>
    ipcRenderer.invoke('gorilla:pick-audio-file'),
  installCustomMusic: (payload: {
    sourcePath: string;
    slotIndex: number;
    label: string;
    gainDb?: number;
  }): Promise<{ ok: boolean; message: string; state: unknown }> =>
    ipcRenderer.invoke('gorilla:install-custom-music', payload),
  removeCustomMusic: (slotIndex: number): Promise<{ ok: boolean; message: string; state: unknown }> =>
    ipcRenderer.invoke('gorilla:remove-custom-music', slotIndex),
  listVideoTargets: (): Promise<string[]> =>
    ipcRenderer.invoke('gorilla:list-video-targets'),
  getVideoChannelSpecs: (): Promise<Record<string, unknown>> =>
    ipcRenderer.invoke('gorilla:get-video-channel-specs'),
  listCustomVideos: (): Promise<unknown[]> =>
    ipcRenderer.invoke('gorilla:list-custom-videos'),
  deleteCustomVideo: (
    idOrPath: string
  ): Promise<{ ok: boolean; message: string; videos: unknown[]; mods: ModEntry[] }> =>
    ipcRenderer.invoke('gorilla:delete-custom-video', idOrPath),
  pickVideoFile: (): Promise<{ ok: boolean; filePath?: string; message?: string }> =>
    ipcRenderer.invoke('gorilla:pick-video-file'),
  extractVideoPreviewFrame: (
    sourcePath: string
  ): Promise<{ ok: boolean; dataUrl?: string; width?: number; height?: number; message?: string }> =>
    ipcRenderer.invoke('gorilla:extract-video-preview-frame', sourcePath),
  injectCustomVideo: (payload: {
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
  }): Promise<{
    ok: boolean;
    message: string;
    targetRelativePath: string;
    overrideCakPath: string | null;
    mods: ModEntry[];
    videos?: unknown[];
  }> => ipcRenderer.invoke('gorilla:inject-custom-video', payload),
  pickMdlFile: (): Promise<ActionResult<MdlModelData>> =>
    ipcRenderer.invoke('gorilla:pick-mdl-file'),
  loadMdlFile: (mdlPath: string): Promise<ActionResult<MdlModelData>> =>
    ipcRenderer.invoke('gorilla:load-mdl-file', mdlPath),
  indexRoster: (
    forceRefresh?: boolean
  ): Promise<
    ActionResult<RosterSuperstarEntry[]> & {
      success?: boolean;
      superstars?: RosterSuperstarEntry[];
      count?: number;
    }
  > => ipcRenderer.invoke('gorilla:index-roster', forceRefresh),
  extractSuperstar: (entry: RosterSuperstarEntry): Promise<ActionResult<MdlModelData>> =>
    ipcRenderer.invoke('gorilla:extract-superstar', entry),
  saveMdlEdits: (
    model: MdlModelData
  ): Promise<ActionResult<{ savedPath: string; overrideCakPath: string | null }> & { mods: ModEntry[] }> =>
    ipcRenderer.invoke('gorilla:save-mdl-edits', model),
  sendToBlender: (model: MdlModelData): Promise<ActionResult<{ exportDir: string }>> =>
    ipcRenderer.invoke('gorilla:send-to-blender', model),
  bakeNativeWrestler: (
    payload: NativeWrestlerPayload
  ): Promise<ModBakeResult & { mods: ModEntry[] }> =>
    ipcRenderer.invoke('gorilla:bake-native-wrestler', payload),
  cawQuickEdit: (
    action: 'max-attributes' | 'unlock-caw-parts' | 'copy-slot',
    options?: { sourceSlot?: number; targetSlot?: number }
  ): Promise<CawQuickEditResult & { backups: BackupEntry[] }> =>
    ipcRenderer.invoke('gorilla:caw-quick-edit', action, options),
  getEmulatorStatus: (): Promise<unknown> =>
    ipcRenderer.invoke('gorilla:emulator-status'),
  startLocalEmulator: (): Promise<unknown> =>
    ipcRenderer.invoke('gorilla:emulator-start'),
  startOfflineUniverseMode: (): Promise<unknown> =>
    ipcRenderer.invoke('gorilla:emulator-start-universe'),
  startLiveCapture: (): Promise<unknown> =>
    ipcRenderer.invoke('gorilla:emulator-start-capture'),
  switchCaptureToOffline: (): Promise<unknown> =>
    ipcRenderer.invoke('gorilla:emulator-switch-offline'),
  stopLocalEmulator: (): Promise<unknown> =>
    ipcRenderer.invoke('gorilla:emulator-stop'),
  launchGameWithEmulator: (): Promise<{ ok: boolean; message: string }> =>
    ipcRenderer.invoke('gorilla:emulator-launch-game'),
  queueEmulatorImage: (payload: {
    name: string;
    width: number;
    height: number;
    ddsFormat: 'BC7_UNORM' | 'BC3_UNORM';
    pngBase64: string;
  }): Promise<unknown> => ipcRenderer.invoke('gorilla:emulator-queue-image', payload),
  removeEmulatorImage: (id: string): Promise<unknown> =>
    ipcRenderer.invoke('gorilla:emulator-remove-image', id),
  onHookStatusChanged: (callback: (state: ProcessHookState) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: ProcessHookState) => callback(state);
    ipcRenderer.on('gorilla:hook-status-changed', listener);
    return () => ipcRenderer.removeListener('gorilla:hook-status-changed', listener);
  },
  onConfigUpdated: (
    callback: (
      payload: Pick<RescanPayload, 'discovery' | 'buildGuard' | 'offlineStatus' | 'nativeStatus'>
    ) => void
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: Pick<RescanPayload, 'discovery' | 'buildGuard' | 'offlineStatus' | 'nativeStatus'>
    ) => callback(payload);
    ipcRenderer.on('gorilla:config-updated', listener);
    return () => ipcRenderer.removeListener('gorilla:config-updated', listener);
  },
  onRosterScanProgress: (callback: (progress: RosterScanProgress) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: RosterScanProgress) =>
      callback(progress);
    ipcRenderer.on('gorilla:roster-scan-progress', listener);
    return () => ipcRenderer.removeListener('gorilla:roster-scan-progress', listener);
  },
  onVideoProgress: (callback: (status: string) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: string) => callback(status);
    ipcRenderer.on('gorilla:video-progress', listener);
    return () => ipcRenderer.removeListener('gorilla:video-progress', listener);
  },
  getPathForDroppedFile: (file: File): string => webUtils.getPathForFile(file),
  openFolder: (targetPath: string): Promise<ActionResult> =>
    ipcRenderer.invoke('gorilla:open-folder', targetPath),
  pickGameFolder: (): Promise<{ ok: boolean; message: string; discovery?: unknown }> =>
    ipcRenderer.invoke('gorilla:pick-game-folder'),
  pickSaveFolder: (): Promise<{ ok: boolean; message: string; discovery?: unknown }> =>
    ipcRenderer.invoke('gorilla:pick-save-folder'),
  selectSteamAccount: (savePath: string): Promise<{ ok: boolean; message: string; discovery?: unknown }> =>
    ipcRenderer.invoke('gorilla:select-steam-account', savePath),
  resetPathsAutoDetect: (): Promise<{ ok: boolean; message: string; discovery?: unknown }> =>
    ipcRenderer.invoke('gorilla:reset-paths-autodetect'),
  checkSystemPrerequisites: (): Promise<unknown> =>
    ipcRenderer.invoke('gorilla:check-system-prerequisites'),
  quarantineConflictingLoaders: (): Promise<{ ok: boolean; movedCount: number; quarantineDir: string | null; message: string }> =>
    ipcRenderer.invoke('gorilla:quarantine-conflicting-loaders'),
  rollbackRemoveLoader: (): Promise<{ ok: boolean; movedCount: number; backupDir: string | null; message: string }> =>
    ipcRenderer.invoke('gorilla:rollback-remove-loader'),
  openPluginsFolder: (): Promise<{ ok: boolean; message: string }> =>
    ipcRenderer.invoke('gorilla:open-plugins-folder'),
  pickRadToolsExe: (): Promise<{ ok: boolean; message: string; prereqs?: unknown }> =>
    ipcRenderer.invoke('gorilla:pick-rad-tools-exe'),
  setupFirewallTasks: (): Promise<{ ok: boolean; message: string }> =>
    ipcRenderer.invoke('gorilla:setup-firewall-tasks'),
  getAppConfig: (): Promise<{ showHowToUseOnStartup: boolean; manualGameDir: string | null; manualSaveDir: string | null }> =>
    ipcRenderer.invoke('gorilla:get-app-config'),
  setAppConfig: (patch: { showHowToUseOnStartup?: boolean }): Promise<{ showHowToUseOnStartup: boolean }> =>
    ipcRenderer.invoke('gorilla:set-app-config', patch),
  openExternalUrl: (url: string): Promise<{ ok: boolean; message?: string }> =>
    ipcRenderer.invoke('gorilla:open-external-url', url),
  openThirdPartyNotices: (): Promise<{ ok: boolean; path?: string; message?: string }> =>
    ipcRenderer.invoke('gorilla:open-third-party-notices'),
  scanModPath: (targetPath: string): Promise<unknown> =>
    ipcRenderer.invoke('mod-scanner:scan-path', targetPath),
  scanModDialog: (mode: 'archive' | 'folder'): Promise<{ canceled: boolean; report?: unknown }> =>
    ipcRenderer.invoke('mod-scanner:scan-folder', mode),
  openTestModsFolder: (): Promise<{ ok: boolean; message: string }> =>
    ipcRenderer.invoke('mod-scanner:open-test-folder'),
  getStockIndexStatus: (): Promise<unknown> =>
    ipcRenderer.invoke('mod-scanner:get-stock-index-status'),
  buildStockIndex: (): Promise<{ ok: boolean; message: string; status: unknown }> =>
    ipcRenderer.invoke('mod-scanner:build-stock-index'),
  listStagedMods: (): Promise<unknown[]> =>
    ipcRenderer.invoke('mod-scanner:list-staged-mods'),
  stageSafeMod: (targetPath: string): Promise<{ ok: boolean; message: string; staged: unknown[] }> =>
    ipcRenderer.invoke('mod-scanner:stage-safe-mod', targetPath),
  enableStagedMod: (id: string): Promise<{ ok: boolean; message: string; staged: unknown[] }> =>
    ipcRenderer.invoke('mod-scanner:enable-staged-mod', id),
  disableStagedMod: (id: string): Promise<{ ok: boolean; message: string; staged: unknown[] }> =>
    ipcRenderer.invoke('mod-scanner:disable-staged-mod', id),
  removeStagedMod: (id: string): Promise<{ ok: boolean; message: string; staged: unknown[] }> =>
    ipcRenderer.invoke('mod-scanner:remove-staged-mod', id),
  startTestSnapshot: (): Promise<{ ok: boolean; message: string; data?: { snapshotPath?: string } }> =>
    ipcRenderer.invoke('mod-scanner:start-test-snapshot'),
  checkLastLaunchResult: (cleanExitConfirmed?: boolean): Promise<unknown> =>
    ipcRenderer.invoke('mod-scanner:check-last-launch', cleanExitConfirmed),
  bisectDisableMods: (ids: string[]): Promise<{ ok: boolean; message: string; staged: unknown[] }> =>
    ipcRenderer.invoke('mod-scanner:bisect-disable-mods', ids),
};

contextBridge.exposeInMainWorld('gorilla', gorillaApi);

export type GorillaApi = typeof gorillaApi;
