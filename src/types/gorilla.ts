export type NavTab =
  | 'home'
  | 'mods'
  | 'images-ai'
  | 'media'
  | 'builder-3d'
  | 'updates';

export interface CustomMusicTrack {
  slotIndex: number;
  wemId: number;
  label: string;
  sourceFileName: string;
  wemPath: string;
  durationSeconds?: number;
  updatedAt: string;
}

export interface CustomMusicState {
  tracks: CustomMusicTrack[];
  pckPath: string | null;
  pckBytes: number;
  ffmpegPath: string | null;
  loaderLine: string | null;
}

export type VideoCategory =
  | 'titantron'
  | 'stage_ramp'
  | 'banner'
  | 'barricade'
  | 'ring_apron'
  | 'ring_post';

export type VideoScalingMode = 'smart-fill' | 'letterbox' | 'stretch';

export interface VideoChannelSpec {
  id: VideoCategory;
  label: string;
  bk2Filename: string;
  movieCategoryId: 1 | 2 | 3 | 4 | 5;
  width: number;
  height: number;
  recommendedRes: string;
}

export interface CustomVideoEntry {
  id: string;
  displayName: string;
  targetRelativePath: string;
  modDir: string;
  sizeBytes: number;
  mode: 'create-new' | 'replace-existing';
  videoCategory?: VideoCategory;
  muteAudio: boolean;
  updatedAt: string;
}

export interface QueuedEmulatorImage {
  id: string;
  name: string;
  width: number;
  height: number;
  ddsFormat: 'BC7_UNORM' | 'BC3_UNORM';
  pngPath: string;
  sizeBytes: number;
  createdAt: string;
}

export interface EmulatorStatus {
  running: boolean;
  mode: 'stopped' | 'replay' | 'record';
  httpPort: number;
  httpsPort: number;
  hostsActive: boolean;
  certInstalled: boolean;
  certThumbprint: string | null;
  logPath: string;
  capturePath: string;
  capturedCount: number;
  vanillaBackupActive: boolean;
  queuedImages: QueuedEmulatorImage[];
  requestCount: number;
  lastEndpoint: string | null;
  lastTlsError: string | null;
}

export interface PickedImagePayload {
  ok: boolean;
  filePath?: string;
  fileName?: string;
  ext?: string;
  dataUrl?: string;
  ddsBase64?: string;
  message?: string;
}

export interface SteamAccountOption {
  accountId: string;
  steamId64: string | null;
  personaName: string | null;
  savePath: string;
}

export interface SteamDiscoveryResult {
  steamFound: boolean;
  steamInstallPath: string | null;
  libraryFolders: string[];
  gameFound: boolean;
  gameInstallPath: string | null;
  gameExePath: string | null;
  appManifestPath: string | null;
  buildId: string | null;
  lastUpdated: string | null;
  gameName: string;
  activeSteamId64: string | null;
  activeAccountId: string | null;
  activePersonaName: string | null;
  userdataSavePath: string | null;
  steamAccounts: SteamAccountOption[];
  manualGameDir?: string | null;
  manualSaveDir?: string | null;
  loginUsersPath: string | null;
  stagingPath: string;
  backupsPath: string;
  discoveredAt: string;
  errors: string[];
}

export interface OfflineProtectionStatus {
  firewallInboundBlocked: boolean;
  firewallOutboundBlocked: boolean;
  isFirewallAirGapped: boolean;
  steamOfflineModeEnabled: boolean;
  isOfflineProtected: boolean;
  gameExePath: string | null;
  lastChecked: string;
  error?: string;
}

export type BackupReason =
  | 'pre-launch'
  | 'post-exit'
  | 'pre-unlocker'
  | 'pre-restore'
  | 'manual'
  | 'pinned';

export interface BackupEntry {
  id: string;
  fileName: string;
  filePath: string;
  createdAt: string;
  sizeBytes: number;
  fileCount: number;
  reason: string;
  reasonCode?: BackupReason;
  label?: string | null;
  pinned?: boolean;
  steamId?: string | null;
  buildId?: string | null;
  hasManifest?: boolean;
  totalUncompressedBytes?: number;
}

