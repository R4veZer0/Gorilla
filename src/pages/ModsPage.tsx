import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Flame,
  FolderOpen,
  FolderPlus,
  Layers,
  Loader2,
  Package,
  ShieldCheck,
  Swords,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { ModBakeResult, ModCategory, ModEntry } from '../types/gorilla';
import { ModCompatibilityScannerCard } from '../components/ModCompatibilityScannerCard';

interface ModsPageProps {
  mods: ModEntry[];
  stagingPath: string;
  isBusy: boolean;
  lastBakeResult: ModBakeResult | null;
  onDropPaths: (paths: string[]) => Promise<void>;
  onPickModFolder: () => Promise<void>;
  onToggleMod: (modId: string) => Promise<void>;
  onRemoveMod: (modId: string) => Promise<void>;
  onApplyMods: () => Promise<void>;
  onOpenFolder: (path: string) => void;
}

const CATEGORY_COLORS: Record<ModCategory, string> = {
  'New Superstar Slot': 'bg-[#60CDFF]/15 text-[#60CDFF] border-[#60CDFF]/30',
  'Alternate Attire': 'bg-purple-400/15 text-purple-300 border-purple-400/30',
  'New Arena Slot': 'bg-emerald-400/15 text-emerald-300 border-emerald-400/30',
  'Championship Belt': 'bg-amber-400/15 text-amber-300 border-amber-400/30',
  'Arena/Show GFX': 'bg-pink-400/15 text-pink-300 border-pink-400/30',
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ModsPage: React.FC<ModsPageProps> = ({
  mods,
  stagingPath,
  isBusy,
  lastBakeResult,
  onDropPaths,
  onPickModFolder,
  onToggleMod,
  onRemoveMod,
  onApplyMods,
  onOpenFolder,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [carnageLoaded, setCarnageLoaded] = useState(false);
  const [wheelPreset, setWheelPreset] = useState<'stock' | 'ecw_deathmatch' | 'attitude_hardcore' | 'custom'>('stock');
  const [weaponSlots, setWeaponSlots] = useState<[number, number, number, number, number, number]>([
    21, 4, 4112, 11, 102, 4322,
  ]);
  const [ringsidePreset, setRingsidePreset] = useState<'stock' | 'doors_tables' | 'glass_chaos'>('stock');
  const [weaponCatalogue, setWeaponCatalogue] = useState<
    Array<{ propId: number; sdbNameId: number; label: string; category: 'stock' | 'hardcore' }>
  >([]);
  const [presetMap, setPresetMap] = useState<
    Record<'stock' | 'ecw_deathmatch' | 'attitude_hardcore', [number, number, number, number, number, number]>
  >({
    stock: [21, 4, 4112, 11, 102, 4322],
    ecw_deathmatch: [4116, 4118, 4412, 9257, 9431, 4322],
    attitude_hardcore: [4, 4112, 5, 167, 4322, 6333],
  });
  const [embeddedCarnageFiles, setEmbeddedCarnageFiles] = useState<string[]>([]);
  const [carnageBusy, setCarnageBusy] = useState(false);
  const [carnageMsg, setCarnageMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    window.gorilla
      .getCarnageState()
      .then((res) => {
        if (res?.state) {
          setWheelPreset(res.state.weaponWheelPreset);
          setWeaponSlots(res.state.weaponSlots);
          setRingsidePreset(res.state.ringsidePreset);
          setEmbeddedCarnageFiles(res.state.embeddedFiles || []);
        }
        if (Array.isArray(res?.catalogue)) setWeaponCatalogue(res.catalogue);
        if (res?.presets) setPresetMap(res.presets);
        setCarnageLoaded(true);
      })
      .catch(() => {
        // Non-fatal
      });
  }, []);

  const handleSelectWheelPreset = (preset: 'stock' | 'ecw_deathmatch' | 'attitude_hardcore') => {
    setWheelPreset(preset);
    if (presetMap[preset]) {
      setWeaponSlots([...presetMap[preset]] as [number, number, number, number, number, number]);
    }
  };

  const handleSlotChange = (idx: number, propId: number) => {
    const next = [...weaponSlots] as [number, number, number, number, number, number];
    next[idx] = propId;
    setWeaponSlots(next);
    setWheelPreset('custom');
  };

  const handleBakeCarnage = async () => {
    if (carnageBusy || isBusy) return;
    setCarnageBusy(true);
    setCarnageMsg(null);
    try {
      const res = await window.gorilla.applyCarnagePresets({
        weaponWheelPreset: wheelPreset,
        weaponSlots,
        ringsidePreset,
      });
      if (res?.state) {
        setWheelPreset(res.state.weaponWheelPreset);
        setWeaponSlots(res.state.weaponSlots);
        setRingsidePreset(res.state.ringsidePreset);
        setEmbeddedCarnageFiles(res.state.embeddedFiles || []);
      }
      setCarnageMsg({ ok: res.ok, text: res.message });
    } catch (err) {
      setCarnageMsg({ ok: false, text: (err as Error).message });
    } finally {
      setCarnageBusy(false);
    }
  };

  const activeCount = mods.filter((m) => m.enabled).length;

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    const files = Array.from(e.dataTransfer.files || []);
    const paths = files
      .map((f) => window.gorilla.getPathForDroppedFile(f))
      .filter((p) => Boolean(p));

    if (paths.length > 0) {
      await onDropPaths(paths);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-8">
      {/* Header & Primary Apply Mods Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-white">Mods & Asset Baker</h1>
          <p className="text-xs text-white/60 mt-1">
            Drop PWM packages here. Gorilla allocates slots automatically and bakes into{' '}
            <code className="text-white/85">mods_override.cak</code> without touching stock game files.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => onOpenFolder(stagingPath)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-xs font-medium text-white/85 transition-colors"
          >
            <FolderOpen className="w-4 h-4 text-[#60CDFF]" />
            <span>Staging</span>
          </button>

          <button
            type="button"
            onClick={onApplyMods}
            disabled={isBusy}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#60CDFF] hover:bg-[#75D4FF] text-[#111111] text-xs font-bold shadow-sm transition-all disabled:opacity-50"
          >
            {isBusy ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Layers className="w-4 h-4" />
            )}
            <span>Apply Mods ({activeCount})</span>
          </button>
        </div>
      </div>

      {/* Read-Only Mod Compatibility Scanner */}
      <ModCompatibilityScannerCard />

      {/* Drag-and-Drop PWM Package Ingestion Zone */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`rounded-2xl border-2 border-dashed p-7 text-center transition-all ${
          isDragging
            ? 'border-[#60CDFF] bg-[#60CDFF]/10 scale-[1.005]'
            : 'border-white/[0.14] bg-[#272727] hover:border-white/[0.25]'
        }`}
      >
        <div className="w-12 h-12 rounded-2xl bg-[#60CDFF]/15 text-[#60CDFF] flex items-center justify-center mx-auto">
          <UploadCloud className="w-6 h-6" />
        </div>
        <h2 className="text-sm font-semibold text-white mt-3">
          Drag & Drop PWM Mod Packages Here
        </h2>
        <p className="text-xs text-white/60 mt-1 max-w-lg mx-auto">
          Supports <span className="text-white/85">.zip</span>, <span className="text-white/85">.7z</span>,{' '}
          <span className="text-white/85">.rar</span>, extracted BakeMe/native folders, and standalone{' '}
          <span className="text-white/85">.cak</span> / <span className="text-white/85">.jsfb</span> files.
        </p>

        <div className="mt-4">
          <button
            type="button"
            onClick={onPickModFolder}
            disabled={isBusy}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-xs font-semibold text-white transition-colors disabled:opacity-50"
          >
            <FolderPlus className="w-4 h-4 text-[#60CDFF]" />
            <span>Browse Folder or Archive</span>
          </button>
        </div>
      </div>

      {/* Last Bake Result Banner */}
      {lastBakeResult && (
        <div className="space-y-2">
          <div
            className={`rounded-xl px-4 py-3 border flex items-center justify-between gap-4 ${
              lastBakeResult.ok
                ? 'bg-[#6CCB5F]/10 border-[#6CCB5F]/35 text-[#6CCB5F]'
                : 'bg-[#FF99A4]/10 border-[#FF99A4]/35 text-[#FF99A4]'
            }`}
          >
            <div className="flex items-center gap-2.5 text-xs font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span className="text-white/90">{lastBakeResult.message}</span>
            </div>
            {lastBakeResult.outputPath && (
              <span className="text-[11px] font-mono text-white/60 truncate max-w-xs">
                {formatBytes(lastBakeResult.bytes)}
              </span>
            )}
          </div>
          {lastBakeResult.warnings && lastBakeResult.warnings.length > 0 && (
            <div className="rounded-xl px-4 py-2.5 border border-amber-400/35 bg-amber-400/10 text-xs text-amber-200 space-y-1">
              {lastBakeResult.warnings.map((w, idx) => (
                <div key={idx}>{w}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Installed Mods List */}
      <section className="rounded-2xl bg-[#272727] border border-white/[0.08] shadow-fluent overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Package className="w-4 h-4 text-[#60CDFF]" />
            <h3 className="text-sm font-semibold text-white">
              Installed Mods ({mods.length})
            </h3>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#6CCB5F]">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Auto Slot Collision Protection Active</span>
          </div>
        </div>

        {mods.length === 0 ? (
          <div className="p-8 text-center text-xs text-white/50">
            No mods added yet. Drop a PWM archive or folder above to get started.
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {mods.map((mod) => (
              <div
                key={mod.id}
                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-white/[0.02] transition-colors"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-white truncate">
                      {mod.name}
                    </span>
                    <span
                      className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                        CATEGORY_COLORS[mod.category]
                      }`}
                    >
                      {mod.category}
                    </span>
                    {mod.allocatedSlotId !== null && (
                      <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md bg-white/[0.07] text-white/85">
                        {mod.slotType === 'arena'
                          ? `Arena #${mod.allocatedSlotId}`
                          : mod.slotType === 'belt'
                          ? `Belt #${mod.allocatedSlotId}`
                          : `Slot #${mod.allocatedSlotId}`}
                      </span>
                    )}
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${
                        mod.enabled
                          ? 'bg-emerald-400/15 text-emerald-300'
                          : 'bg-white/[0.06] text-white/45'
                      }`}
                    >
                      {mod.enabled ? 'Ready for Bake' : 'Excluded'}
                    </span>
                  </div>
                  <div className="text-[11px] text-white/50 flex flex-wrap items-center gap-2">
                    <span>{mod.fileCount} files</span>
                    <span>•</span>
                    <span>{formatBytes(mod.sizeBytes)}</span>
                    {mod.jsfbCount > 0 && (
                      <>
                        <span>•</span>
                        <span className="text-[#60CDFF]/85">
                          {mod.jsfbCount} JSFB profile(s)
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  {/* Single-click On/Off Toggle */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={mod.enabled}
                    onClick={() => onToggleMod(mod.id)}
                    disabled={isBusy}
                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                      mod.enabled ? 'bg-[#60CDFF]' : 'bg-white/15'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
                        mod.enabled
                          ? 'translate-x-6 bg-[#111111]'
                          : 'translate-x-1 bg-white/80'
                      }`}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => onRemoveMod(mod.id)}
                    disabled={isBusy}
                    title="Remove mod"
                    className="p-1.5 rounded-lg text-white/45 hover:text-[#FF99A4] hover:bg-white/[0.06] transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Weapons & Ringside Carnage Builder */}
      <section className="rounded-xl bg-[#202020] border border-white/[0.08] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Flame className="w-4 h-4 text-amber-400" />
            <h2 className="text-sm font-medium text-white">Weapons &amp; Ringside Carnage Builder</h2>
            <span
              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                embeddedCarnageFiles.length > 0
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : 'bg-white/[0.06] text-white/55 border-white/10'
              }`}
            >
              {embeddedCarnageFiles.length > 0
                ? `ACTIVE (${embeddedCarnageFiles.length} JSFB IN MODS_OVERRIDE.CAK)`
                : 'STOCK'}
            </span>
          </div>

          <button
            type="button"
            onClick={handleBakeCarnage}
            disabled={carnageBusy || isBusy || !carnageLoaded}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-[#60CDFF] hover:bg-[#75D4FF] disabled:opacity-50 text-[#111111] font-semibold text-xs transition-colors"
          >
            {carnageBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Swords className="w-3.5 h-3.5" />
            )}
            <span>Bake to mods_override.cak</span>
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* 1. 6-Slot Under-the-Ring Weapon Wheel */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-white">6-Slot Under-the-Ring Weapon Wheel</h3>
                <p className="text-[11px] text-white/55">
                  Unlocks hidden hardcore props (Light Tube, Barbed Wire Bat, Door, Glass, Thumbtacks, Chainsaw) in Match Creator.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'stock', label: 'Stock' },
                    { id: 'ecw_deathmatch', label: 'ECW Deathmatch' },
                    { id: 'attitude_hardcore', label: 'Attitude Era Hardcore' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleSelectWheelPreset(p.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                      wheelPreset === p.id
                        ? 'bg-[#60CDFF]/20 text-[#60CDFF] border-[#60CDFF]/50'
                        : 'bg-[#2A2A2A] text-white/70 border-white/[0.08] hover:text-white'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {weaponSlots.map((slotPropId, idx) => (
                <div
                  key={idx}
                  className="rounded-lg bg-[#1A1A1A] border border-white/[0.08] px-3 py-2 flex flex-col gap-1"
                >
                  <label className="text-[10px] uppercase tracking-wider text-white/45 font-semibold">
                    Wheel Slot {idx + 1}
                  </label>
                  <select
                    value={slotPropId}
                    onChange={(e) => handleSlotChange(idx, Number(e.target.value))}
                    className="bg-[#262626] text-xs text-white rounded px-2 py-1.5 border border-white/10 focus:outline-none focus:border-[#60CDFF]/60"
                  >
                    {weaponCatalogue.map((item) => (
                      <option key={item.propId} value={item.propId}>
                        {item.label} {item.category === 'hardcore' ? '(Hardcore)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>

          {/* 2. Ringside Carnage PropSet */}
          <div className="space-y-2.5 pt-2 border-t border-white/[0.06]">
            <div>
              <h3 className="text-xs font-semibold text-white">Ringside Carnage PropSet (Classic &amp; Standard Arenas)</h3>
              <p className="text-[11px] text-white/55">
                Pre-stages breakable doors, glass panes, and extra tables around ringside without overlapping posts or barricades.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(
                [
                  {
                    id: 'stock',
                    title: 'Stock Ringside',
                    desc: 'Clean vanilla arena layout',
                  },
                  {
                    id: 'doors_tables',
                    title: 'Doors & Extra Tables',
                    desc: '2 breakable doors + 2 extra tables',
                  },
                  {
                    id: 'glass_chaos',
                    title: 'Glass & Hardcore Chaos',
                    desc: '2 glass panes + 2 doors + 2 dynamic tables',
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRingsidePreset(opt.id)}
                  className={`text-left rounded-lg p-3 border transition-colors ${
                    ringsidePreset === opt.id
                      ? 'bg-[#60CDFF]/15 border-[#60CDFF]/60 text-white'
                      : 'bg-[#1A1A1A] border-white/[0.08] text-white/75 hover:border-white/20'
                  }`}
                >
                  <div className="text-xs font-semibold">{opt.title}</div>
                  <div className="text-[11px] text-white/55 mt-0.5">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>
        </div>

        {carnageMsg && (
          <div
            className={`px-5 py-2.5 text-xs border-t border-white/[0.07] ${
              carnageMsg.ok
                ? 'bg-[#60CDFF]/10 text-[#60CDFF]'
                : 'bg-[#FF99A4]/10 text-[#FF99A4]'
            }`}
          >
            {carnageMsg.text}
          </div>
        )}
      </section>
    </div>
  );
};
