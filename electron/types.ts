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

export interface StagedModManifest {
  id: string;
  originalFilename: string;
  sha256: string | null;
  verdict: 'compatible' | 'fixable' | 'incompatible';
  stagedAt: string;
  enabled: boolean;
  stagedDir: string;
  quarantinedFiles: string[];
  externalToolSidecars: Array<{
    relativePath: string;
    kind: 'tribute-arenaprofile' | 'tribute-propmaps' | 'boothlab-booth';
    valid: boolean;
    summary: string;
    metadata: Record<string, string | number | boolean | null>;
  }>;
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
  warnings?: string[];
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