export interface BackupVerifyResult {
  ok: boolean;
  backupId: string;
  hasManifest: boolean;
  fileCount: number;
  verifiedCount: number;
  mismatches: string[];
  message: string;
}

export interface SaveGuardMeta {
  mirrorDir: string | null;
  resourceSyncPath: string | null;
  resourceSyncBytes: number;
  resourceSyncExists: boolean;
  rollingCount: number;
  rollingLimit: number;
  pinnedCount: number;
  gameRunning: boolean;
  steamRunning: boolean;
}

export interface UnlockerCategories {
  superstars: boolean;
  arenas: boolean;
  showcase: boolean;
  theIsland: boolean;
  entranceMotions: boolean;
}

export interface UnlockerConfig {
  masterEnabled: boolean;
  categories: UnlockerCategories;
  lastModified: string;
}

export interface VerifiedBuildInfo {
  buildId: string;
  label: string;
  verifiedAt: string;
  notes: string;
}

export interface UnlockerCategoryMeta {
  id: keyof UnlockerCategories;
  label: string;
  description: string;
}

export interface AoBSignatureEntry {
  id: string;
  name: string;
  category: keyof UnlockerCategories;
  pattern: string;
  patchOffset: number;
  patchBytes: string;
  enabled: boolean;
}

export interface SignaturesManifest {
  appId: string;
  gameName: string;
  verifiedBuilds: VerifiedBuildInfo[];
  categories: UnlockerCategoryMeta[];
  aobSignaturesByBuild?: Record<string, AoBSignatureEntry[]>;
}

export type ModCategory =
  | 'New Superstar Slot'
  | 'Alternate Attire'
  | 'New Arena Slot'
  | 'Championship Belt'
  | 'Arena/Show GFX';

export type ModPackageFormat = 'bakeme' | 'native' | 'cak-standalone' | 'jsfb-standalone';

export interface ModEntry {
  id: string;
  name: string;
  category: ModCategory;
  format: ModPackageFormat;
  enabled: boolean;
  allocatedSlotId: number | null;
  slotType: 'superstar' | 'arena' | 'belt' | null;
  fileCount: number;
  sizeBytes: number;
  jsfbCount: number;
  sourceName: string;
  stagingDir: string;
  installedAt: string;
}

export interface ModBakeResult {
  ok: boolean;
  message: string;
  outputPath: string | null;
  fileCount: number;
  bytes: number;
  verified: boolean;
  warnings: string[];
}

export interface PermanentUnlockResult {
  ok: boolean;
  message: string;
  backupCreated: boolean;
  backupFileName: string | null;
  saveFilesScanned: number;
  saveFilesPatched: number;
  jsfbTablesProcessed: number;
  jsfbEntriesUnlocked: number;
  overrideCakPath: string | null;
  overrideCakVerified: boolean;
  loaderDeployed: boolean;
}

export interface ImageInjectResult {
  ok: boolean;
  message: string;
  ddsPath: string | null;
  ddsBytes: number;
  target: 'save-container' | 'mods-override-cak';
}

export interface SubMeshPart {
  id: string;
  name: string;
  category: 'head' | 'hair' | 'facial_hair' | 'masks' | 'ring_attire' | 'entrance_props';
  visible: boolean;
  tintHex: string;
  roughness: number;
  diffuseTextureName: string | null;
  previewTextureDataUrl?: string | null;
  replacedFrom: string | null;
  geometry?: {
    positions: number[];
    normals: number[];
    uvs: number[];
  };
}

export interface ModelProportions {
  shoulderWidth: number;
  torsoBulk: number;
  headScale: number;
}

export interface MdlModelData {
  name: string;
  sourcePath: string | null;
  gameRelativeDir?: string | null;
  parts: SubMeshPart[];
  proportions: ModelProportions;
  availableTextures: string[];
}

