import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FileText,
  FolderOpen,
  HardDrive,
  RefreshCw,
  ShieldCheck,
  Upload,
  Loader2,
  Save,
  ExternalLink,
  Info,
} from 'lucide-react';
import {
  BuildGuardStatus,
  NativeUnlockerStatus,
  OfflineProtectionStatus,
  SignaturesManifest,
  SteamDiscoveryResult,
  SystemPrerequisitesStatus,
} from '../types/gorilla';
import { SystemRequirementsCard } from '../components/SystemRequirementsCard';

interface UpdatesPageProps {
  discovery: SteamDiscoveryResult;
  buildGuard: BuildGuardStatus;
  signatures: SignaturesManifest;
  nativeStatus: NativeUnlockerStatus;
  offlineStatus: OfflineProtectionStatus;
  systemPrerequisites: SystemPrerequisitesStatus | null;
  isBusy: boolean;
  onRescan: () => void;
  onSetGameFolder: () => void;
  onImportLoaderDll: () => void;
  onOpenFolder: (path: string) => void;
  onUpdateSignatures: (manifest: SignaturesManifest) => Promise<void>;
  onRefreshLog: () => Promise<void>;
  onRefreshPrerequisites: () => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export const UpdatesPage: React.FC<UpdatesPageProps> = ({
  discovery,
  buildGuard,
  signatures,
  nativeStatus,
  offlineStatus,
  systemPrerequisites,
  isBusy,
  onRescan,
  onSetGameFolder,
  onImportLoaderDll,
  onOpenFolder,
  onUpdateSignatures,
  onRefreshLog,
  onRefreshPrerequisites,
  onNotify,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [buildIdInput, setBuildIdInput] = useState(
    discovery.buildId || signatures.verifiedBuilds[0]?.buildId || '26478166'
  );
  const [jsonInput, setJsonInput] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);

  const activeBuildKey =
    (discovery.buildId && signatures.aobSignaturesByBuild?.[discovery.buildId]
      ? discovery.buildId
      : Object.keys(signatures.aobSignaturesByBuild || {})[0]) || '26478166';
  const currentAobs = signatures.aobSignaturesByBuild?.[activeBuildKey] || [];

  const handleImportJsonFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setJsonInput(String(reader.result || ''));
      setParseError(null);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleApplySignatures = async () => {
    setParseError(null);
    if (!jsonInput.trim()) {
      setParseError('Paste AoB signature JSON or import a .json file first.');
      return;
    }

    try {
      const parsed = JSON.parse(jsonInput);

      // Case 1: Full SignaturesManifest JSON
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.aobSignaturesByBuild) {
        await onUpdateSignatures(parsed as SignaturesManifest);
        setJsonInput('');
        return;
      }

      // Case 2: Array of AoB signature entries for buildIdInput
      const targetBuild = buildIdInput.trim() || activeBuildKey;
      const entries = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray(parsed.signatures)
        ? parsed.signatures
        : null;

      if (!entries) {
        setParseError(
          'JSON must be either a full signatures.json object or an array of AoB signature objects.'
        );
        return;
      }

      const existingBuilds = signatures.verifiedBuilds || [];
      const hasBuildMeta = existingBuilds.some((b) => b.buildId === targetBuild);
      const nextVerifiedBuilds = hasBuildMeta
        ? existingBuilds
        : [
            {
              buildId: targetBuild,
              label: `WWE 2K26 Build ${targetBuild}`,
              verifiedAt: new Date().toISOString().slice(0, 10),
              notes: 'Added via Gorilla Signature Updater.',
            },
            ...existingBuilds,
          ];

      const nextManifest: SignaturesManifest = {
        ...signatures,
        verifiedBuilds: nextVerifiedBuilds,
        aobSignaturesByBuild: {
          ...(signatures.aobSignaturesByBuild || {}),
          [targetBuild]: entries,
        },
      };

      await onUpdateSignatures(nextManifest);
      setJsonInput('');
    } catch (err) {
      setParseError(`Invalid JSON: ${(err as Error).message}`);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-white">Updates & Game Detection</h1>
          <p className="text-xs text-white/60 mt-1">
            Zero-touch Steam discovery for WWE 2K26 (App ID 3717070), AoB Signature Updater, and runtime logs.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onSetGameFolder}
            disabled={isBusy}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.13] border border-white/[0.1] text-white text-xs font-semibold transition-colors disabled:opacity-50"
          >
            <FolderOpen className="w-4 h-4 text-[#60CDFF]" />
            <span>Set Game Folder</span>
          </button>

