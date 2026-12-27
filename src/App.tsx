import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, CheckCircle2, AlertCircle, X } from 'lucide-react';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { TopStatusBar } from './components/TopStatusBar';
import { HowToUseModal } from './components/HowToUseModal';
import { HomePage } from './pages/HomePage';
import { ModsPage } from './pages/ModsPage';
import { ImagesAiFacePage } from './pages/ImagesAiFacePage';
import { MediaPage } from './pages/MediaPage';
import { Builder3DPage } from './pages/Builder3DPage';
import { UpdatesPage } from './pages/UpdatesPage';
import {
  InitialStatePayload,
  MdlModelData,
  ModBakeResult,
  NativeWrestlerPayload,
  NavTab,
  RosterSuperstarEntry,
  SignaturesManifest,
  SystemPrerequisitesStatus,
  UnlockerCategories,
  UnlockerConfig,
} from './types/gorilla';

interface ToastState {
  type: 'success' | 'error';
  message: string;
}

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [state, setState] = useState<InitialStatePayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [lastBakeResult, setLastBakeResult] = useState<ModBakeResult | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [howToOpen, setHowToOpen] = useState(false);
  const [dontShowHowToAgain, setDontShowHowToAgain] = useState(false);
  const [systemPrerequisites, setSystemPrerequisites] = useState<SystemPrerequisitesStatus | null>(null);
  const lastPrereqCheckRef = React.useRef<number>(0);

  const refreshPrerequisites = useCallback(async (force = false) => {
    const now = Date.now();
    if (!force && now - lastPrereqCheckRef.current < 4000) return;
    lastPrereqCheckRef.current = now;
    try {
      const next = await window.gorilla.checkSystemPrerequisites();
      setSystemPrerequisites(next);
    } catch {
      // Non-fatal
    }
  }, []);

  const showToast = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  const loadInitialState = useCallback(async () => {
    try {
      setIsLoading(true);
      const data = await window.gorilla.getInitialState();
      setState(data);
    } catch (err) {
      showToast('error', `Failed to initialize Gorilla: ${(err as Error).message}`);
    } finally {
      setIsLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadInitialState();
    refreshPrerequisites(true);
    const onFocus = () => {
      refreshPrerequisites(false);
    };
    window.addEventListener('focus', onFocus);
    window.gorilla
      .getAppConfig()
      .then((cfg) => {
        setDontShowHowToAgain(!cfg.showHowToUseOnStartup);
        if (cfg.showHowToUseOnStartup) setHowToOpen(true);
      })
      .catch(() => {});
    const unsubHook = window.gorilla.onHookStatusChanged((nextHook) => {
      setState((prev) => {
        if (!prev) return prev;
        const updatedDiscovery =
          nextHook.exePath && nextHook.gameDir
            ? {
                ...prev.discovery,
                gameFound: true,
                gameExePath: nextHook.exePath,
                gameInstallPath: nextHook.gameDir,
              }
            : prev.discovery;
        return {
          ...prev,
          hookState: nextHook,
          discovery: updatedDiscovery,
        };
      });
    });
    const unsubConfig = window.gorilla.onConfigUpdated((payload) => {
      setState((prev) =>
        prev
          ? {
              ...prev,
              discovery: payload.discovery,
              buildGuard: payload.buildGuard,
              offlineStatus: payload.offlineStatus,
              nativeStatus: payload.nativeStatus,
            }
          : prev
      );
    });
    const unsubBackups = window.gorilla.onBackupsUpdated((payload) => {
      setState((prev) => (prev ? { ...prev, backups: payload.backups } : prev));
    });
    return () => {
      window.removeEventListener('focus', onFocus);
      unsubHook();
      unsubConfig();
      unsubBackups();
    };
  }, [loadInitialState, refreshPrerequisites]);

  useEffect(() => {
    if (state?.discovery?.gameInstallPath !== undefined) {
      refreshPrerequisites(true);
    }
  }, [state?.discovery?.gameInstallPath, refreshPrerequisites]);

  const handleRescan = async () => {
    try {
      setIsBusy(true);
      const res = await window.gorilla.rescanSteam();
      setState((prev) => (prev ? { ...prev, ...res } : prev));
      showToast('success', 'Steam libraries and game files re-scanned.');
    } catch (err) {
      showToast('error', `Re-scan failed: ${(err as Error).message}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleSetGameFolder = async () => {
    try {
      setIsBusy(true);
      const res = await window.gorilla.setGameFolder();
      if (res.ok && res.discovery) {
        setState((prev) =>
          prev
            ? {
                ...prev,
                discovery: res.discovery!,
                buildGuard: res.buildGuard || prev.buildGuard,
                offlineStatus: res.offlineStatus || prev.offlineStatus,
                nativeStatus: res.nativeStatus || prev.nativeStatus,
              }
            : prev
        );
        showToast('success', res.message);
      } else if (res.message !== 'Cancelled.') {
        showToast('error', res.message);
      }
    } catch (err) {
      showToast('error', `Could not set game folder: ${(err as Error).message}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleOffline = async () => {
    if (!state) return;
    try {
      setIsBusy(true);
      const res = state.offlineStatus.isOfflineProtected
        ? await window.gorilla.disableOffline()
        : await window.gorilla.goOffline();

      if (res.data) {
        setState((prev) => (prev ? { ...prev, offlineStatus: res.data! } : prev));
      }
      showToast(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      showToast('error', `Offline toggle failed: ${(err as Error).message}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handlePlayOfflineNow = async () => {
    try {
      setIsBusy(true);
      const res = await window.gorilla.playOfflineNow();
      setState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          offlineStatus: res.offlineStatus || prev.offlineStatus,
          backups: res.backups || prev.backups,
          hookState: res.hookState || prev.hookState,
        };
      });
      showToast(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      showToast('error', `Launch failed: ${(err as Error).message}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleCreateBackup = async (options?: { label?: string; pinned?: boolean }) => {
    try {
      setIsBusy(true);
      const res = await window.gorilla.createBackup(options);
      setState((prev) => (prev ? { ...prev, backups: res.backups } : prev));
      showToast(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      showToast('error', `Backup failed: ${(err as Error).message}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleRestoreLatestBackup = async (
    backupId?: string,
    closeSteamFirst?: boolean
  ) => {
    try {
      setIsBusy(true);
      const res = await window.gorilla.restoreBackup(backupId, { closeSteamFirst });
      setState((prev) => (prev ? { ...prev, backups: res.backups } : prev));
      if (!res.ok && res.steamRunning && !closeSteamFirst) {
        return res;
      }
      showToast(res.ok ? 'success' : 'error', res.message);
      return res;
    } catch (err) {
      showToast('error', `Restore failed: ${(err as Error).message}`);
      return { ok: false, message: (err as Error).message };
    } finally {
      setIsBusy(false);
    }
  };

  const saveUnlocker = async (nextConfig: UnlockerConfig) => {
    try {
      setIsBusy(true);
      const res = await window.gorilla.updateUnlockerConfig(nextConfig);
      setState((prev) =>
        prev
          ? {
              ...prev,
              unlockerConfig: res.config,
              backups: res.backups,
              nativeStatus: res.nativeStatus,
            }
          : prev
      );
      if (res.liveAttachMessage) {
        showToast('success', res.liveAttachMessage);
      }
    } catch (err) {
      showToast('error', `Could not update unlocker: ${(err as Error).message}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleUpdateSignatures = async (manifest: SignaturesManifest) => {
    try {
      setIsBusy(true);
      const res = await window.gorilla.updateSignatures(manifest);
      setState((prev) =>
        prev
          ? {
              ...prev,
              signatures: res.signatures,
              buildGuard: res.buildGuard,
            }
          : prev
      );
      showToast(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      showToast('error', `Failed to update signatures: ${(err as Error).message}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleRefreshLog = async () => {
    try {
      const nativeStatus = await window.gorilla.refreshUnlockerLog();
      setState((prev) => (prev ? { ...prev, nativeStatus } : prev));
    } catch (err) {
      showToast('error', `Could not read log: ${(err as Error).message}`);
    }
  };

  const handleDropModPaths = async (paths: string[]) => {
    try {
      setIsBusy(true);
      let lastMsg = '';
      let anyOk = false;
      let latestMods = state?.mods || [];
      for (const p of paths) {
        const res = await window.gorilla.ingestMod(p);
        latestMods = res.mods;
        lastMsg = res.message;
        if (res.ok) anyOk = true;
      }
      setState((prev) => (prev ? { ...prev, mods: latestMods } : prev));
      if (lastMsg) showToast(anyOk ? 'success' : 'error', lastMsg);
    } catch (err) {
      showToast('error', `Mod import failed: ${(err as Error).message}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handlePickModFolder = async () => {
    try {
      setIsBusy(true);
      const res = await window.gorilla.pickModFolder();
      setState((prev) => (prev ? { ...prev, mods: res.mods } : prev));
      if (res.message !== 'Cancelled.') {
        showToast(res.ok ? 'success' : 'error', res.message);
      }
    } catch (err) {
      showToast('error', `Mod selection failed: ${(err as Error).message}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleMod = async (modId: string) => {
    try {
      setIsBusy(true);
      const res = await window.gorilla.toggleMod(modId);
      if (res.data) {
        setState((prev) => (prev ? { ...prev, mods: res.data! } : prev));
      }
    } catch (err) {
      showToast('error', `Toggle failed: ${(err as Error).message}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleRemoveMod = async (modId: string) => {
    try {
      setIsBusy(true);
      const res = await window.gorilla.removeMod(modId);
      if (res.data) {
        setState((prev) => (prev ? { ...prev, mods: res.data! } : prev));
      }
      showToast(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      showToast('error', `Remove failed: ${(err as Error).message}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleApplyMods = async () => {
    try {
      setIsBusy(true);
      const res = await window.gorilla.applyMods();
      setLastBakeResult(res);
      showToast(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      showToast('error', `Apply Mods failed: ${(err as Error).message}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleMakeUnlocksPermanent = async () => {
    try {
      setIsBusy(true);
      const res = await window.gorilla.makeUnlocksPermanent();
      setState((prev) =>
        prev
          ? {
              ...prev,
              backups: res.backups,
              discovery: res.discovery || prev.discovery,
              nativeStatus: res.nativeStatus || prev.nativeStatus,
            }
          : prev
      );
      showToast(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      showToast('error', `Permanent unlock failed: ${(err as Error).message}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleImportLoaderDll = async () => {
    try {
      setIsBusy(true);
      const res = await window.gorilla.importLoaderDll();
      if (res.ok && res.data) {
        setState((prev) => (prev ? { ...prev, nativeStatus: res.data! } : prev));
        showToast('success', res.message);
      } else if (res.message !== 'Cancelled.') {
        showToast('error', res.message);
      }
    } catch (err) {
      showToast('error', `Import Loader DLL failed: ${(err as Error).message}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleEncodeAndInjectImage = async (payload: {
    presetId: string;
    fileNameBase: string;
    width: number;
    height: number;
    ddsFormat: 'BC7_UNORM' | 'BC3_UNORM';
    pngBase64: string;
    ddsBase64?: string;
    target: 'save-container' | 'mods-override-cak';
    slotId?: string;
  }): Promise<boolean> => {
    try {
      setIsBusy(true);
      const res = await window.gorilla.encodeAndInjectImage(payload);
      setState((prev) =>
        prev
          ? {
              ...prev,
              backups: res.backups,
              mods: res.mods,
            }
          : prev
      );
      showToast(res.ok ? 'success' : 'error', res.message);
      return res.ok;
    } catch (err) {
      showToast('error', `Image export failed: ${(err as Error).message}`);
      return false;
    } finally {
      setIsBusy(false);
    }
  };

  const handleIndexRoster = useCallback(async (forceRefresh = false): Promise<RosterSuperstarEntry[]> => {
    try {
      if (forceRefresh) setIsBusy(true);
      const res = await window.gorilla.indexRoster(forceRefresh);
      const superstars = res.superstars || res.data || [];
      if (forceRefresh) {
        if (res.ok || res.success) {
          showToast('success', `Indexed ${superstars.length} playable Superstars & alt attires from stock .cak archives.`);
        } else {
          showToast('error', res.message);
        }
      }
      return superstars;
    } catch (err) {
      if (forceRefresh) {
        showToast('error', `Roster scan failed: ${(err as Error).message}`);
      }
      return [];
    } finally {
      if (forceRefresh) setIsBusy(false);
    }
  }, [showToast]);

  const handleExtractSuperstar = async (entry: RosterSuperstarEntry): Promise<MdlModelData | null> => {
    try {
      setIsBusy(true);
      const res = await window.gorilla.extractSuperstar(entry);
      showToast(res.ok ? 'success' : 'error', res.message);
      return res.data || null;
    } catch (err) {
      showToast('error', `Could not extract Superstar: ${(err as Error).message}`);
      return null;
    } finally {
      setIsBusy(false);
    }
  };

  const handlePickMdlFile = async (): Promise<MdlModelData | null> => {
    try {
      const res = await window.gorilla.pickMdlFile();
      if (res.ok && res.data) {
        showToast('success', res.message);
        return res.data;
      }
      if (res.message !== 'Cancelled.') {
        showToast('error', res.message);
      }
      return null;
    } catch (err) {
      showToast('error', `Could not open .mdl: ${(err as Error).message}`);
      return null;
    }
  };

  const handleSaveMdlEdits = async (model: MdlModelData) => {
    try {
      setIsBusy(true);
      const res = await window.gorilla.saveMdlEdits(model);
      setState((prev) => (prev ? { ...prev, mods: res.mods } : prev));
      showToast(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      showToast('error', `Save failed: ${(err as Error).message}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleSendToBlender = async (model: MdlModelData) => {
    try {
      setIsBusy(true);
      const res = await window.gorilla.sendToBlender(model);
      showToast(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      showToast('error', `Blender export failed: ${(err as Error).message}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleBakeNativeWrestler = async (payload: NativeWrestlerPayload) => {
    try {
      setIsBusy(true);
      const res = await window.gorilla.bakeNativeWrestler(payload);
      setState((prev) => (prev ? { ...prev, mods: res.mods } : prev));
      setLastBakeResult(res);
      showToast(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      showToast('error', `Wrestler bake failed: ${(err as Error).message}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleCawQuickEdit = async (
    action: 'max-attributes' | 'unlock-caw-parts' | 'copy-slot',
    options?: { sourceSlot?: number; targetSlot?: number }
  ) => {
    try {
      setIsBusy(true);
      const res = await window.gorilla.cawQuickEdit(action, options);
      setState((prev) => (prev ? { ...prev, backups: res.backups } : prev));
      showToast(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      showToast('error', `CAW Quick-Edit failed: ${(err as Error).message}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleMasterUnlocker = () => {
    if (!state) return;
    const next: UnlockerConfig = {
      ...state.unlockerConfig,
      masterEnabled: !state.unlockerConfig.masterEnabled,
    };
    saveUnlocker(next);
  };

  const handleToggleCategory = (categoryId: keyof UnlockerCategories) => {
    if (!state) return;
    const next: UnlockerConfig = {
      ...state.unlockerConfig,
      categories: {
        ...state.unlockerConfig.categories,
        [categoryId]: !state.unlockerConfig.categories[categoryId],
      },
    };
    saveUnlocker(next);
  };

  const handleOpenFolder = async (targetPath: string) => {
    const res = await window.gorilla.openFolder(targetPath);
    if (!res.ok) {
      showToast('error', res.message);
    }
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-[#1C1C1C] text-white overflow-hidden">
      <TitleBar />

      {isLoading || !state ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 text-white/70">
          <Loader2 className="w-7 h-7 animate-spin text-[#60CDFF]" />
          <p className="text-sm font-medium">Discovering Steam & WWE 2K26...</p>
        </div>
      ) : (
        <div className="flex-1 flex min-h-0">
          <Sidebar
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            hasUpdateWarning={state.buildGuard.status === 'unverified'}
            onOpenHowToUse={() => setHowToOpen(true)}
          />

          <div className="flex-1 flex flex-col min-w-0 bg-[#202020]">
            <TopStatusBar
              offlineStatus={state.offlineStatus}
              discovery={state.discovery}
              hookState={state.hookState}
              loaderStatus={systemPrerequisites?.loader.status}
              isBusy={isBusy}
              onToggleOffline={handleToggleOffline}
              onSetGameFolder={handleSetGameFolder}
            />

            <main className="flex-1 overflow-y-auto p-6">
              {activeTab === 'home' && (
                <HomePage
                  discovery={state.discovery}
                  buildGuard={state.buildGuard}
                  offlineStatus={state.offlineStatus}
                  unlockerConfig={state.unlockerConfig}
                  nativeStatus={state.nativeStatus}
                  systemPrerequisites={systemPrerequisites}
                  signatures={state.signatures}
                  backups={state.backups}
                  isBusy={isBusy}
                  onToggleMasterUnlocker={handleToggleMasterUnlocker}
                  onToggleCategory={handleToggleCategory}
                  onPlayOfflineNow={handlePlayOfflineNow}
                  onToggleOffline={handleToggleOffline}
                  onCreateBackup={handleCreateBackup}
                  onRestoreLatestBackup={handleRestoreLatestBackup}
                  onMakeUnlocksPermanent={handleMakeUnlocksPermanent}
                  onImportLoaderDll={handleImportLoaderDll}
                  onGoToUpdates={() => setActiveTab('updates')}
                  onRefreshPrerequisites={() => refreshPrerequisites(true)}
                  onNotify={showToast}
                />
              )}

              {activeTab === 'mods' && (
                <ModsPage
                  mods={state.mods}
                  stagingPath={state.discovery.stagingPath}
                  isBusy={isBusy}
                  lastBakeResult={lastBakeResult}
                  onDropPaths={handleDropModPaths}
                  onPickModFolder={handlePickModFolder}
                  onToggleMod={handleToggleMod}
                  onRemoveMod={handleRemoveMod}
                  onApplyMods={handleApplyMods}
                  onOpenFolder={handleOpenFolder}
                />
              )}

              {activeTab === 'images-ai' && (
                <ImagesAiFacePage
                  isBusy={isBusy}
                  onNotify={showToast}
                  onEncodeAndInject={handleEncodeAndInjectImage}
                />
              )}

              {activeTab === 'media' && (
                <MediaPage
                  isBusy={isBusy}
                  onNotify={showToast}
                  onModsUpdated={(mods) =>
                    setState((prev) => (prev ? { ...prev, mods } : prev))
                  }
                />
              )}

              {activeTab === 'builder-3d' && (
                <Builder3DPage
                  isBusy={isBusy}
                  onIndexRoster={handleIndexRoster}
                  onExtractSuperstar={handleExtractSuperstar}
                  onPickMdlFile={handlePickMdlFile}
                  onSaveMdlEdits={handleSaveMdlEdits}
                  onSendToBlender={handleSendToBlender}
                  onBakeNativeWrestler={handleBakeNativeWrestler}
                  onCawQuickEdit={handleCawQuickEdit}
                />
              )}

              {activeTab === 'updates' && (
                <UpdatesPage
                  discovery={state.discovery}
                  buildGuard={state.buildGuard}
                  signatures={state.signatures}
                  nativeStatus={state.nativeStatus}
                  offlineStatus={state.offlineStatus}
                  systemPrerequisites={systemPrerequisites}
                  isBusy={isBusy}
                  onRescan={handleRescan}
                  onSetGameFolder={handleSetGameFolder}
                  onImportLoaderDll={handleImportLoaderDll}
                  onOpenFolder={handleOpenFolder}
                  onUpdateSignatures={handleUpdateSignatures}
                  onRefreshLog={handleRefreshLog}
                  onRefreshPrerequisites={() => refreshPrerequisites(true)}
                  onNotify={showToast}
                />
              )}
            </main>
          </div>
        </div>
      )}

      <HowToUseModal
        open={howToOpen}
        initialDontShowAgain={dontShowHowToAgain}
        onClose={(dontShow) => {
          setHowToOpen(false);
          setDontShowHowToAgain(dontShow);
          window.gorilla
            .setAppConfig({ showHowToUseOnStartup: !dontShow })
            .catch(() => {});
        }}
      />

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-md rounded-xl bg-[#2C2C2C] border border-white/[0.12] shadow-fluentLg px-4 py-3 flex items-start gap-3">
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-[#6CCB5F] shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 text-[#FF99A4] shrink-0 mt-0.5" />
          )}
          <span className="text-xs text-white/90 leading-relaxed">{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-white/45 hover:text-white ml-1"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};

export default App;