export interface RosterSuperstarEntry {
  id: string;
  name: string;
  attireLabel: string;
  isPersona: boolean;
  archiveName: string;
  archivePath: string;
  gameRelativeDir: string;
  mdlFiles: string[];
  textureFiles: string[];
}

export interface NativeWrestlerPayload {
  wrestlerName: string;
  baseBody: string;
  hairStyle: string;
  attireStyle: string;
  entranceMotion: string;
  movesetPreset: string;
  customFaceName: string;
  proportions: ModelProportions;
  parts: SubMeshPart[];
}

export interface ProcessHookState {
  status: 'unhooked' | 'cached' | 'hooked';
  isRunning: boolean;
  pid: number | null;
  exePath: string | null;
  exeName: string | null;
  gameDir: string | null;
  detectedVia: 'steam_appid' | 'exe_pattern' | 'cache' | null;
  lastSeenAt: string | null;
}

export interface RosterScanProgress {
  currentArchive: string;
  archiveIndex: number;
  totalArchives: number;
  superstarsFound: number;
  done: boolean;
}

export interface CawQuickEditResult {
  ok: boolean;
  message: string;
  backupFileName: string | null;
  filesTouched: number;
}

export interface NativeUnlockerStatus {
  binaryBuilt: boolean;
  deployedToGame: boolean;
  gameDllPath: string | null;
  sourceDllPath: string | null;
  logPath: string | null;
  logContent: string | null;
  importedLoaders?: string[];
  mountStatus?: {
    mounted: boolean;
    summary: string;
    detail: string | null;
  };
}

export interface BuildGuardStatus {
  detectedBuildId: string | null;
  isVerified: boolean;
  status: 'verified' | 'unverified' | 'not_installed';
  matchedBuild: VerifiedBuildInfo | null;
  latestVerifiedBuild: VerifiedBuildInfo | null;
  message: string;
}

export interface ActionResult<T = void> {
  ok: boolean;
  message: string;
  data?: T;
  requiresElevation?: boolean;
}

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

export type LoaderDetectStatus = 'installed' | 'mismatch' | 'partial' | 'missing';
export type VcRedistDetectStatus = 'installed' | 'incomplete' | 'missing';
export type RadToolsSource = 'manual' | 'managed' | 'system' | 'path' | 'registry';

export interface SystemPrerequisitesStatus {
  loader: {
    status: LoaderDetectStatus;
    loaderName: string | null;
    dinputExists: boolean;
    dinputBytes: number;
    dinputPath: string | null;
    pluginsDirExists: boolean;
    pluginFiles: string[];
    missingPiece: 'dinput8.dll' | 'plugins/' | null;
    mismatchReason: string | null;
    auroraForgeInstalled: boolean;
  };
  vcRedist: {
    status: VcRedistDetectStatus;
    installed: boolean;
    version: string | null;
    bld: string | null;
    dlls: {
      vcruntime140: boolean;
      vcruntime140_1: boolean;
      msvcp140: boolean;
    };
    missingDlls: string[];
  };
  radTools: {
    status: 'installed' | 'missing';
    executablePath: string | null;
    source: RadToolsSource | null;
    manualWarning: string | null;
  };
  gameFolder: { valid: boolean; path: string | null; hasExe: boolean; hasOodle: boolean };
  saveFolder: { valid: boolean; path: string | null; steamId: string | null; accountsCount: number };
  conflictingLoaders: string[];
  oodleDll: { exists: boolean; path: string | null };
  dinput8Dll: { exists: boolean; bytes: number; path: string | null };
  modsOverrideCak: { exists: boolean; bytes: number; path: string | null };
  tools: { ffmpeg: boolean; ffprobe: boolean; texconv: boolean; rad: boolean };
  checkedAt: string;
}

