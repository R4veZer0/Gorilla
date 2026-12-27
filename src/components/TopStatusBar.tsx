import React from 'react';
import { ShieldCheck, ShieldAlert, WifiOff, Loader2, Activity, FolderSearch } from 'lucide-react';
import {
  LoaderDetectStatus,
  OfflineProtectionStatus,
  ProcessHookState,
  SteamDiscoveryResult,
} from '../types/gorilla';

interface TopStatusBarProps {
  offlineStatus: OfflineProtectionStatus;
  discovery: SteamDiscoveryResult;
  hookState: ProcessHookState;
  loaderStatus?: LoaderDetectStatus;
  isBusy: boolean;
  onToggleOffline: () => void;
  onSetGameFolder: () => void;
}

export const TopStatusBar: React.FC<TopStatusBarProps> = ({
  offlineStatus,
  discovery,
  hookState,
  loaderStatus,
  isBusy,
  onToggleOffline,
  onSetGameFolder,
}) => {
  const isProtected = offlineStatus.isOfflineProtected;
  const canToggleOffline = Boolean(hookState.exePath || discovery.gameFound);

  return (
    <div className="h-14 bg-[#202020] border-b border-white/[0.07] px-6 flex items-center justify-between shrink-0">
      <div className="flex items-center gap-2.5 flex-wrap">
        {isProtected ? (
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#6CCB5F]/15 border border-[#6CCB5F]/40 text-[#6CCB5F]">
            <ShieldCheck className="w-4 h-4 stroke-[2.25]" />
            <span className="text-xs font-bold tracking-wide uppercase">
              OFFLINE PROTECTED
            </span>
          </div>
        ) : (
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#FCE100]/10 border border-[#FCE100]/35 text-[#FCE100]">
            <ShieldAlert className="w-4 h-4 stroke-[2.25]" />
            <span className="text-xs font-bold tracking-wide uppercase">
              ONLINE (UNPROTECTED)
            </span>
          </div>
        )}

        {/* Live Process & AppID Hook Badge */}
        {hookState.status === 'hooked' && (
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#6CCB5F]/15 border border-[#6CCB5F]/40 text-[#6CCB5F]">
            <Activity className="w-3.5 h-3.5 animate-pulse" />
            <span className="text-[11px] font-bold tracking-wide uppercase">
              HOOKED • PID {hookState.pid}
            </span>
          </div>
        )}

        {hookState.status === 'cached' && loaderStatus !== 'missing' && loaderStatus !== 'partial' && (
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#6CCB5F]/10 border border-[#6CCB5F]/30 text-[#6CCB5F]">
            <Activity className="w-3.5 h-3.5" />
            <span className="text-[11px] font-bold tracking-wide uppercase">
              READY • HOOK CACHED
            </span>
          </div>
        )}

        <span className="text-xs text-white/55 hidden md:inline">
          {hookState.exeName
            ? `${hookState.exeName}${discovery.activePersonaName ? ` • ${discovery.activePersonaName}` : ''}`
            : discovery.gameFound
            ? `${discovery.gameName} Ready${discovery.activePersonaName ? ` • ${discovery.activePersonaName}` : ''}`
            : 'Waiting for WWE 2K26 (App ID 3717070)'}
        </span>

        <button
          type="button"
          onClick={onSetGameFolder}
          disabled={isBusy}
          title="Locate WWE 2K26 Game Folder"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-[11px] font-medium text-white/85 transition-colors disabled:opacity-45"
        >
          <FolderSearch className="w-3.5 h-3.5 text-[#60CDFF]" />
          <span>Set Game Folder</span>
        </button>
      </div>

      <div className="flex items-center gap-2.5">
        <button
          onClick={onToggleOffline}
          disabled={isBusy || !canToggleOffline}
          className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 disabled:opacity-45 disabled:cursor-not-allowed ${
            isProtected
              ? 'bg-white/[0.07] hover:bg-white/[0.12] text-white/85 border border-white/[0.1]'
              : 'bg-[#6CCB5F] hover:bg-[#7AD66E] text-[#111111] shadow-sm'
          }`}
        >
          {isBusy ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <WifiOff className="w-3.5 h-3.5" />
          )}
          <span>{isProtected ? 'Go Online' : 'GO OFFLINE'}</span>
        </button>
      </div>
    </div>
  );
};
