import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderOpen,
  HardDrive,
  Pin,
  PinOff,
  RotateCcw,
  ShieldCheck,
  ShieldAlert,
  X,
  AlertTriangle,
} from 'lucide-react';
import { BackupEntry, BackupVerifyResult, SaveGuardMeta } from '../types/gorilla';

interface BackupHistoryDrawerProps {
  open: boolean;
  onClose: () => void;
  backups: BackupEntry[];
  meta: SaveGuardMeta | null;
  isBusy: boolean;
  onRestoreBackup: (backupId: string, closeSteamFirst?: boolean) => Promise<void>;
  onTogglePin: (backupId: string) => Promise<void>;
  onVerifyBackup: (backupId: string) => Promise<BackupVerifyResult>;
  onOpenFolder: (backupId?: string) => Promise<void>;
  onExportZip: (backupId: string) => Promise<void>;
  onPickMirrorDir: () => Promise<void>;
  onClearMirrorDir: () => Promise<void>;
  onCopyResourceSync: () => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export const BackupHistoryDrawer: React.FC<BackupHistoryDrawerProps> = ({
  open,
  onClose,
  backups,
  meta,
  isBusy,
  onRestoreBackup,
  onTogglePin,
  onVerifyBackup,
  onOpenFolder,
  onExportZip,
  onPickMirrorDir,
  onClearMirrorDir,
  onCopyResourceSync,
}) => {
  const [verifyMap, setVerifyMap] = useState<Record<string, BackupVerifyResult>>({});
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [steamPromptBackupId, setSteamPromptBackupId] = useState<string | null>(null);

  if (!open) return null;

  const handleVerify = async (backupId: string) => {
    setVerifyingId(backupId);
    try {
      const res = await onVerifyBackup(backupId);
      setVerifyMap((prev) => ({ ...prev, [backupId]: res }));
    } finally {
      setVerifyingId(null);
    }
  };

  const handleRestoreClick = async (backupId: string) => {
    if (meta?.steamRunning) {
      setSteamPromptBackupId(backupId);
      return;
    }
    await onRestoreBackup(backupId, false);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-sm">
      <div className="w-full max-w-2xl h-full bg-[#1F1F1F] border-l border-white/[0.1] shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">
              Backup History &amp; Integrity Verify
            </h2>
            <p className="text-xs text-white/55">
              Captures full <code className="text-[#60CDFF]">userdata\&lt;SteamID&gt;\3717070\</code>{' '}
              (CAS, Universe, MyGM, Settings, <code className="text-[#60CDFF]">remote\</code> +{' '}
              <code className="text-[#60CDFF]">remotecache.vdf</code>) with SHA-256 manifest
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-white/60 hover:text-white hover:bg-white/[0.08] transition-colors"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Steam Running Prompt Banner */}
        {steamPromptBackupId && (
          <div className="mx-6 mt-4 p-3.5 rounded-xl bg-[#FCE100]/12 border border-[#FCE100]/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-[#FCE100]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Steam is currently running</div>
                <div className="text-white/75 mt-0.5">
                  Steam can lock or overwrite <code className="text-[#60CDFF]">remote\</code> and{' '}
                  <code className="text-[#60CDFF]">remotecache.vdf</code> during restore. Close Steam
                  cleanly first?
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isBusy}
                onClick={async () => {
                  const id = steamPromptBackupId;
                  setSteamPromptBackupId(null);
                  await onRestoreBackup(id, true);
                }}
                className="px-3 py-1.5 rounded-lg bg-[#FCE100] text-black text-xs font-semibold hover:bg-[#FCE100]/90 transition-colors"
              >
                Close Steam &amp; Restore
              </button>
              <button
                type="button"
                onClick={() => setSteamPromptBackupId(null)}
                className="px-2.5 py-1.5 rounded-lg bg-white/[0.08] text-white/80 text-xs hover:bg-white/[0.14]"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Mirror + Cache Settings Strip */}
        <div className="px-6 py-3.5 border-b border-white/[0.07] bg-white/[0.02] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <HardDrive className="w-3.5 h-3.5 text-[#60CDFF] shrink-0" />
              <span className="text-white/70 font-medium">Secondary Mirror Folder:</span>
              <span className="text-white/90 truncate max-w-[260px]" title={meta?.mirrorDir ?? ''}>
                {meta?.mirrorDir ? meta.mirrorDir : 'Not set (Manual & Pinned zips mirror here)'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onPickMirrorDir}
                disabled={isBusy}
                className="px-2.5 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-white text-[11px] font-medium"
              >
                {meta?.mirrorDir ? 'Change' : 'Choose Folder'}
              </button>
              {meta?.mirrorDir && (
                <button
                  type="button"
                  onClick={onClearMirrorDir}
                  disabled={isBusy}
                  className="px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-white/65 text-[11px]"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-white/55">
            <span>
              <strong className="text-white/75">Caches Excluded:</strong>{' '}
              <code>%LOCALAPPDATA%\WWE 2K26\</code> (8 GB PreBakeCache, shaders, ResourceSync{' '}
              {meta?.resourceSyncExists ? `[${formatBytes(meta.resourceSyncBytes)}]` : ''}) is
              excluded from routine ~12 MB save zips.
            </span>
            {meta?.resourceSyncExists && (
              <button
                type="button"
                onClick={onCopyResourceSync}
                disabled={isBusy}
                className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-white/80 text-[11px] font-medium shrink-0"
              >
                Copy ResourceSync Cache ({formatBytes(meta.resourceSyncBytes)})
              </button>
            )}
          </div>
        </div>

        {/* Backup List */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3">
          {backups.length === 0 ? (
            <div className="text-center py-12 text-xs text-white/55">
              No save snapshots yet. Click <strong>Back Up Now</strong> to create one.
            </div>
          ) : (
            backups.map((b) => {
              const verify = verifyMap[b.id];
              const isVerifying = verifyingId === b.id;
              return (
                <div
                  key={b.id}
                  className={`p-4 rounded-xl border transition-colors ${
                    b.pinned
                      ? 'bg-[#60CDFF]/[0.06] border-[#60CDFF]/30'
                      : 'bg-white/[0.03] border-white/[0.08]'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-white">
                          {b.label ? b.label : b.reason}
                        </span>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/[0.08] text-white/75">
                          {b.reason}
                        </span>
                        {b.pinned && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#60CDFF]/20 text-[#60CDFF]">
                            <Pin className="w-2.5 h-2.5" /> Pinned
                          </span>
                        )}
                        {b.hasManifest && (
                          <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#6CCB5F]/15 text-[#6CCB5F]">
                            SHA-256 Manifest
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-white/55">
                        {new Date(b.createdAt).toLocaleString()} • {formatBytes(b.sizeBytes)} •{' '}
                        {b.fileCount} files
                        {b.steamId ? ` • SteamID ${b.steamId}` : ''}
                        {b.buildId ? ` • Build ${b.buildId}` : ''}
                      </div>
                      <div className="text-[10px] text-white/40 truncate">{b.fileName}</div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onTogglePin(b.id)}
                        disabled={isBusy}
                        title={b.pinned ? 'Unpin from protected storage' : 'Pin outside 15-backup limit'}
                        className={`p-1.5 rounded-lg border text-xs transition-colors ${
                          b.pinned
                            ? 'bg-[#60CDFF]/15 border-[#60CDFF]/35 text-[#60CDFF] hover:bg-[#60CDFF]/25'
                            : 'bg-white/[0.05] border-white/[0.1] text-white/70 hover:bg-white/[0.12]'
                        }`}
                      >
                        {b.pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleVerify(b.id)}
                        disabled={isBusy || isVerifying}
                        title="Verify SHA-256 integrity"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-white/85 text-[11px] font-medium"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-[#6CCB5F]" />
                        <span>{isVerifying ? 'Checking...' : 'Verify'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenFolder(b.id)}
                        title="Open containing folder"
                        className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-white/80"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onExportZip(b.id)}
                        title="Export zip copy"
                        className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-white/80"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRestoreClick(b.id)}
                        disabled={isBusy}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#60CDFF]/15 hover:bg-[#60CDFF]/25 border border-[#60CDFF]/35 text-[#60CDFF] text-[11px] font-semibold"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Restore</span>
                      </button>
                    </div>
                  </div>

                  {verify && (
                    <div
                      className={`mt-2.5 px-3 py-2 rounded-lg text-[11px] flex items-start gap-2 ${
                        verify.ok
                          ? 'bg-[#6CCB5F]/12 text-[#6CCB5F] border border-[#6CCB5F]/25'
                          : 'bg-red-500/12 text-red-300 border border-red-500/30'
                      }`}
                    >
                      {verify.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      ) : (
                        <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="font-semibold">{verify.message}</div>
                        {verify.mismatches.length > 0 && (
                          <div className="mt-1 text-[10px] opacity-85">
                            {verify.mismatches.slice(0, 5).join(' • ')}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
