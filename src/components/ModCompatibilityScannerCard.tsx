import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  FileSearch,
  FolderOpen,
  Layers,
  Loader2,
  PackageCheck,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  ModScanReport,
  RuntimeVerificationResult,
  StagedModManifest,
  StockIndexStatus,
} from '../types/gorilla';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ModCompatibilityScannerCard: React.FC = () => {
  const [scanning, setScanning] = useState(false);
  const [stagingBusy, setStagingBusy] = useState(false);
  const [indexBusy, setIndexBusy] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [report, setReport] = useState<ModScanReport | null>(null);
  const [whyOpen, setWhyOpen] = useState(true);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [stockIndex, setStockIndex] = useState<StockIndexStatus | null>(null);
  const [stagedMods, setStagedMods] = useState<StagedModManifest[]>([]);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [cleanExitConfirmed, setCleanExitConfirmed] = useState(false);
  const [runtimeResult, setRuntimeResult] = useState<RuntimeVerificationResult | null>(null);
  const [snapshotBanner, setSnapshotBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const [evidenceOpen, setEvidenceOpen] = useState(true);

  useEffect(() => {
    window.gorilla
      .getStockIndexStatus()
      .then((s) => setStockIndex(s))
      .catch(() => {});
    window.gorilla
      .listStagedMods()
      .then((list) => setStagedMods(list))
      .catch(() => {});
  }, []);

  const runScan = async (targetPath: string) => {
    setScanning(true);
    setStatusMsg(null);
    try {
      const res = await window.gorilla.scanModPath(targetPath);
      setReport(res);
      setWhyOpen(true);
    } catch (err) {
      setStatusMsg({ ok: false, text: `Scan failed: ${(err as Error).message}` });
    } finally {
      setScanning(false);
    }
  };

  const handleBrowse = async (mode: 'archive' | 'folder') => {
    setScanning(true);
    setStatusMsg(null);
    try {
      const res = await window.gorilla.scanModDialog(mode);
      if (!res.canceled && res.report) {
        setReport(res.report);
        setWhyOpen(true);
      }
    } catch (err) {
      setStatusMsg({ ok: false, text: `Scan failed: ${(err as Error).message}` });
    } finally {
      setScanning(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;
    const targetPath = window.gorilla.getPathForDroppedFile(files[0]);
    if (targetPath) {
      await runScan(targetPath);
    }
  };

  const handleBuildIndex = async () => {
    setIndexBusy(true);
    setStatusMsg(null);
    try {
      const res = await window.gorilla.buildStockIndex();
      setStockIndex(res.status);
      setStatusMsg({ ok: res.ok, text: res.message });
    } catch (err) {
      setStatusMsg({ ok: false, text: `Index failed: ${(err as Error).message}` });
    } finally {
      setIndexBusy(false);
    }
  };

  const handleStageSafeMod = async () => {
    if (!report || report.verdict === 'incompatible') return;
    setStagingBusy(true);
    setStatusMsg(null);
    try {
      const res = await window.gorilla.stageSafeMod(report.targetPath);
      setStagedMods(res.staged);
      setStatusMsg({ ok: res.ok, text: res.message });
    } catch (err) {
      setStatusMsg({ ok: false, text: `Staging failed: ${(err as Error).message}` });
    } finally {
      setStagingBusy(false);
    }
  };

  const handleToggleEnable = async (mod: StagedModManifest) => {
    setStagingBusy(true);
    setStatusMsg(null);
    try {
      const res = mod.enabled
        ? await window.gorilla.disableStagedMod(mod.id)
        : await window.gorilla.enableStagedMod(mod.id);
      setStagedMods(res.staged);
      setStatusMsg({ ok: res.ok, text: res.message });
    } catch (err) {
      setStatusMsg({ ok: false, text: `Toggle failed: ${(err as Error).message}` });
    } finally {
      setStagingBusy(false);
    }
  };

  const handleRemoveStaged = async (id: string) => {
    setStagingBusy(true);
    setStatusMsg(null);
    try {
      const res = await window.gorilla.removeStagedMod(id);
      setStagedMods(res.staged);
      setStatusMsg({ ok: res.ok, text: res.message });
    } catch (err) {
      setStatusMsg({ ok: false, text: `Remove failed: ${(err as Error).message}` });
    } finally {
      setStagingBusy(false);
    }
  };

  const handleStartTestSnapshot = async () => {
    setVerifyBusy(true);
    setStatusMsg(null);
    setSnapshotBanner(null);
    try {
      const res = await window.gorilla.startTestSnapshot();
      setSnapshotBanner({ ok: res.ok, text: res.message });
      setStatusMsg({ ok: res.ok, text: res.message });
    } catch (err) {
      const msg = `Snapshot failed: ${(err as Error).message}`;
      setSnapshotBanner({ ok: false, text: msg });
      setStatusMsg({ ok: false, text: msg });
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleCheckLastLaunch = async () => {
    setVerifyBusy(true);
    setStatusMsg(null);
    try {
      const res = await window.gorilla.checkLastLaunchResult(cleanExitConfirmed);
      setRuntimeResult(res);
      setStagedMods(res.staged);
      setEvidenceOpen(true);
      setStatusMsg({
        ok: res.status !== 'crashed',
        text: res.message,
      });
    } catch (err) {
      setStatusMsg({ ok: false, text: `Verification failed: ${(err as Error).message}` });
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleBisectDisable = async (ids: string[]) => {
    setVerifyBusy(true);
    setStatusMsg(null);
    try {
      const res = await window.gorilla.bisectDisableMods(ids);
      setStagedMods(res.staged);
      setStatusMsg({ ok: res.ok, text: res.message });
    } catch (err) {
      setStatusMsg({ ok: false, text: `Disable failed: ${(err as Error).message}` });
    } finally {
      setVerifyBusy(false);
    }
  };

  const verdictStyle =
    report?.verdict === 'compatible'
      ? 'bg-[#6CCB5F]/15 border-[#6CCB5F]/35 text-[#6CCB5F]'
      : report?.verdict === 'fixable'
      ? 'bg-[#FCE100]/15 border-[#FCE100]/35 text-[#FCE100]'
      : 'bg-red-500/15 border-red-500/35 text-red-300';

  const conflictFindings =
    report?.findings.filter((f) =>
      ['CONFLICTS_WITH_MODS_OVERRIDE', 'CONFLICTS_WITH_STAGED_MOD', 'UNKNOWN_VIRTUAL_PATH'].includes(
        f.code
      )
    ) ?? [];

  return (
    <section
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        setIsDragging(false);
      }}
      onDrop={handleDrop}
      className={`rounded-2xl bg-[#272727] border p-5 shadow-fluent space-y-4 transition-colors ${
        isDragging ? 'border-[#60CDFF] bg-[#60CDFF]/[0.06]' : 'border-white/[0.08]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#60CDFF]/15 text-[#60CDFF] flex items-center justify-center">
            <FileSearch className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">
              Mod Compatibility Scanner (Read-Only Pre-Flight)
            </h2>
            <p className="text-[11px] text-white/55">
              Pre-flight + staging check only — confirm in Exhibition Mode before using in Universe Mode.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={scanning}
            onClick={() => handleBrowse('archive')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#60CDFF]/15 hover:bg-[#60CDFF]/25 border border-[#60CDFF]/35 text-[#60CDFF] text-xs font-semibold disabled:opacity-50"
          >
            {scanning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileSearch className="w-3.5 h-3.5" />}
            <span>Scan Archive (.zip/.7z/.rar/.cak)</span>
          </button>
          <button
            type="button"
            disabled={scanning}
            onClick={() => handleBrowse('folder')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.1] text-white text-xs font-medium disabled:opacity-50"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Scan Folder</span>
          </button>
          <button
            type="button"
            disabled={indexBusy}
            onClick={handleBuildIndex}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] text-white/85 text-xs font-medium disabled:opacity-50"
          >
            {indexBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5 text-[#60CDFF]" />}
            <span>{stockIndex?.exists ? 'Refresh Stock Index' : 'Build Stock Index'}</span>
          </button>
          <button
            type="button"
            onClick={() => window.gorilla.openTestModsFolder()}
            className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-white/70 text-[11px]"
          >
            Open test-mods\
          </button>
        </div>
      </div>

      {/* Compact Stock Index Status Readout */}
      <div className="px-3 py-2 rounded-xl bg-white/[0.025] border border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px] text-white/60">
        <span>
          <strong className="text-white/80">Stock Build 27225470 Path Index:</strong>{' '}
          {stockIndex?.exists
            ? `${stockIndex.indexedPathsCount.toLocaleString()} paths (${stockIndex.archiveCount} stock .cak archives)`
            : 'Not built yet (optional — click Build Stock Index to cross-check virtual paths)'}
        </span>
        {stockIndex?.builtAt && (
          <span className="text-white/45">
            Built {new Date(stockIndex.builtAt).toLocaleString()}
          </span>
        )}
      </div>

      {statusMsg && (
        <div
          className={`p-3 rounded-xl border text-xs ${
            statusMsg.ok
              ? 'bg-[#6CCB5F]/12 border-[#6CCB5F]/30 text-[#6CCB5F]'
              : 'bg-red-500/12 border-red-500/30 text-red-300'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      {report && (
        <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-white truncate">
                  {report.targetName}
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${verdictStyle}`}
                >
                  {report.verdict === 'compatible' && <CheckCircle2 className="w-3 h-3" />}
                  {report.verdict === 'fixable' && <AlertTriangle className="w-3 h-3" />}
                  {report.verdict === 'incompatible' && <XCircle className="w-3 h-3" />}
                  <span>{report.verdictLabel}</span>
                </span>
              </div>
              <div className="text-[11px] text-white/55">
                Format: <code className="text-[#60CDFF]">{report.format}</code> •{' '}
                {report.counts.totalFiles} file(s) ({formatBytes(report.counts.totalBytes)})
                {report.detectedRoot ? ` • Root: ${report.detectedRoot}` : ''}
              </div>
              {report.sha256 && (
                <div className="text-[10px] text-white/40 font-mono break-all">
                  SHA-256: {report.sha256}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={stagingBusy || report.verdict === 'incompatible'}
                onClick={handleStageSafeMod}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#6CCB5F]/15 hover:bg-[#6CCB5F]/25 border border-[#6CCB5F]/35 text-[#6CCB5F] text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {stagingBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PackageCheck className="w-3.5 h-3.5" />}
                <span>
                  Strip &amp; Stage Safe Parts
                  {report.quarantineCandidates.length > 0 || report.externalToolSidecars.length > 0
                    ? ` (${report.quarantineCandidates.length} quarantine, ${report.externalToolSidecars.length} sidecar)`
                    : ''}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setWhyOpen((p) => !p)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-xs text-white/80"
              >
                <span>Why? ({report.findings.length})</span>
                {whyOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {whyOpen && (
            <div className="space-y-3 pt-2 border-t border-white/[0.06]">
              {/* Inside .cak Summary */}
              {report.cakInspections.length > 0 && (
                <div className="p-3 rounded-lg bg-black/25 border border-white/[0.07] space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#60CDFF] flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5" />
                    <span>Inside .cak Summary ({report.cakInspections.length})</span>
                  </div>
                  {report.cakInspections.map((c) => (
                    <div key={c.archiveName} className="text-[11px] text-white/75 space-y-0.5">
                      <div>
                        <strong>{c.archiveName}</strong> ({formatBytes(c.archiveSize)}) —{' '}
                        {c.entryCount} entries ({c.resolvedCount} resolved, {c.unresolvedCount} unresolved) •{' '}
                        <code>_textures.tdb</code>: {c.hasTexturesTdb ? 'Yes' : 'No'} •{' '}
                        Key Match: {c.keyRecovered ? 'Recovered (Filename Warning)' : 'Exact'}
                      </div>
                      {c.sharedTables.length > 0 && (
                        <div className="text-[10px] text-[#FCE100]/85 font-mono">
                          Shared tables: {c.sharedTables.slice(0, 8).join(', ')}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* External Tool Sidecars */}
              {report.externalToolSidecars.length > 0 && (
                <div className="p-3 rounded-lg bg-black/25 border border-white/[0.07] space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#FCE100]">
                    External Tool Sidecars ({report.externalToolSidecars.length})
                  </div>
                  {report.externalToolSidecars.map((sc) => (
                    <div key={sc.relativePath} className="text-[11px] text-white/75">
                      <code>{sc.relativePath}</code> — {sc.summary}
                    </div>
                  ))}
                </div>
              )}

              {/* Conflict Breakdown */}
              {conflictFindings.length > 0 && (
                <div className="p-3 rounded-lg bg-black/25 border border-[#FCE100]/25 space-y-1">
                  <div className="text-[11px] font-semibold text-[#FCE100]">
                    Conflict Breakdown
                  </div>
                  {conflictFindings.map((cf, i) => (
                    <div key={`${cf.code}-${i}`} className="text-[11px] text-white/75">
                      <strong>{cf.code}:</strong> {cf.message}
                    </div>
                  ))}
                </div>
              )}

              {/* Findings List */}
              {report.findings.map((f, idx) => (
                <div
                  key={`${f.code}-${idx}`}
                  className="p-2.5 rounded-lg bg-black/20 border border-white/[0.06] text-xs space-y-1"
                >
                  <div className="flex items-center gap-2">
                    <ShieldAlert
                      className={`w-3.5 h-3.5 shrink-0 ${
                        f.severity === 'error'
                          ? 'text-red-400'
                          : f.severity === 'warning'
                          ? 'text-[#FCE100]'
                          : 'text-[#6CCB5F]'
                      }`}
                    />
                    <span className="font-semibold text-white">{f.code}</span>
                    <span className="text-white/75">{f.message}</span>
                  </div>
                  <div className="text-[11px] text-[#60CDFF]/90 pl-5">
                    Action: {f.suggestedAction}
                  </div>
                  {f.affectedPaths.length > 0 && (
                    <div className="text-[10px] text-white/45 font-mono pl-5 break-all">
                      {f.affectedPaths.join(', ')}
                    </div>
                  )}
                </div>
              ))}

              {report.quarantineCandidates.length > 0 && (
                <div className="text-[11px] text-[#FCE100]/90">
                  <strong>Quarantine Candidates:</strong>{' '}
                  <code>{report.quarantineCandidates.join(', ')}</code>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Runtime Verification & Crash-Bisect Strip */}
      <div className="pt-3 border-t border-white/[0.07] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-white/90">
              Runtime Verification (Exhibition Mode)
            </div>
            <div className="text-[11px] text-white/50">
              Test new mods offline in Exhibition Mode first — leave Universe Mode untouched until a mod reaches Runtime Verified.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-white/75 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={cleanExitConfirmed}
                onChange={(e) => setCleanExitConfirmed(e.target.checked)}
                className="accent-[#6CCB5F]"
              />
              <span>Clean Exhibition Exit</span>
            </label>
            <button
              type="button"
              disabled={verifyBusy}
              onClick={handleStartTestSnapshot}
              className="px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.1] text-white text-xs font-medium disabled:opacity-50"
            >
              {verifyBusy ? 'Saving...' : 'Start Test Snapshot (Exhibition)'}
            </button>
            <button
              type="button"
              disabled={verifyBusy}
              onClick={handleCheckLastLaunch}
              className="px-3 py-1.5 rounded-lg bg-[#6CCB5F]/15 hover:bg-[#6CCB5F]/25 border border-[#6CCB5F]/35 text-[#6CCB5F] text-xs font-semibold disabled:opacity-50"
            >
              Check Last Launch Result
            </button>
          </div>
        </div>

        {snapshotBanner && (
          <div
            className={`p-2.5 rounded-xl border text-xs ${
              snapshotBanner.ok
                ? 'bg-[#6CCB5F]/10 border-[#6CCB5F]/30 text-[#6CCB5F]'
                : 'bg-red-500/10 border-red-500/30 text-red-300'
            }`}
          >
            {snapshotBanner.text}
          </div>
        )}

        {runtimeResult && (
          <div
            className={`p-3 rounded-xl border text-xs space-y-2 ${
              runtimeResult.status === 'verified'
                ? 'bg-[#6CCB5F]/10 border-[#6CCB5F]/30 text-[#6CCB5F]'
                : runtimeResult.status === 'crashed'
                ? 'bg-red-500/10 border-red-500/30 text-red-300'
                : 'bg-white/[0.03] border-white/[0.08] text-white/80'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{runtimeResult.message}</span>
              <div className="flex items-center gap-2">
                {runtimeResult.bisectDisableIds.length > 0 && (
                  <button
                    type="button"
                    disabled={verifyBusy}
                    onClick={() => handleBisectDisable(runtimeResult.bisectDisableIds)}
                    className="px-2.5 py-1 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-400/40 text-red-200 text-[11px] font-semibold"
                  >
                    {runtimeResult.bisectDisableIds.length === 1
                      ? 'Disable Suspect Mod'
                      : `Bisect Half (${runtimeResult.bisectDisableIds.length})`}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setEvidenceOpen((p) => !p)}
                  className="px-2 py-1 rounded-lg bg-white/[0.06] text-[11px] text-white/75"
                >
                  {evidenceOpen ? 'Hide Evidence' : 'Last Session Evidence'}
                </button>
              </div>
            </div>

            {evidenceOpen && (
              <div className="text-[11px] text-white/70 space-y-1 pt-1 border-t border-white/[0.08]">
                {runtimeResult.bisectSuggestion && (
                  <div className="text-[#FCE100]">{runtimeResult.bisectSuggestion}</div>
                )}
                {(runtimeResult.faultingModule || runtimeResult.exceptionCode) && (
                  <div>
                    Faulting module: <code>{runtimeResult.faultingModule ?? 'unknown'}</code> •
                    Exception: <code>{runtimeResult.exceptionCode ?? 'unknown'}</code>
                  </div>
                )}
                {runtimeResult.matchedLogLines.length > 0 && (
                  <div className="font-mono text-[10px] text-white/55 max-h-24 overflow-y-auto">
                    {runtimeResult.matchedLogLines.map((l, i) => (
                      <div key={i}>{l}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Staged Third-Party Mods List */}
      {stagedMods.length > 0 && (
        <div className="pt-3 border-t border-white/[0.07] space-y-2">
          <div className="text-xs font-semibold text-white/85">
            Staged Third-Party Mods ({stagedMods.length})
          </div>
          {stagedMods.map((m) => (
            <div
              key={m.id}
              className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.07] flex flex-wrap items-center justify-between gap-2"
            >
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-white">{m.originalFilename}</span>
                  <span
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                      m.runtimeStatus === 'runtime-verified'
                        ? 'bg-[#6CCB5F]/20 text-[#6CCB5F]'
                        : m.runtimeStatus === 'crashed-needs-review'
                        ? 'bg-red-500/20 text-red-300'
                        : m.runtimeStatus === 'pre-flight-passed'
                        ? 'bg-[#6CCB5F]/15 text-[#6CCB5F]'
                        : 'bg-[#FCE100]/15 text-[#FCE100]'
                    }`}
                  >
                    {m.runtimeStatus === 'runtime-verified'
                      ? 'Runtime Verified (Build 27225470)'
                      : m.runtimeStatus === 'crashed-needs-review'
                      ? 'Crashed / Needs Review'
                      : m.runtimeStatus === 'pre-flight-passed'
                      ? 'Pre-Flight Passed'
                      : 'Fixable / Review'}
                  </span>
                  {m.enabled && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#60CDFF]/20 text-[#60CDFF]">
                      Enabled in mods\
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-white/50">
                  {m.cakFiles.length} .cak • {m.quarantinedFiles.length} quarantined •{' '}
                  {m.externalToolSidecars.length} sidecar(s) held aside
                  {m.unmappedCount ? ` • ${m.unmappedCount} unmapped in _unmapped\\` : ''}
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={stagingBusy || (!m.enabled && m.cakFiles.length === 0)}
                  title={
                    !m.enabled && m.cakFiles.length === 0
                      ? 'Requires path mapping and .cak baking before enabling in mods\\'
                      : undefined
                  }
                  onClick={() => handleToggleEnable(m)}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold border disabled:opacity-40 disabled:cursor-not-allowed ${
                    m.enabled
                      ? 'bg-white/[0.08] border-white/[0.15] text-white hover:bg-white/[0.14]'
                      : 'bg-[#60CDFF]/15 border-[#60CDFF]/35 text-[#60CDFF] hover:bg-[#60CDFF]/25'
                  }`}
                >
                  {m.enabled ? 'Disable' : 'Enable'}
                </button>
                <button
                  type="button"
                  disabled={stagingBusy}
                  onClick={() => handleRemoveStaged(m.id)}
                  title="Remove staged mod"
                  className="p-1.5 rounded-lg bg-red-500/12 hover:bg-red-500/25 border border-red-500/25 text-red-300"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
