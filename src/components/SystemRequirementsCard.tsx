import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FolderOpen,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wrench,
} from 'lucide-react';
import {
  OfflineProtectionStatus,
  SteamDiscoveryResult,
  SystemPrerequisitesStatus,
} from '../types/gorilla';

interface SystemRequirementsCardProps {
  discovery: SteamDiscoveryResult | null;
  offlineStatus: OfflineProtectionStatus | null;
  prerequisites: SystemPrerequisitesStatus | null;
  onRefreshPrerequisites: () => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
  onConfigChanged: () => void;
}

export const SystemRequirementsCard: React.FC<SystemRequirementsCardProps> = ({
  discovery,
  offlineStatus,
  prerequisites: status,
  onRefreshPrerequisites,
  onNotify,
  onConfigChanged,
}) => {
  const [busy, setBusy] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [showManualFirewall, setShowManualFirewall] = useState(false);
  const [showLoaderDetails, setShowLoaderDetails] = useState(false);
  const [showVcDetails, setShowVcDetails] = useState(false);
  const [showRadDetails, setShowRadDetails] = useState(false);

  const refresh = async () => {
    try {
      setBusy(true);
      await onRefreshPrerequisites();
    } finally {
      setBusy(false);
    }
  };

  const handlePickGameFolder = async () => {
    setFolderError(null);
    const res = await window.gorilla.pickGameFolder();
    if (!res.ok) {
      if (res.message !== 'Cancelled.') {
        setFolderError(res.message);
        onNotify('error', res.message);
      }
      return;
    }
    onNotify('success', res.message);
    onConfigChanged();
    await refresh();
  };

  const handlePickSaveFolder = async () => {
    const res = await window.gorilla.pickSaveFolder();
    if (!res.ok) {
      if (res.message !== 'Cancelled.') onNotify('error', res.message);
      return;
    }
    onNotify('success', res.message);
    onConfigChanged();
    await refresh();
  };

  const handleSelectSteamAccount = async (savePath: string) => {
    const res = await window.gorilla.selectSteamAccount(savePath);
    if (res.ok) {
      onNotify('success', res.message);
      onConfigChanged();
      await refresh();
    } else {
      onNotify('error', res.message);
    }
  };

  const handleResetAutoDetect = async () => {
    setFolderError(null);
    const res = await window.gorilla.resetPathsAutoDetect();
    if (res.ok) {
      onNotify('success', res.message);
      onConfigChanged();
      await refresh();
    }
  };

  const handleQuarantineLoaders = async () => {
    const res = await window.gorilla.quarantineConflictingLoaders();
    onNotify(res.ok ? 'success' : 'error', res.message);
    await refresh();
  };

  const handleRollbackLoader = async () => {
    const res = await window.gorilla.rollbackRemoveLoader();
    onNotify(res.ok ? 'success' : 'error', res.message);
    await refresh();
  };

  const handlePickRadExe = async () => {
    const res = await window.gorilla.pickRadToolsExe();
    if (res.ok) {
      onNotify('success', res.message);
      await refresh();
    } else if (res.message !== 'Cancelled.') {
      onNotify('error', res.message);
    }
  };

  const handleFirewallToggle = async (enable: boolean) => {
    try {
      setBusy(true);
      const res = enable
        ? await window.gorilla.goOffline()
        : await window.gorilla.disableOffline();
      if (res.ok) {
        onNotify('success', res.message);
        onConfigChanged();
      } else {
        setShowManualFirewall(true);
        onNotify('error', `${res.message} (You can use Manual Firewall Steps below if UAC was cancelled.)`);
      }
    } catch (err) {
      setShowManualFirewall(true);
      onNotify('error', `Firewall update cancelled or failed: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const exePath = discovery?.gameExePath || '<WWE2K26_FOLDER>\\WWE2K26_x64.exe';
  const manualBlockCmd = `netsh advfirewall firewall add rule name="Gorilla_WWE2K26_OfflineBlock" dir=out action=block program="${exePath}" enable=yes profile=any`;
  const manualUnblockCmd = `netsh advfirewall firewall delete rule name="Gorilla_WWE2K26_OfflineBlock"`;

  return (
    <section className="rounded-2xl bg-[#272727] border border-white/[0.08] p-6 shadow-fluent space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#60CDFF]/15 text-[#60CDFF] flex items-center justify-center">
            <Wrench className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-white">System Requirements &amp; Setup</h3>
            <p className="text-xs text-white/55">
              Auto-detected Steam paths, Loader DLL, Visual C++ x64, RAD Video Tools, and scoped Firewall UAC
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {(discovery?.manualGameDir || discovery?.manualSaveDir) && (
            <button
              type="button"
              onClick={handleResetAutoDetect}
              disabled={busy}
              className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-white/80"
            >
              Reset to Auto-Detect
            </button>
          )}
          <button
            type="button"
            onClick={refresh}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-white"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            <span>Re-check</span>
          </button>
        </div>
      </div>

      {/* 1. Game Folder & Save Folder Pickers */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl bg-[#1C1C1C] border border-white/[0.06] p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-white">WWE 2K26 Game Folder</span>
            {status?.gameFolder.valid ? (
              <span className="text-[11px] font-semibold text-[#6CCB5F]">READY</span>
            ) : (
              <span className="text-[11px] font-semibold text-[#FCE100]">NOT FOUND</span>
            )}
          </div>
          <p className="text-[11px] font-mono text-white/60 break-all">
            {discovery?.gameInstallPath || 'Not detected'}
          </p>
          {folderError && <p className="text-[11px] text-red-400">{folderError}</p>}
          <button
            type="button"
            onClick={handlePickGameFolder}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white"
          >
            <FolderOpen className="w-3.5 h-3.5 text-[#60CDFF]" />
            <span>Choose WWE 2K26 Folder</span>
          </button>
        </div>

        <div className="rounded-xl bg-[#1C1C1C] border border-white/[0.06] p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-white">SteamID Save Folder (Universe Save Guard)</span>
            {status?.saveFolder.valid ? (
              <span className="text-[11px] font-semibold text-[#6CCB5F]">READY</span>
            ) : (
              <span className="text-[11px] font-semibold text-[#FCE100]">NOT FOUND</span>
            )}
          </div>
          {discovery && discovery.steamAccounts && discovery.steamAccounts.length > 1 && (
            <select
              value={discovery.userdataSavePath || ''}
              onChange={(e) => handleSelectSteamAccount(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#141414] border border-white/[0.1] text-xs text-white"
            >
              {discovery.steamAccounts.map((acc) => (
                <option key={acc.accountId} value={acc.savePath}>
                  {acc.personaName ? `${acc.personaName} (${acc.accountId})` : `SteamID ${acc.accountId}`}
                </option>
              ))}
            </select>
          )}
          <p className="text-[11px] font-mono text-white/60 break-all">
            {discovery?.userdataSavePath || 'Not detected'}
          </p>
          <button
            type="button"
            onClick={handlePickSaveFolder}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white"
          >
            <FolderOpen className="w-3.5 h-3.5 text-[#60CDFF]" />
            <span>Choose Save Folder Manually</span>
          </button>
        </div>
      </div>

      {/* 2. Auto-Detected Loader (dinput8.dll + plugins\) + Visual C++ x64 + RAD Video Tools */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Loader */}
        <div className="rounded-xl bg-[#1C1C1C] border border-white/[0.06] p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white">Mod Loader (dinput8.dll)</span>
            {status?.loader.status === 'installed' ? (
              <span className="text-[11px] font-semibold text-[#6CCB5F]">INSTALLED</span>
            ) : status?.loader.status === 'mismatch' ? (
              <span className="text-[11px] font-semibold text-red-400">MISMATCH</span>
            ) : status?.loader.status === 'partial' ? (
              <span className="text-[11px] font-semibold text-[#FCE100]">PARTIAL</span>
            ) : (
              <span className="text-[11px] font-semibold text-[#FCE100]">MISSING</span>
            )}
          </div>
          {status?.loader.status === 'installed' ? (
            <>
              <p className="text-[11px] text-white/70">
                {status.loader.loaderName} • {status.loader.pluginFiles.length} plugin(s)
              </p>
              <button
                type="button"
                onClick={() => setShowLoaderDetails((v) => !v)}
                className="text-[11px] text-[#60CDFF] hover:underline"
              >
                {showLoaderDetails ? 'Hide Details' : 'Details / Manage'}
              </button>
              {showLoaderDetails && (
                <div className="space-y-2 pt-1 text-[10px] text-white/60">
                  <div className="font-mono break-all">{status.loader.pluginFiles.join(', ')}</div>
                  <button
                    type="button"
                    onClick={handleRollbackLoader}
                    className="px-2.5 py-1 rounded bg-red-500/20 text-red-300 font-semibold"
                  >
                    Rollback / Remove Loader
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="space-y-2 text-[11px] text-white/65">
              {status?.loader.status === 'mismatch' && (
                <p className="text-red-300 font-mono text-[10px]">{status.loader.mismatchReason}</p>
              )}
              {status?.loader.status === 'partial' && (
                <p className="text-[#FCE100]">Missing: {status.loader.missingPiece}</p>
              )}
              {status?.loader.status === 'missing' && (
                <p>Place <code>dinput8.dll</code> + <code>plugins\</code> in your WWE 2K26 folder.</p>
              )}
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => window.gorilla.openPluginsFolder()}
                  className="px-2.5 py-1 rounded bg-white/[0.08] text-[11px] text-white"
                >
                  Open plugins\
                </button>
                {status?.loader.status === 'mismatch' && (
                  <button
                    type="button"
                    onClick={handleRollbackLoader}
                    className="px-2.5 py-1 rounded bg-red-500/20 text-red-300 text-[11px] font-semibold"
                  >
                    Rollback / Remove
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Visual C++ v14 (x64) */}
        <div className="rounded-xl bg-[#1C1C1C] border border-white/[0.06] p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white">Visual C++ v14 (x64)</span>
            {status?.vcRedist.status === 'installed' ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#6CCB5F]">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{status.vcRedist.version || 'Installed'}</span>
              </span>
            ) : status?.vcRedist.status === 'incomplete' ? (
              <span className="text-[11px] font-semibold text-[#FCE100]">INCOMPLETE</span>
            ) : (
              <span className="text-[11px] font-semibold text-[#FCE100]">MISSING</span>
            )}
          </div>
          {status?.vcRedist.status === 'installed' ? (
            <>
              <p className="text-[11px] text-white/60">
                All 3 x64 DLLs verified in System32.
              </p>
              <button
                type="button"
                onClick={() => setShowVcDetails((v) => !v)}
                className="text-[11px] text-[#60CDFF] hover:underline"
              >
                {showVcDetails ? 'Hide Details' : 'Details'}
              </button>
              {showVcDetails && (
                <div className="text-[10px] font-mono text-white/55">
                  vcruntime140.dll, vcruntime140_1.dll, msvcp140.dll (Bld {status.vcRedist.bld || '?'})
                </div>
              )}
            </>
          ) : (
            <div className="space-y-2">
              {status?.vcRedist.status === 'incomplete' && (
                <p className="text-[11px] text-[#FCE100]">
                  Missing: {status.vcRedist.missingDlls.join(', ')}. Update/repair VC++ x64.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => window.gorilla.openExternalUrl('https://aka.ms/vc14/vc_redist.x64.exe')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#FCE100]/15 text-[11px] font-semibold text-[#FCE100]"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Download from Microsoft</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* RAD Video Tools */}
        <div className="rounded-xl bg-[#1C1C1C] border border-white/[0.06] p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white">RAD Video Tools (.bk2)</span>
            {status?.radTools.status === 'installed' ? (
              <span className="text-[11px] font-semibold text-[#6CCB5F]">
                INSTALLED ({status.radTools.source?.toUpperCase()})
              </span>
            ) : (
              <span className="text-[11px] font-semibold text-white/60">ON-DEMAND</span>
            )}
          </div>
          {status?.radTools.status === 'installed' ? (
            <>
              <p className="text-[10px] font-mono text-white/60 break-all">
                {status.radTools.executablePath}
              </p>
              <button
                type="button"
                onClick={() => setShowRadDetails((v) => !v)}
                className="text-[11px] text-[#60CDFF] hover:underline"
              >
                {showRadDetails ? 'Hide Options' : 'Locate Different Copy'}
              </button>
              {showRadDetails && (
                <button
                  type="button"
                  onClick={handlePickRadExe}
                  className="block px-2.5 py-1 rounded bg-white/[0.08] text-[11px] text-white"
                >
                  Browse radvideo64.exe / binkc.exe...
                </button>
              )}
            </>
          ) : (
            <div className="space-y-2 text-[11px] text-white/60">
              {status?.radTools.manualWarning && (
                <p className="text-[#FCE100] text-[10px]">{status.radTools.manualWarning}</p>
              )}
              <p>Downloads automatically on first video encode, or locate an existing install:</p>
              <button
                type="button"
                onClick={handlePickRadExe}
                className="px-2.5 py-1 rounded bg-white/[0.08] text-[11px] text-white font-semibold"
              >
                Locate RAD Video Tools...
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 3. Conflicting Loaders & Scoped Firewall UAC */}
      <div className="rounded-xl bg-[#1C1C1C] border border-white/[0.06] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {offlineStatus?.isFirewallAirGapped ? (
              <ShieldCheck className="w-4 h-4 text-[#6CCB5F]" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-[#FCE100]" />
            )}
            <span className="text-xs font-semibold text-white">
              2K Server Firewall Block (On-Demand UAC):{' '}
              <span className={offlineStatus?.isFirewallAirGapped ? 'text-[#6CCB5F]' : 'text-[#FCE100]'}>
                {offlineStatus?.isFirewallAirGapped ? 'BLOCKED (OFFLINE)' : 'UNBLOCKED'}
              </span>
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            {status && status.conflictingLoaders.length > 0 && (
              <button
                type="button"
                onClick={handleQuarantineLoaders}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FCE100]/15 border border-[#FCE100]/30 text-[#FCE100] text-xs font-semibold"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Quarantine {status.conflictingLoaders.length} Plugin(s)</span>
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await window.gorilla.setupFirewallTasks();
                  onNotify(res.ok ? 'success' : 'error', res.message);
                  onConfigChanged();
                } finally {
                  setBusy(false);
                }
              }}
              className="px-3 py-1.5 rounded-lg bg-[#60CDFF]/15 hover:bg-[#60CDFF]/25 border border-[#60CDFF]/30 text-[#60CDFF] text-xs font-semibold disabled:opacity-40"
            >
              Setup / Repair Firewall Tasks (1-Time UAC)
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleFirewallToggle(true)}
              className="px-3 py-1.5 rounded-lg bg-[#6CCB5F] hover:bg-[#7AD66E] text-[#111111] text-xs font-bold disabled:opacity-40"
            >
              Go Offline / Block 2K Servers
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleFirewallToggle(false)}
              className="px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-white text-xs font-semibold disabled:opacity-40"
            >
              Go Online / Unblock
            </button>
            <button
              type="button"
              onClick={() => setShowManualFirewall((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.05] text-[11px] text-white/75 hover:text-white"
            >
              <span>Manual Firewall Steps</span>
              {showManualFirewall ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {showManualFirewall && (
          <div className="rounded-lg bg-[#141414] border border-white/[0.08] p-3 space-y-2 text-[11px] text-white/70">
            <p>Run in an Administrator Command Prompt if UAC was declined or you are on a non-admin account:</p>
            <div className="flex items-center justify-between gap-2 bg-black/50 p-2 rounded font-mono text-[10px] text-[#60CDFF]">
              <span className="truncate">{manualBlockCmd}</span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(manualBlockCmd);
                  onNotify('success', 'Copied Block command.');
                }}
                className="p-1 rounded hover:bg-white/10 shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 bg-black/50 p-2 rounded font-mono text-[10px] text-white/75">
              <span className="truncate">{manualUnblockCmd}</span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(manualUnblockCmd);
                  onNotify('success', 'Copied Unblock command.');
                }}
                className="p-1 rounded hover:bg-white/10 shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-[10px] text-white/50">
              Note: Players manage Windows SmartScreen &amp; Microsoft Defender exclusions for third-party <code>dinput8.dll</code> loaders themselves.
            </p>
          </div>
        )}

        {status && (
          <div className="flex flex-wrap gap-2 pt-1 text-[10px] font-mono">
            <span className={`px-2 py-1 rounded ${status.oodleDll.exists ? 'bg-[#6CCB5F]/15 text-[#6CCB5F]' : 'bg-red-500/15 text-red-300'}`}>
              oo2core_9_win64.dll: {status.oodleDll.exists ? 'OK' : 'MISSING'}
            </span>
            <span className={`px-2 py-1 rounded ${status.modsOverrideCak.exists ? 'bg-[#6CCB5F]/15 text-[#6CCB5F]' : 'bg-white/10 text-white/60'}`}>
              mods_override.cak: {status.modsOverrideCak.exists ? `${(status.modsOverrideCak.bytes / (1024 * 1024)).toFixed(1)} MB` : 'NOT BAKED YET'}
            </span>
            <span className={`px-2 py-1 rounded ${status.tools.ffmpeg ? 'bg-[#6CCB5F]/15 text-[#6CCB5F]' : 'bg-[#FCE100]/15 text-[#FCE100]'}`}>
              ffmpeg: {status.tools.ffmpeg ? 'OK' : 'MISSING'}
            </span>
            <span className={`px-2 py-1 rounded ${status.tools.texconv ? 'bg-[#6CCB5F]/15 text-[#6CCB5F]' : 'bg-[#FCE100]/15 text-[#FCE100]'}`}>
              texconv: {status.tools.texconv ? 'OK' : 'MISSING'}
            </span>
          </div>
        )}
      </div>
    </section>
  );
};
