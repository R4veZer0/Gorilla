import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HardDriveDownload,
  History,
  Pin,
  Play,
  RotateCcw,
  Save,
  Shield,
  ShieldCheck,
  Sparkles,
  Upload,
  WifiOff,
  Loader2,
} from 'lucide-react';
import {
  BackupEntry,
  BuildGuardStatus,
  NativeUnlockerStatus,
  OfflineProtectionStatus,
  SaveGuardMeta,
  SignaturesManifest,
  SteamDiscoveryResult,
  SystemPrerequisitesStatus,
  UnlockerCategories,
  UnlockerConfig,
} from '../types/gorilla';
import { BackupHistoryDrawer } from '../components/BackupHistoryDrawer';

interface HomePageProps {
  discovery: SteamDiscoveryResult;
  buildGuard: BuildGuardStatus;
  offlineStatus: OfflineProtectionStatus;
  unlockerConfig: UnlockerConfig;
  nativeStatus: NativeUnlockerStatus;
  systemPrerequisites: SystemPrerequisitesStatus | null;
  signatures: SignaturesManifest;
  backups: BackupEntry[];
  isBusy: boolean;
  onToggleMasterUnlocker: () => void;
  onToggleCategory: (categoryId: keyof UnlockerCategories) => void;
  onPlayOfflineNow: () => void;
  onToggleOffline: () => void;
  onCreateBackup: (options?: { label?: string; pinned?: boolean }) => Promise<void> | void;
  onRestoreLatestBackup: (
    backupId?: string,
    closeSteamFirst?: boolean
  ) => Promise<{ ok?: boolean; steamRunning?: boolean; message?: string } | void> | void;
  onMakeUnlocksPermanent: () => void;
  onImportLoaderDll: () => void;
  onGoToUpdates: () => void;
  onRefreshPrerequisites: () => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const HomePage: React.FC<HomePageProps> = ({
  discovery,
  buildGuard,
  offlineStatus,
  unlockerConfig,
  nativeStatus,
  systemPrerequisites,
  signatures,
  backups,
  isBusy,
  onToggleMasterUnlocker,
  onToggleCategory,
  onPlayOfflineNow,
  onToggleOffline,
  onCreateBackup,
  onRestoreLatestBackup,
  onMakeUnlocksPermanent,
  onImportLoaderDll,
  onGoToUpdates,
  onRefreshPrerequisites,
  onNotify,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [loaderDetailsOpen, setLoaderDetailsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [backupLabel, setBackupLabel] = useState('');
  const [pinOnBackup, setPinOnBackup] = useState(false);
  const [saveGuardMeta, setSaveGuardMeta] = useState<SaveGuardMeta | null>(null);
  const [steamRestoreWarning, setSteamRestoreWarning] = useState(false);

  const refreshSaveGuardMeta = async () => {
    try {
      const res = await window.gorilla.getSaveGuardMeta();
      setSaveGuardMeta(res);
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    void refreshSaveGuardMeta();
  }, [backups.length, historyOpen]);

  const latestBackup = backups.length > 0 ? backups[0] : null;
  const rollingCount =
    saveGuardMeta?.rollingCount ??
    backups.filter((b) => !b.pinned && b.reasonCode !== 'pre-restore').length;
  const pinnedCount = saveGuardMeta?.pinnedCount ?? backups.filter((b) => b.pinned).length;
  const enabledCount = Object.values(unlockerConfig.categories).filter(Boolean).length;

  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-8">
      {/* Build ID Update Guard Banner */}
      {buildGuard.status === 'unverified' && (
        <div className="rounded-xl bg-[#FCE100]/10 border border-[#FCE100]/40 p-4 flex items-start justify-between gap-4 shadow-fluent">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#FCE100] shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-[#FCE100]">
                Build ID Update Guard — New Game Update Detected
              </h3>
              <p className="text-xs text-white/80 mt-1 leading-relaxed">
                {buildGuard.message}
              </p>
            </div>
          </div>
          <button
            onClick={onGoToUpdates}
            className="shrink-0 px-3 py-1.5 rounded-lg bg-[#FCE100]/20 hover:bg-[#FCE100]/30 text-[#FCE100] text-xs font-semibold transition-colors"
          >
            View Build Info
          </button>
        </div>
      )}

      {buildGuard.status === 'verified' && (
        <div className="rounded-xl bg-[#6CCB5F]/10 border border-[#6CCB5F]/30 px-4 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-[#6CCB5F] shrink-0" />
            <span className="text-xs font-medium text-white/90">
              Build ID Update Guard: <strong className="text-[#6CCB5F]">Build {buildGuard.detectedBuildId}</strong> is verified and safe.
            </span>
          </div>
          <button
            onClick={onGoToUpdates}
            className="text-xs text-white/60 hover:text-white underline-offset-2 hover:underline"
          >
            Details
          </button>
        </div>
      )}

      {buildGuard.status === 'not_installed' && (
        <div className="rounded-xl bg-white/[0.04] border border-white/[0.08] px-4 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 text-white/60 shrink-0" />
            <span className="text-xs text-white/75">
              {buildGuard.message}
            </span>
          </div>
          <button
            onClick={onGoToUpdates}
            className="shrink-0 px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.12] text-xs font-medium text-white transition-colors"
          >
            Check Steam Paths
          </button>
        </div>
      )}

      {/* MASTER GAME UNLOCKER Card */}
      <section className="rounded-2xl bg-[#272727] border border-white/[0.08] shadow-fluent overflow-hidden">
        <div className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div className="flex items-start gap-4">
            <div
              className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                unlockerConfig.masterEnabled
                  ? 'bg-[#60CDFF]/15 text-[#60CDFF] border border-[#60CDFF]/30'
                  : 'bg-white/[0.06] text-white/50 border border-white/[0.08]'
              }`}
            >
              <Sparkles className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="text-lg font-semibold tracking-tight text-white">
                  MASTER GAME UNLOCKER
                </h2>
                <span
                  className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wide ${
                    unlockerConfig.masterEnabled
                      ? 'bg-[#6CCB5F]/15 text-[#6CCB5F]'
                      : 'bg-white/[0.08] text-white/50'
                  }`}
                >
                  {unlockerConfig.masterEnabled ? 'Enabled' : 'Paused'}
                </span>
              </div>
              <p className="text-sm text-white/65 mt-1">
                Instantly unlocks Superstars, Arenas, Showcase, The Island items, and Entrances for offline play.
              </p>
              {nativeStatus.mountStatus &&
                !(
                  (systemPrerequisites?.loader.status === 'missing' ||
                    systemPrerequisites?.loader.status === 'partial') &&
                  nativeStatus.mountStatus.summary.includes('Awaiting first game launch')
                ) && (
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-lg border ${
                      nativeStatus.mountStatus.mounted
                        ? 'bg-[#6CCB5F]/12 border-[#6CCB5F]/35 text-[#6CCB5F]'
                        : 'bg-[#FCE100]/12 border-[#FCE100]/35 text-[#FCE100]'
                    }`}
                    title={nativeStatus.mountStatus.detail ?? undefined}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{nativeStatus.mountStatus.summary}</span>
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Big Single-Click Toggle Switch + Make Unlocks Permanent + Import Loader DLL */}
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onImportLoaderDll}
              disabled={isBusy}
              title="Import DataCtrlLink.dll, CakeHook, or dinput8.dll"
              className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.1] text-white/85 text-xs font-semibold transition-all disabled:opacity-40"
            >
              <Upload className="w-3.5 h-3.5 text-[#60CDFF]" />
              <span>Import Loader DLL</span>
            </button>

            <button
              type="button"
              onClick={onMakeUnlocksPermanent}
              disabled={isBusy || !unlockerConfig.masterEnabled}
              title="Backs up your save, writes permanent save unlock flags, and bakes mods_override.cak"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#6CCB5F]/15 hover:bg-[#6CCB5F]/25 border border-[#6CCB5F]/40 text-[#6CCB5F] text-xs font-bold tracking-wide transition-all disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {isBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <HardDriveDownload className="w-4 h-4" />
              )}
              <span>MAKE UNLOCKS PERMANENT</span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={unlockerConfig.masterEnabled}
              onClick={onToggleMasterUnlocker}
              disabled={isBusy}
              className={`relative inline-flex h-9 w-16 shrink-0 cursor-pointer items-center rounded-full border-2 transition-colors duration-200 focus:outline-none disabled:opacity-50 ${
                unlockerConfig.masterEnabled
                  ? 'bg-[#60CDFF] border-[#60CDFF]'
                  : 'bg-[#3A3A3A] border-white/15'
              }`}
            >
              <span
                className={`inline-block h-7 w-7 transform rounded-full shadow-md transition-transform duration-200 ${
                  unlockerConfig.masterEnabled
                    ? 'translate-x-7 bg-[#111111]'
                    : 'translate-x-1 bg-white/80'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Expandable Customize Categories Drawer */}
        <div className="border-t border-white/[0.06] bg-[#222222]/60">
          <button
            type="button"
            onClick={() => setDrawerOpen((prev) => !prev)}
            className="w-full px-6 py-3 flex items-center justify-between text-xs font-medium text-white/75 hover:text-white hover:bg-white/[0.03] transition-colors"
          >
            <span>
              Customize Categories ({enabledCount} of {signatures.categories.length} active)
            </span>
            {drawerOpen ? (
              <ChevronUp className="w-4 h-4 text-white/60" />
            ) : (
              <ChevronDown className="w-4 h-4 text-white/60" />
            )}
          </button>

          {drawerOpen && (
            <div className="px-6 pb-5 pt-2 grid grid-cols-1 md:grid-cols-2 gap-3">
              {signatures.categories.map((cat) => {
                const isOn = unlockerConfig.categories[cat.id];
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => onToggleCategory(cat.id)}
                    disabled={!unlockerConfig.masterEnabled || isBusy}
                    className={`text-left p-3.5 rounded-xl border transition-all flex items-center justify-between gap-3 ${
                      !unlockerConfig.masterEnabled
                        ? 'opacity-45 cursor-not-allowed bg-white/[0.02] border-white/[0.05]'
                        : isOn
                        ? 'bg-white/[0.05] border-[#60CDFF]/35 hover:bg-white/[0.08]'
                        : 'bg-white/[0.02] border-white/[0.07] hover:bg-white/[0.04]'
                    }`}
                  >
                    <div>
                      <div className="text-sm font-medium text-white">{cat.label}</div>
                      <div className="text-xs text-white/55 mt-0.5 leading-snug">
                        {cat.description}
                      </div>
                    </div>
                    <div
                      className={`w-10 h-6 rounded-full shrink-0 flex items-center p-0.5 transition-colors ${
                        isOn && unlockerConfig.masterEnabled
                          ? 'bg-[#60CDFF]'
                          : 'bg-white/15'
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-full transition-transform ${
                          isOn && unlockerConfig.masterEnabled
                            ? 'translate-x-4 bg-[#111111]'
                            : 'translate-x-0 bg-white/80'
                        }`}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Auto-Detected Loader (dinput8.dll + plugins\) Card */}
      {systemPrerequisites?.loader && (
        <section
          className={`rounded-2xl border p-4 shadow-fluent transition-all ${
            systemPrerequisites.loader.status === 'installed'
              ? 'bg-[#232A24] border-[#6CCB5F]/30'
              : systemPrerequisites.loader.status === 'mismatch'
              ? 'bg-[#2D2222] border-red-400/40'
              : 'bg-[#2A261C] border-[#FCE100]/40'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              {systemPrerequisites.loader.status === 'installed' ? (
                <CheckCircle2 className="w-5 h-5 text-[#6CCB5F] shrink-0" />
              ) : (
                <AlertTriangle
                  className={`w-5 h-5 shrink-0 ${
                    systemPrerequisites.loader.status === 'mismatch' ? 'text-red-400' : 'text-[#FCE100]'
                  }`}
                />
              )}
              <div>
                <div className="text-xs font-semibold text-white">
                  {systemPrerequisites.loader.status === 'installed' &&
                    `Loader Active: ${systemPrerequisites.loader.loaderName || 'dinput8.dll'} (${systemPrerequisites.loader.pluginFiles.length} plugin${systemPrerequisites.loader.pluginFiles.length === 1 ? '' : 's'})`}
                  {systemPrerequisites.loader.status === 'mismatch' &&
                    'Loader Build Mismatch Detected'}
                  {systemPrerequisites.loader.status === 'partial' &&
                    `Loader Setup Incomplete — Missing ${systemPrerequisites.loader.missingPiece}`}
                  {systemPrerequisites.loader.status === 'missing' &&
                    'Loader Setup Required — dinput8.dll & plugins\\ Not Found'}
                </div>
                {systemPrerequisites.loader.status === 'mismatch' && systemPrerequisites.loader.mismatchReason && (
                  <p className="text-[11px] text-red-300 mt-0.5 font-mono">
                    {systemPrerequisites.loader.mismatchReason}
                  </p>
                )}
                {systemPrerequisites.loader.auroraForgeInstalled &&
                  systemPrerequisites.loader.status !== 'installed' && (
                  <p className="text-[11px] text-[#60CDFF] mt-0.5">
                    AuroraForge desktop app detected on this PC — deploy or copy its dinput8.dll + plugins\ into your WWE 2K26 folder.
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {systemPrerequisites.loader.status === 'installed' && (
                <button
                  type="button"
                  onClick={() => setLoaderDetailsOpen((v) => !v)}
                  className="px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white"
                >
                  {loaderDetailsOpen ? 'Hide Details' : 'Details / Manage'}
                </button>
              )}
              {systemPrerequisites.loader.status !== 'installed' && (
                <>
                  <button
                    type="button"
                    onClick={() => window.gorilla.openPluginsFolder()}
                    className="px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white"
                  >
                    Open plugins\ Folder
                  </button>
                  <button
                    type="button"
                    onClick={onImportLoaderDll}
                    disabled={isBusy}
                    className="px-3 py-1.5 rounded-lg bg-[#60CDFF] hover:bg-[#7AD6FF] text-[#111111] text-xs font-bold"
                  >
                    Import Loader DLL
                  </button>
                </>
              )}
              {(systemPrerequisites.loader.status === 'mismatch' ||
                (systemPrerequisites.loader.status === 'installed' && loaderDetailsOpen)) && (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await window.gorilla.rollbackRemoveLoader();
                    onNotify(res.ok ? 'success' : 'error', res.message);
                    onRefreshPrerequisites();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-400/35 text-xs font-semibold text-red-300"
                >
                  Rollback / Remove Loader
                </button>
              )}
            </div>
          </div>

          {((systemPrerequisites.loader.status === 'installed' && loaderDetailsOpen) ||
            systemPrerequisites.loader.status === 'missing' ||
            systemPrerequisites.loader.status === 'partial') && (
            <div className="mt-3 pt-3 border-t border-white/[0.08] text-[11px] text-white/70 space-y-1.5">
              {systemPrerequisites.loader.status === 'installed' ? (
                <div>
                  <span className="font-semibold text-white/85">Detected Plugins:</span>{' '}
                  <span className="font-mono">{systemPrerequisites.loader.pluginFiles.join(', ')}</span>
                </div>
              ) : (
                <>
                  <div>
                    <span className="font-semibold text-white/85">Where to Get It:</span> Use your compatible third-party WWE 2K26 CakeHook / AuroraForge loader package (not bundled with Gorilla Studio).
                  </div>
                  <div>
                    <span className="font-semibold text-white/85">Where to Place It:</span> Copy <code>dinput8.dll</code> and the <code>plugins\</code> folder into{' '}
                    <code className="text-[#60CDFF]">{discovery.gameInstallPath || '<WWE 2K26 Folder>'}</code>.
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      )}

      {/* Two-Column Action Cards: Offline Launcher + Universe Save Guard */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* One-Click Offline Lock & Launcher */}
        <section className="rounded-2xl bg-[#272727] border border-white/[0.08] p-6 shadow-fluent flex flex-col justify-between gap-5">
          <div>
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                    offlineStatus.isOfflineProtected
                      ? 'bg-[#6CCB5F]/15 text-[#6CCB5F]'
                      : 'bg-[#FCE100]/15 text-[#FCE100]'
                  }`}
                >
                  <Shield className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-white">
                    Denuvo-Safe Offline Launcher
                  </h3>
                  <p className="text-xs text-white/55">
                    Starts Steam Offline Mode & prevents Cloud save overwrites
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-5 space-y-2.5">
              <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                <span className="text-xs font-medium text-white/80">
                  Windows Firewall (2K Block)
                </span>
                <span
                  className={`text-xs font-bold ${
                    offlineStatus.firewallOutboundBlocked ? 'text-[#6CCB5F]' : 'text-[#FCE100]'
                  }`}
                >
                  {offlineStatus.firewallOutboundBlocked ? 'BLOCKING 2K SERVERS' : 'UNBLOCKED'}
                </span>
              </div>

              <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                <span className="text-xs font-medium text-white/80">
                  Steam Cloud Save Guard
                </span>
                <span
                  className={`text-xs font-semibold ${
                    offlineStatus.isFirewallAirGapped ? 'text-[#6CCB5F]' : 'text-[#FCE100]'
                  }`}
                >
                  {offlineStatus.isFirewallAirGapped ? 'Protected (Cloud Off)' : 'Cloud Active'}
                </span>
              </div>

              <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                <span className="text-xs font-medium text-white/80">
                  Steam Offline Mode
                </span>
                <span
                  className={`text-xs font-semibold ${
                    offlineStatus.steamOfflineModeEnabled ? 'text-[#6CCB5F]' : 'text-[#FCE100]'
                  }`}
                >
                  {offlineStatus.steamOfflineModeEnabled ? 'Enabled' : 'Not Set'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <button
              type="button"
              onClick={onPlayOfflineNow}
              disabled={isBusy}
              className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#60CDFF] hover:bg-[#75D4FF] text-[#111111] font-bold text-sm shadow-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {isBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Play className="w-4 h-4 fill-current" />
              )}
              <span>PLAY OFFLINE NOW</span>
            </button>

            <button
              type="button"
              onClick={onToggleOffline}
              disabled={isBusy || !discovery.gameExePath}
              className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.1] text-white text-xs font-semibold transition-all disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <WifiOff className="w-4 h-4" />
              <span>{offlineStatus.isOfflineProtected ? 'Unlock' : 'GO OFFLINE'}</span>
            </button>
          </div>
        </section>

        {/* Full Save Guard (CAS, Universe & All Modes) */}
        <section className="rounded-2xl bg-[#272727] border border-white/[0.08] p-6 shadow-fluent flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#60CDFF]/15 text-[#60CDFF] flex items-center justify-center">
                  <History className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-white">
                    Full Save Guard (CAS, Universe &amp; All Modes)
                  </h3>
                  <p className="text-xs text-white/55">
                    Auto-zips <code className="text-[#60CDFF]">3717070\</code> before launch &amp; after exit (last 15 rolling + pinned)
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-white/[0.07] text-white/80">
                  {rollingCount} / 15 Rolling
                </span>
                {pinnedCount > 0 && (
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-[#60CDFF]/15 text-[#60CDFF]">
                    {pinnedCount} Pinned
                  </span>
                )}
              </div>
            </div>

            <div className="mt-4 p-3.5 rounded-xl bg-white/[0.03] border border-white/[0.06]">
              {latestBackup ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <span>
                        {latestBackup.label
                          ? latestBackup.label
                          : 'Latest Snapshot Ready'}
                      </span>
                      {latestBackup.pinned && (
                        <Pin className="w-3 h-3 text-[#60CDFF]" />
                      )}
                    </span>
                    <span className="text-[11px] text-white/55">
                      {formatBytes(latestBackup.sizeBytes)} • {latestBackup.fileCount} files
                    </span>
                  </div>
                  <div className="text-xs text-white/65">
                    {new Date(latestBackup.createdAt).toLocaleString()} ({latestBackup.reason})
                  </div>
                </div>
              ) : (
                <div className="text-xs text-white/60">
                  {discovery.userdataSavePath
                    ? 'No backups yet. A backup is created automatically on launch, exit, or manual save.'
                    : 'Waiting to detect your WWE 2K26 save folder.'}
                </div>
              )}
            </div>

            {/* Optional Label + Pin Controls */}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={backupLabel}
                onChange={(e) => setBackupLabel(e.target.value)}
                placeholder='Optional label (e.g. "Main CAS Safe")'
                className="flex-1 min-w-[160px] px-3 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.1] text-xs text-white placeholder:text-white/35 focus:outline-none focus:border-[#60CDFF]/60"
              />
              <label className="inline-flex items-center gap-1.5 text-xs text-white/75 cursor-pointer select-none px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08]">
                <input
                  type="checkbox"
                  checked={pinOnBackup}
                  onChange={(e) => setPinOnBackup(e.target.checked)}
                  className="accent-[#60CDFF]"
                />
                <Pin className="w-3 h-3 text-[#60CDFF]" />
                <span>Pin</span>
              </label>
            </div>

            {steamRestoreWarning && (
              <div className="mt-3 p-3 rounded-xl bg-[#FCE100]/12 border border-[#FCE100]/35 flex items-center justify-between gap-2 text-xs text-[#FCE100]">
                <span>Steam is running and may overwrite restored files.</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={async () => {
                      setSteamRestoreWarning(false);
                      await onRestoreLatestBackup(undefined, true);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-[#FCE100] text-black font-semibold text-[11px]"
                  >
                    Close Steam &amp; Restore
                  </button>
                  <button
                    type="button"
                    onClick={() => setSteamRestoreWarning(false)}
                    className="px-2 py-1 rounded-lg bg-white/[0.08] text-white/80 text-[11px]"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={async () => {
                const res = await onRestoreLatestBackup(undefined, false);
                if (res && !res.ok && res.steamRunning) {
                  setSteamRestoreWarning(true);
                }
              }}
              disabled={isBusy || backups.length === 0 || !discovery.userdataSavePath}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.09] hover:bg-white/[0.15] border border-white/[0.12] text-white font-semibold text-xs transition-all disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restore Latest</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                await onCreateBackup({
                  label: backupLabel.trim() || undefined,
                  pinned: pinOnBackup,
                });
                setBackupLabel('');
                setPinOnBackup(false);
                await refreshSaveGuardMeta();
              }}
              disabled={isBusy || !discovery.userdataSavePath}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#60CDFF]/15 hover:bg-[#60CDFF]/25 border border-[#60CDFF]/35 text-[#60CDFF] text-xs font-semibold transition-all disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Back Up Now</span>
            </button>

            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-white/85 text-xs font-semibold transition-all"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#6CCB5F]" />
              <span>History &amp; Verify</span>
            </button>
          </div>
        </section>
      </div>

      <BackupHistoryDrawer
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        backups={backups}
        meta={saveGuardMeta}
        isBusy={isBusy}
        onRestoreBackup={async (backupId, closeSteamFirst) => {
          await onRestoreLatestBackup(backupId, closeSteamFirst);
          await refreshSaveGuardMeta();
        }}
        onTogglePin={async (backupId) => {
          const res = await window.gorilla.togglePinBackup(backupId);
          setSaveGuardMeta(res.meta);
          onNotify(res.ok ? 'success' : 'error', res.message);
        }}
        onVerifyBackup={async (backupId) => {
          return window.gorilla.verifyBackupIntegrity(backupId);
        }}
        onOpenFolder={async (backupId) => {
          await window.gorilla.openBackupFolder(backupId);
        }}
        onExportZip={async (backupId) => {
          const res = await window.gorilla.exportBackupZip(backupId);
          if (res.ok) onNotify('success', res.message);
        }}
        onPickMirrorDir={async () => {
          const res = await window.gorilla.pickMirrorBackupsDir();
          setSaveGuardMeta(res.meta);
          if (res.ok) onNotify('success', res.message);
        }}
        onClearMirrorDir={async () => {
          const res = await window.gorilla.clearMirrorBackupsDir();
          setSaveGuardMeta(res.meta);
          onNotify('success', res.message);
        }}
        onCopyResourceSync={async () => {
          const res = await window.gorilla.copyResourceSyncCache();
          onNotify(res.ok ? 'success' : 'error', res.message);
        }}
      />
    </div>
  );
};