export interface GorillaBridge {
  getInitialState: () => Promise<InitialStatePayload>;
  rescanSteam: () => Promise<Omit<InitialStatePayload, 'unlockerConfig' | 'mods' | 'hookState'>>;
  setGameFolder: () => Promise<
    ActionResult &
      Partial<Pick<InitialStatePayload, 'discovery' | 'buildGuard' | 'offlineStatus' | 'nativeStatus'>>
  >;
  importLoaderDll: () => Promise<ActionResult<NativeUnlockerStatus>>;
  goOffline: () => Promise<ActionResult<OfflineProtectionStatus>>;
  disableOffline: () => Promise<ActionResult<OfflineProtectionStatus>>;
  playOfflineNow: () => Promise<{
    ok: boolean;
    message: string;
    requiresElevation?: boolean;
    offlineStatus?: OfflineProtectionStatus;
    backups?: BackupEntry[];
    hookState?: ProcessHookState;
  }>;
  createBackup: (options?: {
    label?: string;
    pinned?: boolean;
  }) => Promise<ActionResult<BackupEntry> & { backups: BackupEntry[]; meta?: SaveGuardMeta }>;
  restoreBackup: (
    backupId?: string,
    options?: { closeSteamFirst?: boolean }
  ) => Promise<
    ActionResult<BackupEntry> & {
      backups: BackupEntry[];
      steamRunning?: boolean;
      gameRunning?: boolean;
      meta?: SaveGuardMeta;
    }
  >;
  getSaveGuardMeta: () => Promise<SaveGuardMeta & { backups: BackupEntry[] }>;
  togglePinBackup: (
    backupId: string
  ) => Promise<ActionResult<BackupEntry> & { backups: BackupEntry[]; meta: SaveGuardMeta }>;
  verifyBackupIntegrity: (backupId: string) => Promise<BackupVerifyResult>;
  openBackupFolder: (backupId?: string) => Promise<ActionResult>;
  exportBackupZip: (backupId: string) => Promise<ActionResult<{ exportedPath?: string }>>;
  pickMirrorBackupsDir: () => Promise<ActionResult & { mirrorDir: string | null; meta: SaveGuardMeta }>;
  clearMirrorBackupsDir: () => Promise<ActionResult & { meta: SaveGuardMeta }>;
  copyResourceSyncCache: () => Promise<ActionResult & { destPath?: string; copiedBytes?: number }>;
  onBackupsUpdated: (callback: (payload: { backups: BackupEntry[]; meta: SaveGuardMeta }) => void) => () => void;
  updateUnlockerConfig: (
    config: UnlockerConfig
  ) => Promise<{
    ok: boolean;
    config: UnlockerConfig;
    backups: BackupEntry[];
    nativeStatus: NativeUnlockerStatus;
    liveAttachMessage?: string | null;
  }>;
  updateSignatures: (
    manifest: SignaturesManifest
  ) => Promise<
    ActionResult<SignaturesManifest> & {
      signatures: SignaturesManifest;
      buildGuard: BuildGuardStatus;
    }
  >;
  refreshUnlockerLog: () => Promise<NativeUnlockerStatus>;
  ingestMod: (sourcePath: string) => Promise<ActionResult<ModEntry> & { mods: ModEntry[] }>;
  pickModFolder: () => Promise<ActionResult & { mods: ModEntry[] }>;
  toggleMod: (modId: string) => Promise<ActionResult<ModEntry[]>>;
  removeMod: (modId: string) => Promise<ActionResult<ModEntry[]>>;
  applyMods: () => Promise<ModBakeResult>;
  makeUnlocksPermanent: () => Promise<
    PermanentUnlockResult & {
      backups: BackupEntry[];
      discovery?: SteamDiscoveryResult;
      nativeStatus?: NativeUnlockerStatus;
    }
  >;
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
  }) => Promise<ImageInjectResult & { backups: BackupEntry[]; mods: ModEntry[] }>;
  stageCustomImagePackage: (payload: {
    presetId: string;
    fileNameBase: string;
    width: number;
    height: number;
    ddsFormat: 'BC7_UNORM' | 'BC3_UNORM';
    pngBase64: string;
    ddsBase64?: string;
    slotId?: string;
  }) => Promise<ImageInjectResult & { stagedPngPath?: string; packageDir?: string }>;
  pickImageFile: () => Promise<PickedImagePayload>;
  readImageFile: (filePath: string) => Promise<PickedImagePayload>;
  getFolderSaveBackups: () => Promise<{
    remotePath: string | null;
    steamId: string;
    backupsRoot: string;
    gameRunning: boolean;
    backups: Array<{
      folderName: string;
      folderPath: string;
      timestamp: string;
      reason: string;
      steamId: string;
      fileCount: number;
      remotePath: string;
    }>;
  }>;
  createFolderSaveBackup: (reason?: string) => Promise<{
    ok: boolean;
    message: string;
    backups: Array<{
      folderName: string;
      folderPath: string;
      timestamp: string;
      reason: string;
      steamId: string;
      fileCount: number;
      remotePath: string;
    }>;
  }>;
  restoreFolderSaveBackup: (folderName: string) => Promise<{
    ok: boolean;
    message: string;
    backups: Array<{
      folderName: string;
      folderPath: string;
      timestamp: string;
      reason: string;
      steamId: string;
      fileCount: number;
      remotePath: string;
    }>;
  }>;
  openBackupSavesFolder: () => Promise<{ ok: boolean; path: string }>;
  pickMultiImageFiles: () => Promise<{ ok: boolean; files: PickedImagePayload[] }>;
  batchConvertDds: (
    items: Array<{
      filePath: string;
      category: string;
      width: number;
      height: number;
      ddsFormat: 'BC7_UNORM' | 'BC3_UNORM';
    }>
  ) => Promise<{
    ok: boolean;
    message: string;
    outputDir: string;
    results: Array<{
      sourcePath: string;
      outputPath: string | null;
      category: string;
      width: number;
      height: number;
      ddsBytes: number;
      ok: boolean;
      message: string;
    }>;
  }>;
  listCreationLogos: () => Promise<
    Array<{
      id: string;
      target: 'wwe-designs' | 'superstar-logos' | 'arena-logos';
      tableRel: string;
      logoId: number;
      label: string;
      vfsFolder: string;
      colorDdsRel: string;
      thumbDdsRel: string;
      folderHashHex: string;
      width: number;
      height: number;
      createdAt: string;
    }>
  >;
  injectCreationLogo: (payload: {
    sourcePath: string;
    label: string;
    target: 'wwe-designs' | 'superstar-logos' | 'arena-logos';
    size: 512 | 1024;
  }) => Promise<{
    ok: boolean;
    message: string;
    logos: Array<{
      id: string;
      target: 'wwe-designs' | 'superstar-logos' | 'arena-logos';
      tableRel: string;
      logoId: number;
      label: string;
      vfsFolder: string;
      colorDdsRel: string;
      thumbDdsRel: string;
      folderHashHex: string;
      width: number;
      height: number;
      createdAt: string;
    }>;
  }>;
  getCarnageState: () => Promise<{
    state: {
      weaponWheelPreset: 'stock' | 'ecw_deathmatch' | 'attitude_hardcore' | 'custom';
      weaponSlots: [number, number, number, number, number, number];
      ringsidePreset: 'stock' | 'doors_tables' | 'glass_chaos';
      updatedAt?: string;
      embeddedFiles?: string[];
    };
    catalogue: Array<{
      propId: number;
      sdbNameId: number;
      label: string;
      category: 'stock' | 'hardcore';
    }>;
    presets: Record<'stock' | 'ecw_deathmatch' | 'attitude_hardcore', [number, number, number, number, number, number]>;
  }>;
  applyCarnagePresets: (payload: {
    weaponWheelPreset: 'stock' | 'ecw_deathmatch' | 'attitude_hardcore' | 'custom';
    weaponSlots: [number, number, number, number, number, number];
    ringsidePreset: 'stock' | 'doors_tables' | 'glass_chaos';
  }) => Promise<{
    ok: boolean;
    message: string;
    state: {
      weaponWheelPreset: 'stock' | 'ecw_deathmatch' | 'attitude_hardcore' | 'custom';
      weaponSlots: [number, number, number, number, number, number];
      ringsidePreset: 'stock' | 'doors_tables' | 'glass_chaos';
      updatedAt?: string;
      embeddedFiles?: string[];
    };
  }>;
  removeCreationLogo: (entryId: string) => Promise<{
    ok: boolean;
    message: string;
    logos: Array<{
      id: string;
      target: 'wwe-designs' | 'superstar-logos' | 'arena-logos';
      tableRel: string;
      logoId: number;
      label: string;
      vfsFolder: string;
      colorDdsRel: string;
      thumbDdsRel: string;
      folderHashHex: string;
      width: number;
      height: number;
      createdAt: string;
    }>;
  }>;
  getCustomMusicState: () => Promise<CustomMusicState>;
  pickAudioFile: () => Promise<{ ok: boolean; filePath?: string; message?: string }>;
  installCustomMusic: (payload: {
    sourcePath: string;
    slotIndex: number;
    label: string;
    gainDb?: number;
  }) => Promise<{ ok: boolean; message: string; state: CustomMusicState }>;
  removeCustomMusic: (slotIndex: number) => Promise<{ ok: boolean; message: string; state: CustomMusicState }>;
  listVideoTargets: () => Promise<string[]>;
  getVideoChannelSpecs: () => Promise<Record<VideoCategory, VideoChannelSpec>>;
  listCustomVideos: () => Promise<CustomVideoEntry[]>;
  deleteCustomVideo: (
    idOrPath: string
  ) => Promise<{ ok: boolean; message: string; videos: CustomVideoEntry[]; mods: ModEntry[] }>;
  pickVideoFile: () => Promise<{ ok: boolean; filePath?: string; message?: string }>;
  extractVideoPreviewFrame: (
    sourcePath: string
  ) => Promise<{ ok: boolean; dataUrl?: string; width?: number; height?: number; message?: string }>;
  injectCustomVideo: (payload: {
    sourcePath: string;
    targetRelativePath?: string;
    customTitle?: string;
    mode?: 'create-new' | 'replace-existing';
    videoCategory?: VideoCategory;
    scalingMode?: VideoScalingMode;
    muteAudio?: boolean;
  }) => Promise<{
    ok: boolean;
    message: string;
    targetRelativePath: string;
    overrideCakPath: string | null;
    mods: ModEntry[];
    videos?: CustomVideoEntry[];
  }>;
  pickMdlFile: () => Promise<ActionResult<MdlModelData>>;
  loadMdlFile: (mdlPath: string) => Promise<ActionResult<MdlModelData>>;
  indexRoster: (
    forceRefresh?: boolean
  ) => Promise<
    ActionResult<RosterSuperstarEntry[]> & {
      success?: boolean;
      superstars?: RosterSuperstarEntry[];
      count?: number;
    }
  >;
  extractSuperstar: (entry: RosterSuperstarEntry) => Promise<ActionResult<MdlModelData>>;
  saveMdlEdits: (
    model: MdlModelData
  ) => Promise<ActionResult<{ savedPath: string; overrideCakPath: string | null }> & { mods: ModEntry[] }>;
  sendToBlender: (model: MdlModelData) => Promise<ActionResult<{ exportDir: string }>>;
  bakeNativeWrestler: (
    payload: NativeWrestlerPayload
  ) => Promise<ModBakeResult & { mods: ModEntry[] }>;
  cawQuickEdit: (
    action: 'max-attributes' | 'unlock-caw-parts' | 'copy-slot',
    options?: { sourceSlot?: number; targetSlot?: number }
  ) => Promise<CawQuickEditResult & { backups: BackupEntry[] }>;
  getEmulatorStatus: () => Promise<EmulatorStatus>;
  startLocalEmulator: () => Promise<EmulatorStatus & { ok: boolean; message: string }>;
  startOfflineUniverseMode: () => Promise<EmulatorStatus & { ok: boolean; message: string }>;
  startLiveCapture: () => Promise<EmulatorStatus & { ok: boolean; message: string }>;
  switchCaptureToOffline: () => Promise<EmulatorStatus & { ok: boolean; message: string }>;
  stopLocalEmulator: () => Promise<EmulatorStatus & { ok: boolean; message: string }>;
  launchGameWithEmulator: () => Promise<{ ok: boolean; message: string }>;
  queueEmulatorImage: (payload: {
    name: string;
    width: number;
    height: number;
    ddsFormat: 'BC7_UNORM' | 'BC3_UNORM';
    pngBase64: string;
  }) => Promise<{ ok: boolean; message: string; queuedImages: QueuedEmulatorImage[] }>;
  removeEmulatorImage: (
    id: string
  ) => Promise<{ ok: boolean; message: string; queuedImages: QueuedEmulatorImage[] }>;
  onHookStatusChanged: (callback: (state: ProcessHookState) => void) => () => void;
  onConfigUpdated: (
    callback: (
      payload: Pick<InitialStatePayload, 'discovery' | 'buildGuard' | 'offlineStatus' | 'nativeStatus'>
    ) => void
  ) => () => void;
  onRosterScanProgress: (callback: (progress: RosterScanProgress) => void) => () => void;
  onVideoProgress: (callback: (status: string) => void) => () => void;
  getPathForDroppedFile: (file: File) => string;
  openFolder: (targetPath: string) => Promise<ActionResult>;
  pickGameFolder: () => Promise<{ ok: boolean; message: string; discovery?: SteamDiscoveryResult }>;
  pickSaveFolder: () => Promise<{ ok: boolean; message: string; discovery?: SteamDiscoveryResult }>;
  selectSteamAccount: (savePath: string) => Promise<{ ok: boolean; message: string; discovery?: SteamDiscoveryResult }>;
  resetPathsAutoDetect: () => Promise<{ ok: boolean; message: string; discovery?: SteamDiscoveryResult }>;
  checkSystemPrerequisites: () => Promise<SystemPrerequisitesStatus>;
  quarantineConflictingLoaders: () => Promise<{ ok: boolean; movedCount: number; quarantineDir: string | null; message: string }>;
  rollbackRemoveLoader: () => Promise<{ ok: boolean; movedCount: number; backupDir: string | null; message: string }>;
  openPluginsFolder: () => Promise<{ ok: boolean; message: string }>;
  pickRadToolsExe: () => Promise<{ ok: boolean; message: string; prereqs?: SystemPrerequisitesStatus }>;
  setupFirewallTasks: () => Promise<{ ok: boolean; message: string }>;
  getAppConfig: () => Promise<{ showHowToUseOnStartup: boolean; manualGameDir: string | null; manualSaveDir: string | null }>;
  setAppConfig: (patch: { showHowToUseOnStartup?: boolean }) => Promise<{ showHowToUseOnStartup: boolean }>;
  openExternalUrl: (url: string) => Promise<{ ok: boolean; message?: string }>;
  openThirdPartyNotices: () => Promise<{ ok: boolean; path?: string; message?: string }>;
  scanModPath: (targetPath: string) => Promise<ModScanReport>;
  scanModDialog: (mode: 'archive' | 'folder') => Promise<{ canceled: boolean; report?: ModScanReport }>;
  openTestModsFolder: () => Promise<ActionResult>;
  getStockIndexStatus: () => Promise<StockIndexStatus>;
  buildStockIndex: () => Promise<ActionResult<StockIndexStatus> & { status: StockIndexStatus }>;
  listStagedMods: () => Promise<StagedModManifest[]>;
  stageSafeMod: (targetPath: string) => Promise<ActionResult<StagedModManifest> & { staged: StagedModManifest[] }>;
  enableStagedMod: (id: string) => Promise<ActionResult & { staged: StagedModManifest[] }>;
  disableStagedMod: (id: string) => Promise<ActionResult & { staged: StagedModManifest[] }>;
  removeStagedMod: (id: string) => Promise<ActionResult & { staged: StagedModManifest[] }>;
  startTestSnapshot: () => Promise<ActionResult<{ snapshotPath?: string }>>;
  checkLastLaunchResult: (
    cleanExitConfirmed?: boolean
  ) => Promise<RuntimeVerificationResult & { staged: StagedModManifest[] }>;
  bisectDisableMods: (
    ids: string[]
  ) => Promise<ActionResult & { staged: StagedModManifest[] }>;
}