          <button
            type="button"
            onClick={onRescan}
            disabled={isBusy}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#60CDFF] hover:bg-[#75D4FF] text-[#111111] text-xs font-bold transition-colors disabled:opacity-50"
          >
            {isBusy ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RefreshCw className="w-4 h-4" />
            )}
            <span>Re-scan Steam</span>
          </button>
        </div>
      </div>

      {/* Steam Build ID Card */}
      <section className="rounded-2xl bg-[#272727] border border-white/[0.08] p-6 shadow-fluent">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-4">
            <div
              className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${
                buildGuard.status === 'verified'
                  ? 'bg-[#6CCB5F]/15 text-[#6CCB5F]'
                  : buildGuard.status === 'unverified'
                  ? 'bg-[#FCE100]/15 text-[#FCE100]'
                  : 'bg-white/[0.06] text-white/50'
              }`}
            >
              {buildGuard.status === 'verified' ? (
                <CheckCircle2 className="w-6 h-6" />
              ) : (
                <AlertTriangle className="w-6 h-6" />
              )}
            </div>
            <div>
              <div className="text-xs uppercase tracking-wider font-semibold text-white/50">
                Current Steam Build ID
              </div>
              <div className="text-2xl font-bold text-white mt-0.5 tracking-tight">
                {discovery.buildId ? discovery.buildId : 'Not Detected'}
              </div>
              <p className="text-xs text-white/70 mt-1">{buildGuard.message}</p>
            </div>
          </div>

          <div className="px-3.5 py-2 rounded-xl bg-white/[0.04] border border-white/[0.07] text-right shrink-0">
            <div className="text-[11px] text-white/50">Verified in signatures.json</div>
            <div className="text-sm font-semibold text-[#6CCB5F] mt-0.5">
              {signatures.verifiedBuilds.map((b) => b.buildId).join(', ')}
            </div>
          </div>
        </div>
      </section>

      {/* Native Runtime Unlocker (dinput8.dll) Status & Diagnostics */}
      <section className="rounded-2xl bg-[#272727] border border-white/[0.08] p-6 shadow-fluent space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Cpu className="w-4 h-4 text-[#60CDFF]" />
            <h2 className="text-sm font-semibold text-white">
              Native Runtime Unlocker (dinput8.dll)
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`text-[11px] font-semibold px-2.5 py-1 rounded-full ${
                nativeStatus.deployedToGame
                  ? 'bg-[#6CCB5F]/15 text-[#6CCB5F]'
                  : nativeStatus.binaryBuilt
                  ? 'bg-white/[0.08] text-white/75'
                  : 'bg-[#FCE100]/15 text-[#FCE100]'
              }`}
            >
              {nativeStatus.deployedToGame
                ? 'Deployed to WWE 2K26 Folder'
                : (nativeStatus.importedLoaders?.length || 0) > 0
                ? `Imported: ${nativeStatus.importedLoaders!.join(', ')}`
                : 'No Community Loader Imported Yet'}
            </span>
            <button
              type="button"
              onClick={onImportLoaderDll}
              disabled={isBusy}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#60CDFF]/15 hover:bg-[#60CDFF]/25 border border-[#60CDFF]/35 text-[11px] font-semibold text-[#60CDFF] transition-colors"
            >
              <Upload className="w-3 h-3" />
              <span>Import Loader DLL (DataCtrlLink / CakeHook)</span>
            </button>
            <button
              type="button"
              onClick={onRefreshLog}
              className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-[11px] font-medium text-white/80 transition-colors"
            >
              Refresh Log
            </button>
          </div>
        </div>

        <div className="rounded-xl bg-[#1A1A1A] border border-white/[0.07] p-3.5">
          <div className="flex items-center gap-2 text-[11px] font-medium text-white/55 mb-2">
            <FileText className="w-3.5 h-3.5" />
            <span>
              {nativeStatus.logPath
                ? `gorilla_unlocker.log (${nativeStatus.logPath})`
                : 'gorilla_unlocker.log — created automatically when WWE 2K26 starts with dinput8.dll'}
            </span>
          </div>
          <pre className="text-[11px] font-mono text-white/80 whitespace-pre-wrap max-h-40 overflow-y-auto leading-relaxed">
            {nativeStatus.logContent ||
              'No runtime log entries yet. Launch WWE 2K26 offline with the Master Game Unlocker enabled to see AoB scan results.'}
          </pre>
        </div>
      </section>

      {/* Signature Updater Panel */}
      <section className="rounded-2xl bg-[#272727] border border-white/[0.08] p-6 shadow-fluent space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#6CCB5F]" />
              <h2 className="text-sm font-semibold text-white">Signature Updater (AoB Patterns)</h2>
            </div>
            <p className="text-xs text-white/60 mt-1">
              Paste updated Array-of-Bytes (AoB) JSON or import a <code className="text-white/85">.json</code> file after a WWE 2K26 title update.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportJsonFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-xs font-medium text-white transition-colors"
            >
              <Upload className="w-3.5 h-3.5 text-[#60CDFF]" />
              <span>Import JSON File</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div className="sm:col-span-1">
            <label className="block text-[11px] font-medium text-white/60 mb-1">
              Target Steam Build ID
            </label>
            <input
              type="text"
              value={buildIdInput}
              onChange={(e) => setBuildIdInput(e.target.value)}
              placeholder="26478166"
              className="w-full px-3 py-2 rounded-lg bg-[#1C1C1C] border border-white/[0.1] text-xs text-white font-mono focus:outline-none focus:border-[#60CDFF]"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="block text-[11px] font-medium text-white/60 mb-1">
              Active AoB Signatures for Build {activeBuildKey} ({currentAobs.length} loaded)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {currentAobs.map((sig) => (
                <span
                  key={sig.id}
                  className="text-[11px] px-2.5 py-1 rounded-md bg-white/[0.05] border border-white/[0.08] text-white/80"
                >
                  {sig.name}
                </span>
              ))}
            </div>
          </div>
        </div>

        <div>
          <textarea
            value={jsonInput}
            onChange={(e) => setJsonInput(e.target.value)}
            rows={5}
            placeholder='Paste full signatures.json or an AoB array, e.g. [{"id":"myfaction_personas_entitlement","name":"MyFACTION Personas","category":"superstars","pattern":"48 89 5C 24 ?? ...","patchOffset":20,"patchBytes":"B0 01 90","enabled":true}]'
            className="w-full p-3 rounded-xl bg-[#1A1A1A] border border-white/[0.1] text-xs font-mono text-white/90 placeholder:text-white/30 focus:outline-none focus:border-[#60CDFF]"
          />
          {parseError && (
            <p className="text-xs text-[#FF99A4] mt-1.5">{parseError}</p>
          )}
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleApplySignatures}
            disabled={isBusy || !jsonInput.trim()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#60CDFF] hover:bg-[#75D4FF] text-[#111111] text-xs font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save & Sync Signatures</span>
          </button>
        </div>
      </section>

      {/* Detected Paths */}
      <section className="rounded-2xl bg-[#272727] border border-white/[0.08] p-6 shadow-fluent space-y-4">
        <div className="flex items-center gap-2.5">
          <HardDrive className="w-4 h-4 text-[#60CDFF]" />
          <h2 className="text-sm font-semibold text-white">Detected Game & Workspace Paths</h2>
        </div>

        <div className="space-y-3">
          <PathRow
            label="WWE 2K26 Game Folder"
            value={discovery.gameInstallPath}
            fallback="Not found in Steam libraries"
            onOpen={onOpenFolder}
          />
          <PathRow
            label="Steam App Manifest (appmanifest_3717070.acf)"
            value={discovery.appManifestPath}
            fallback="Not found"
            onOpen={onOpenFolder}
            openParent
          />
          <PathRow
            label="Active Universe Save Folder (userdata)"
            value={discovery.userdataSavePath}
            fallback={
              discovery.activeAccountId
                ? `Account ${discovery.activeAccountId} detected, 3717070 folder not created yet`
                : 'No active Steam save folder found'
            }
            onOpen={onOpenFolder}
          />
          <PathRow
            label="Hidden Staging Workspace (_GorillaStaging)"
            value={discovery.stagingPath}
            fallback="Initializing..."
            onOpen={onOpenFolder}
          />
          <PathRow
            label="Universe Save Backups Folder"
            value={discovery.backupsPath}
            fallback="Initializing..."
            onOpen={onOpenFolder}
          />
        </div>
      </section>

      <SystemRequirementsCard
        discovery={discovery}
        offlineStatus={offlineStatus}
        prerequisites={systemPrerequisites}
        onRefreshPrerequisites={onRefreshPrerequisites}
        onNotify={onNotify}
        onConfigChanged={onRescan}
      />

      {/* About & Credits */}
      <section className="rounded-2xl bg-[#272727] border border-white/[0.08] p-6 shadow-fluent space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Info className="w-4 h-4 text-[#60CDFF]" />
            <h2 className="text-sm font-semibold text-white">About &amp; Credits</h2>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#60CDFF]/15 text-[#60CDFF]">
              Version 1.22
            </span>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-white/[0.06] text-white/60">
              WWE 2K26 v1.22 • Build 27225470
            </span>
          </div>
          <button
            type="button"
            onClick={() => window.gorilla.openThirdPartyNotices()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-xs font-medium text-white"
          >
            <FileText className="w-3.5 h-3.5 text-[#60CDFF]" />
            <span>Open THIRD_PARTY_NOTICES.txt</span>
          </button>
        </div>
        <p className="text-xs text-white/75">
          Created by <strong className="text-white">R4veZer0</strong> • Supported by <strong className="text-[#60CDFF]">Antigravity</strong>
        </p>
        <p className="text-[11px] text-white/55">
          <button
            type="button"
            onClick={() => window.gorilla.openExternalUrl('https://www.flaticon.com/free-icons/gorilla')}
            className="inline-flex items-center gap-1 text-[#60CDFF] hover:underline"
          >
            <span>Gorilla icons created by egorpolyakov - Flaticon</span>
            <ExternalLink className="w-3 h-3" />
          </button>
        </p>
      </section>
    </div>
  );
};

interface PathRowProps {
  label: string;
  value: string | null;
  fallback: string;
  onOpen: (path: string) => void;
  openParent?: boolean;
}

const PathRow: React.FC<PathRowProps> = ({ label, value, fallback, onOpen, openParent }) => {
  const openTarget =
    value && openParent ? value.replace(/\\[^\\]+$/, '') : value;

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3.5 rounded-xl bg-white/[0.03] border border-white/[0.06]">
      <div className="min-w-0">
        <div className="text-xs font-medium text-white/60">{label}</div>
        <div
          className={`text-xs mt-1 truncate font-mono ${
            value ? 'text-white/95' : 'text-white/40 italic'
          }`}
          title={value || fallback}
        >
          {value || fallback}
        </div>
      </div>
      {openTarget && (
        <button
          type="button"
          onClick={() => onOpen(openTarget)}
          className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-xs font-medium text-white transition-colors"
        >
          <FolderOpen className="w-3.5 h-3.5 text-[#60CDFF]" />
          <span>Open Folder</span>
        </button>
      )}
    </div>
  );
};
