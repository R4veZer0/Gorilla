import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileSearch,
  FolderOpen,
  Loader2,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { ModScanReport } from '../types/gorilla';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ModCompatibilityScannerCard: React.FC = () => {
  const [scanning, setScanning] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [report, setReport] = useState<ModScanReport | null>(null);
  const [whyOpen, setWhyOpen] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const runScan = async (targetPath: string) => {
    setScanning(true);
    setErrorMsg(null);
    try {
      const res = await window.gorilla.scanModPath(targetPath);
      setReport(res);
      setWhyOpen(true);
    } catch (err) {
      setErrorMsg(`Scan failed: ${(err as Error).message}`);
    } finally {
      setScanning(false);
    }
  };

  const handleBrowse = async (mode: 'archive' | 'folder') => {
    setScanning(true);
    setErrorMsg(null);
    try {
      const res = await window.gorilla.scanModDialog(mode);
      if (!res.canceled && res.report) {
        setReport(res.report);
        setWhyOpen(true);
      }
    } catch (err) {
      setErrorMsg(`Scan failed: ${(err as Error).message}`);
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

  const verdictStyle =
    report?.verdict === 'compatible'
      ? 'bg-[#6CCB5F]/15 border-[#6CCB5F]/35 text-[#6CCB5F]'
      : report?.verdict === 'fixable'
      ? 'bg-[#FCE100]/15 border-[#FCE100]/35 text-[#FCE100]'
      : 'bg-red-500/15 border-red-500/35 text-red-300';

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
              Pre-flight check only — confirms structure and conflicts, not live in-game stability.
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
            onClick={() => window.gorilla.openTestModsFolder()}
            className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-white/70 text-[11px]"
          >
            Open test-mods\
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-red-500/12 border border-red-500/30 text-xs text-red-300">
          {errorMsg}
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

            <button
              type="button"
              onClick={() => setWhyOpen((p) => !p)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-xs text-white/80"
            >
              <span>Why? ({report.findings.length})</span>
              {whyOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>

          {whyOpen && (
            <div className="space-y-2 pt-1 border-t border-white/[0.06]">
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
              {report.sharedTablePaths.length > 0 && (
                <div className="text-[11px] text-[#FCE100]/90">
                  <strong>Shared Tables:</strong>{' '}
                  <code>{report.sharedTablePaths.join(', ')}</code>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