export type ScannerVerdict = 'compatible' | 'fixable' | 'incompatible';
export type FindingSeverity = 'error' | 'warning' | 'info';
export type ModSourceFormat = 'zip' | '7z' | 'rar' | 'folder' | 'cak' | 'unknown';

export interface ModFinding {
  severity: FindingSeverity;
  code: string;
  message: string;
  affectedPaths: string[];
  suggestedAction: string;
}

export interface ExternalToolSidecar {
  relativePath: string;
  kind: 'tribute-arenaprofile' | 'tribute-propmaps' | 'boothlab-booth';
  valid: boolean;
  summary: string;
  metadata: Record<string, string | number | boolean | null>;
}

export interface CakInspectionSummary {
  archiveName: string;
  archiveSize: number;
  entryCount: number;
  resolvedCount: number;
  unresolvedCount: number;
  hasTexturesTdb: boolean;
  duplicatePaths: string[];
  zeroByteEntries: string[];
  keyRecovered: boolean;
  warnings: string[];
  sharedTables: string[];
  sampleVirtualPaths: string[];
}

export interface StockIndexStatus {
  exists: boolean;
  cachePath: string;
  buildId: string | null;
  indexedPathsCount: number;
  indexedHashesCount: number;
  archiveCount: number;
  builtAt: string | null;
}

export interface StagedModManifest {
  id: string;
  originalFilename: string;
  sha256: string | null;
  verdict: ScannerVerdict;
  stagedAt: string;
  enabled: boolean;
  stagedDir: string;
  quarantinedFiles: string[];
  externalToolSidecars: ExternalToolSidecar[];
  touchedVirtualPaths: string[];
  hasTexturesTdb: boolean;
  cakFiles: string[];
  unmappedCount?: number;
  runtimeStatus: 'pre-flight-passed' | 'fixable-review' | 'runtime-verified' | 'crashed-needs-review';
  verifiedAt?: string | null;
  verificationMethod?: 'log-confirmed' | 'clean-exit-confirmed' | null;
  loaderLogMatched?: boolean;
}

export interface RuntimeVerificationResult {
  status: 'verified' | 'crashed' | 'unknown' | 'no-snapshot';
  message: string;
  faultingModule: string | null;
  exceptionCode: string | null;
  crashTimestamp: string | null;
  matchedLogLines: string[];
  suspectModIds: string[];
  bisectDisableIds: string[];
  bisectSuggestion: string | null;
}

export interface ModScanReport {
  targetPath: string;
  targetName: string;
  verdict: ScannerVerdict;
  verdictLabel: string;
  confidenceNote: string;
  detectedRoot: string | null;
  format: ModSourceFormat;
  sha256: string | null;
  counts: {
    totalFiles: number;
    totalBytes: number;
    errors: number;
    warnings: number;
  };
  findings: ModFinding[];
  quarantineCandidates: string[];
  sharedTablePaths: string[];
  externalToolSidecars: ExternalToolSidecar[];
  cakInspections: CakInspectionSummary[];
  sampleEntries: Array<{ relativePath: string; size: number; mtimeIso?: string | null }>;
  scannedAt: string;
}

declare global {
  interface Window {
    gorilla: GorillaBridge;
  }
}
