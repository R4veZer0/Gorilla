import React, { useEffect, useMemo, useState } from 'react';
import {
  Box,
  ChevronDown,
  Eye,
  EyeOff,
  FolderOpen,
  Layers,
  Loader2,
  Palette,
  RefreshCw,
  Save,
  Search,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { WrestlerViewport3D } from '../components/WrestlerViewport3D';
import {
  MdlModelData,
  NativeWrestlerPayload,
  RosterScanProgress,
  RosterSuperstarEntry,
  SubMeshPart,
} from '../types/gorilla';

const INITIAL_MODEL: MdlModelData = {
  name: 'No Model Loaded',
  sourcePath: null,
  proportions: {
    shoulderWidth: 1.0,
    torsoBulk: 1.0,
    headScale: 1.0,
  },
  availableTextures: [],
  parts: [],
};

interface Builder3DPageProps {
  isBusy: boolean;
  onIndexRoster: (forceRefresh?: boolean) => Promise<RosterSuperstarEntry[]>;
  onExtractSuperstar: (entry: RosterSuperstarEntry) => Promise<MdlModelData | null>;
  onPickMdlFile: () => Promise<MdlModelData | null>;
  onSaveMdlEdits: (model: MdlModelData) => Promise<void>;
  onSendToBlender: (model: MdlModelData) => Promise<void>;
  onBakeNativeWrestler: (payload: NativeWrestlerPayload) => Promise<void>;
  onCawQuickEdit: (
    action: 'max-attributes' | 'unlock-caw-parts' | 'copy-slot',
    options?: { sourceSlot?: number; targetSlot?: number }
  ) => Promise<void>;
}

export const Builder3DPage: React.FC<Builder3DPageProps> = ({
  isBusy,
  onIndexRoster,
  onExtractSuperstar,
  onPickMdlFile,
  onSaveMdlEdits,
  onSendToBlender,
  onBakeNativeWrestler,
  onCawQuickEdit: _onCawQuickEdit,
}) => {
  const [subTab, setSubTab] = useState<'editor' | 'native-builder' | 'caw-quick'>('editor');

  // In-game Roster Picker state
  const [roster, setRoster] = useState<RosterSuperstarEntry[]>(() => {
    try {
      const saved = localStorage.getItem('gorilla_roster_cache');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // Ignore storage error
    }
    return [];
  });
  const [rosterSearch, setRosterSearch] = useState('');
  const [rosterOpen, setRosterOpen] = useState(false);
  const [selectedRosterEntry, setSelectedRosterEntry] = useState<RosterSuperstarEntry | null>(null);
  const [scanProgress, setScanProgress] = useState<RosterScanProgress | null>(null);

  useEffect(() => {
    onIndexRoster(false).then((list) => {
      if (list.length > 0) {
        setRoster(list);
        setSelectedRosterEntry((prev) => {
          if (prev) return prev;
          return (
            list.find((r) => /^100\b/i.test(r.name) && /default attire/i.test(r.attireLabel)) ||
            list.find((r) => /^100\b/i.test(r.name)) ||
            list[0]
          );
        });
        try {
          localStorage.setItem('gorilla_roster_cache', JSON.stringify(list.slice(0, 2000)));
        } catch {
          // Ignore quota errors
        }
      }
    });
    const unsub = window.gorilla.onRosterScanProgress((prog) => {
      setScanProgress(prog.done ? null : prog);
    });
    return unsub;
  }, [onIndexRoster]);

  const filteredRoster = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    if (!q) return roster.slice(0, 60);
    return roster
      .filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          r.attireLabel.toLowerCase().includes(q) ||
          r.archiveName.toLowerCase().includes(q)
      )
      .slice(0, 60);
  }, [roster, rosterSearch]);

  // 3D Editor state
  const [model, setModel] = useState<MdlModelData>(INITIAL_MODEL);
  const [selectedPartId, setSelectedPartId] = useState<string>('part_ring_attire');

  // Native Wrestler Builder state
  const [wrestlerName, setWrestlerName] = useState('Custom Main Eventer');
  const [baseBody, setBaseBody] = useState('Athletic Heavyweight');
  const [hairStyle, setHairStyle] = useState('Slicked Back');
  const [attireStyle, setAttireStyle] = useState('Championship Trunks & Kickpads');
  const [entranceMotion, setEntranceMotion] = useState('Main Event Pyro Walk');
  const [movesetPreset, setMovesetPreset] = useState('Powerhouse / Striker');
  const [customFaceName, setCustomFaceName] = useState('AI Generated Face (512x512)');

  const selectedPart =
    model.parts.find((p) => p.id === selectedPartId) || model.parts[0];

  const handleOpenMdl = async () => {
    const loaded = await onPickMdlFile();
    if (loaded) {
      setModel(loaded);
      setSelectedRosterEntry(null);
      if (loaded.parts.length > 0) setSelectedPartId(loaded.parts[0].id);
    }
  };

  const handleSelectSuperstar = async (entry: RosterSuperstarEntry) => {
    setRosterOpen(false);
    setSelectedRosterEntry(entry);
    const loaded = await onExtractSuperstar(entry);
    if (loaded) {
      setModel(loaded);
      if (loaded.parts.length > 0) setSelectedPartId(loaded.parts[0].id);
    }
  };

  const updatePart = (partId: string, patch: Partial<SubMeshPart>) => {
    setModel((prev) => ({
      ...prev,
      parts: prev.parts.map((p) => (p.id === partId ? { ...p, ...patch } : p)),
    }));
  };

  const handleReplaceSubMesh = async (partId: string) => {
    const donor = await onPickMdlFile();
    if (!donor) return;
    const currentPart = model.parts.find((p) => p.id === partId);
    const matchingDonorPart =
      donor.parts.find((p) => p.category === currentPart?.category) || donor.parts[0];
    if (matchingDonorPart) {
      updatePart(partId, {
        visible: true,
        replacedFrom: donor.name,
        diffuseTextureName: matchingDonorPart.diffuseTextureName || currentPart?.diffuseTextureName || null,
      });
    }
  };

  const handleCycleTexture = (part: SubMeshPart) => {
    if (model.availableTextures.length === 0) return;
    const currentIdx = part.diffuseTextureName
      ? model.availableTextures.indexOf(part.diffuseTextureName)
      : -1;
    const nextTex =
      model.availableTextures[(currentIdx + 1) % model.availableTextures.length];
    updatePart(part.id, { diffuseTextureName: nextTex });
  };

  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-8">
      {/* Header & Sub-Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-white">3D & Wrestler Builder</h1>
          <p className="text-xs text-white/60 mt-1">
            Inspect `.mcd`/`.mdl`/`.obj` models with extracted textures in Three.js or bake native Superstars into{' '}
            <code className="text-white/85">mods_override.cak</code>.
          </p>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-[#272727] border border-white/[0.08]">
          {[
            { id: 'editor', label: '3D Model Editor', icon: Box },
            { id: 'native-builder', label: 'Native Wrestler Builder', icon: UserPlus },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id as typeof subTab)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#60CDFF] text-[#111111]'
                    : 'text-white/75 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 1. SIMPLE VISUAL 3D MODEL EDITOR */}
      {subTab === 'editor' && (
        <div className="space-y-4">
          {/* Searchable In-Game Superstar Roster Picker */}
          <div className="rounded-2xl bg-[#272727] border border-white/[0.08] p-4 shadow-fluent">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1">
                <button
                  type="button"
                  onClick={() => setRosterOpen((prev) => !prev)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#1C1C1C] border border-white/[0.12] hover:border-[#60CDFF]/60 flex items-center justify-between gap-3 text-left transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <UserCheck className="w-4 h-4 text-[#60CDFF] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">
                        {selectedRosterEntry
                          ? `${selectedRosterEntry.name} — ${selectedRosterEntry.attireLabel}`
                          : 'Select In-Game Superstar'}
                      </div>
                      <div className="text-[11px] text-white/50 truncate">
                        {scanProgress
                          ? `Scanning ${scanProgress.currentArchive} (${scanProgress.archiveIndex}/${scanProgress.totalArchives}) • ${scanProgress.superstarsFound} Superstars found...`
                          : roster.length > 0
                          ? `${roster.length} Superstars & alt attires indexed from hooked game archives`
                          : 'Click "Scan Game Roster" to index WWE 2K26 Superstars'}
                      </div>
                    </div>
                  </div>
                  <ChevronDown className="w-4 h-4 text-white/60 shrink-0" />
                </button>

                {rosterOpen && (
                  <div className="absolute left-0 right-0 mt-2 z-30 rounded-xl bg-[#242424] border border-white/[0.14] shadow-fluentLg overflow-hidden">
                    <div className="p-2.5 border-b border-white/[0.08] flex items-center gap-2">
                      <Search className="w-3.5 h-3.5 text-white/50" />
                      <input
                        type="text"
                        value={rosterSearch}
                        onChange={(e) => setRosterSearch(e.target.value)}
                        placeholder="Search Superstars, attires, Personas..."
                        autoFocus
                        className="w-full bg-transparent text-xs text-white placeholder:text-white/40 focus:outline-none"
                      />
                    </div>
                    <div className="max-h-64 overflow-y-auto divide-y divide-white/[0.05]">
                      {filteredRoster.length === 0 ? (
                        <div className="p-4 text-center text-xs text-white/50">
                          {roster.length === 0
                            ? 'No stock .cak Superstars indexed yet. Click "Scan Game Roster".'
                            : 'No matching Superstars found.'}
                        </div>
                      ) : (
                        filteredRoster.map((entry) => (
                          <button
                            key={entry.id}
                            type="button"
                            onClick={() => handleSelectSuperstar(entry)}
                            className="w-full px-3.5 py-2.5 text-left hover:bg-white/[0.06] flex items-center justify-between gap-2 transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-white truncate">
                                {entry.name}
                              </div>
                              <div className="text-[11px] text-white/55 truncate">
                                {entry.attireLabel} • {entry.archiveName}
                              </div>
                            </div>
                            {entry.isPersona && (
                              <span className="shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300">
                                Persona
                              </span>
                            )}
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    const list = await onIndexRoster(true);
                    setRoster(list);
                    try {
                      localStorage.setItem('gorilla_roster_cache', JSON.stringify(list.slice(0, 2000)));
                    } catch {
                      // Ignore quota errors
                    }
                    if (list.length > 0) setRosterOpen(true);
                  }}
                  disabled={isBusy}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#60CDFF]/15 hover:bg-[#60CDFF]/25 border border-[#60CDFF]/35 text-xs font-semibold text-[#60CDFF] transition-colors disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                  <span>Scan Game Roster</span>
                </button>

                <button
                  type="button"
                  onClick={handleOpenMdl}
                  disabled={isBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-xs font-medium text-white/85 transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-white/70" />
                  <span>Open .mdl</span>
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left: Three.js Viewport + Proportions + Export */}
            <div className="lg:col-span-7 space-y-4">
              <div className="rounded-2xl bg-[#272727] border border-white/[0.08] p-4 shadow-fluent space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">
                      {model.name}
                    </div>
                    <div className="text-[11px] text-white/50 truncate">
                      {model.gameRelativeDir
                        ? `Extracted from stock game (${model.gameRelativeDir})`
                        : model.sourcePath || 'Select an in-game Superstar above or open an external .mdl'}
                    </div>
                  </div>
                </div>

              <WrestlerViewport3D
                parts={model.parts}
                proportions={model.proportions}
                selectedPartId={selectedPart?.id || null}
                modelName={model.name}
                sourcePath={model.sourcePath}
              />

              {/* Proportion Sliders */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <ProportionSlider
                  label="Shoulder Width"
                  value={model.proportions.shoulderWidth}
                  onChange={(v) =>
                    setModel((prev) => ({
                      ...prev,
                      proportions: { ...prev.proportions, shoulderWidth: v },
                    }))
                  }
                />
                <ProportionSlider
                  label="Torso Bulk"
                  value={model.proportions.torsoBulk}
                  onChange={(v) =>
                    setModel((prev) => ({
                      ...prev,
                      proportions: { ...prev.proportions, torsoBulk: v },
                    }))
                  }
                />
                <ProportionSlider
                  label="Head Scale"
                  value={model.proportions.headScale}
                  onChange={(v) =>
                    setModel((prev) => ({
                      ...prev,
                      proportions: { ...prev.proportions, headScale: v },
                    }))
                  }
                />
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => onSaveMdlEdits(model)}
                  disabled={isBusy}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#60CDFF] hover:bg-[#75D4FF] text-[#111111] text-xs font-bold transition-colors disabled:opacity-50"
                >
                  {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>Save Edits to mods_override.cak</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSendToBlender(model)}
                  disabled={isBusy}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.12] text-white text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  <Box className="w-4 h-4 text-orange-400" />
                  <span>Send to Blender</span>
                </button>
              </div>
            </div>
          </div>

          {/* Right: Modular Sub-Mesh Checklist & Material Controls */}
          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-2xl bg-[#272727] border border-white/[0.08] p-4 shadow-fluent space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-white/55">
                Modular Sub-Meshes
              </h2>

              <div className="space-y-1.5">
                {model.parts.map((part) => {
                  const isSelected = selectedPart?.id === part.id;
                  return (
                    <div
                      key={part.id}
                      onClick={() => setSelectedPartId(part.id)}
                      className={`px-3 py-2.5 rounded-xl border cursor-pointer flex items-center justify-between gap-2 transition-all ${
                        isSelected
                          ? 'bg-white/[0.09] border-[#60CDFF]/60'
                          : 'bg-white/[0.02] border-white/[0.06] hover:bg-white/[0.05]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white truncate">
                          {part.name}
                        </div>
                        {part.replacedFrom && (
                          <div className="text-[10px] text-[#6CCB5F] truncate">
                            Swapped from {part.replacedFrom}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleReplaceSubMesh(part.id);
                          }}
                          title="Import replacement sub-mesh from another .mdl"
                          className="px-2 py-1 rounded-md bg-white/[0.07] hover:bg-white/[0.14] text-[10px] font-medium text-white/80"
                        >
                          Swap .mdl
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            updatePart(part.id, { visible: !part.visible });
                          }}
                          className={`p-1.5 rounded-md ${
                            part.visible
                              ? 'bg-[#60CDFF]/20 text-[#60CDFF]'
                              : 'bg-white/[0.05] text-white/35'
                          }`}
                        >
                          {part.visible ? (
                            <Eye className="w-3.5 h-3.5" />
                          ) : (
                            <EyeOff className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {selectedPart && (
              <div className="rounded-2xl bg-[#272727] border border-white/[0.08] p-4 shadow-fluent space-y-3.5">
                <div className="flex items-center gap-2">
                  <Palette className="w-4 h-4 text-[#60CDFF]" />
                  <h3 className="text-xs font-semibold text-white">
                    Material & Color: {selectedPart.name}
                  </h3>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-white/75">Color Tint (HSV / Hex)</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={selectedPart.tintHex}
                      onChange={(e) =>
                        updatePart(selectedPart.id, { tintHex: e.target.value })
                      }
                      className="w-8 h-8 rounded-md bg-transparent border-0 cursor-pointer"
                    />
                    <span className="text-xs font-mono text-white/80">
                      {selectedPart.tintHex.toUpperCase()}
                    </span>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-white/75">Surface Roughness</span>
                    <span className="font-mono text-[#60CDFF]">
                      {selectedPart.roughness.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.05}
                    max={1}
                    step={0.01}
                    value={selectedPart.roughness}
                    onChange={(e) =>
                      updatePart(selectedPart.id, { roughness: Number(e.target.value) })
                    }
                    className="w-full accent-[#60CDFF] cursor-pointer"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <div className="min-w-0">
                    <div className="text-[11px] text-white/55">Diffuse Texture</div>
                    <div className="text-xs font-mono text-white/90 truncate">
                      {selectedPart.diffuseTextureName || 'None assigned'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCycleTexture(selectedPart)}
                    className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-white"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-[#60CDFF]" />
                    <span>Swap Texture</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
        </div>
      )}

      {/* 2. NATIVE WRESTLER BUILDER (100-CAW LIMIT BYPASS) */}
      {subTab === 'native-builder' && (
        <div className="rounded-2xl bg-[#272727] border border-white/[0.08] p-6 shadow-fluent space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-white">
                Native Wrestler Builder (100-CAW Limit Bypass)
              </h2>
              <p className="text-xs text-white/60 mt-0.5">
                Assembles your body, custom AI face, attire, entrance, and moveset into a native Superstar slot inside{' '}
                <code className="text-white/85">mods_override.cak</code> — zero CAW save slots used.
              </p>
            </div>
            <span className="text-[11px] font-semibold px-3 py-1 rounded-full bg-[#6CCB5F]/15 text-[#6CCB5F] self-start">
              Unlimited Native Slots
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <FieldInput
              label="Superstar Display Name"
              value={wrestlerName}
              onChange={setWrestlerName}
            />
            <SelectInput
              label="Base Body & Head Rig"
              value={baseBody}
              onChange={setBaseBody}
              options={[
                'Athletic Heavyweight',
                'Cruiserweight / High-Flyer',
                'Super Heavyweight Powerhouse',
                'Women’s Division Athletic',
              ]}
            />
            <SelectInput
              label="Custom AI Face / Portrait"
              value={customFaceName}
              onChange={setCustomFaceName}
              options={[
                'AI Generated Face (512x512)',
                'Custom Portrait Render (1024x1024)',
                'Use Loaded .mdl Head Mesh',
              ]}
            />
            <SelectInput
              label="Hair & Mask Preset"
              value={hairStyle}
              onChange={setHairStyle}
              options={[
                'Slicked Back',
                'Long Flowing',
                'Buzzcut + Beard',
                'Lucha Mask (Custom Tint)',
              ]}
            />
            <SelectInput
              label="Ring Attire Package"
              value={attireStyle}
              onChange={setAttireStyle}
              options={[
                'Championship Trunks & Kickpads',
                'Long Tights + Entrance Jacket',
                'Street Fight Gear',
                'Use Current 3D Editor Attire',
              ]}
            />
            <SelectInput
              label="Entrance Motion & Moveset"
              value={`${entranceMotion} • ${movesetPreset}`}
              onChange={(val) => {
                const [ent, mov] = val.split(' • ');
                setEntranceMotion(ent);
                setMovesetPreset(mov || movesetPreset);
              }}
              options={[
                'Main Event Pyro Walk • Powerhouse / Striker',
                'Dark Fog Spotlight • Technical Submission',
                'High-Energy Sprint • Lucha High-Flyer',
              ]}
            />
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="button"
              disabled={isBusy || !wrestlerName.trim()}
              onClick={() =>
                onBakeNativeWrestler({
                  wrestlerName,
                  baseBody,
                  hairStyle,
                  attireStyle,
                  entranceMotion,
                  movesetPreset,
                  customFaceName,
                  proportions: model.proportions,
                  parts: model.parts,
                })
              }
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#60CDFF] hover:bg-[#75D4FF] text-[#111111] text-xs font-bold shadow-sm transition-all disabled:opacity-45"
            >
              {isBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Layers className="w-4 h-4" />
              )}
              <span>Bake Superstar into mods_override.cak</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

const ProportionSlider: React.FC<{
  label: string;
  value: number;
  onChange: (val: number) => void;
}> = ({ label, value, onChange }) => (
  <div className="p-2.5 rounded-xl bg-white/[0.03] border border-white/[0.06]">
    <div className="flex items-center justify-between text-[11px] mb-1">
      <span className="text-white/75 font-medium">{label}</span>
      <span className="font-mono text-[#60CDFF]">{value.toFixed(2)}x</span>
    </div>
    <input
      type="range"
      min={0.75}
      max={1.35}
      step={0.01}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full accent-[#60CDFF] cursor-pointer"
    />
  </div>
);

const FieldInput: React.FC<{
  label: string;
  value: string;
  onChange: (val: string) => void;
}> = ({ label, value, onChange }) => (
  <div>
    <label className="block text-[11px] font-medium text-white/60 mb-1">{label}</label>
    <input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full px-3 py-2 rounded-lg bg-[#1C1C1C] border border-white/[0.1] text-xs text-white focus:outline-none focus:border-[#60CDFF]"
    />
  </div>
);

const SelectInput: React.FC<{
  label: string;
  value: string;
  options: string[];
  onChange: (val: string) => void;
}> = ({ label, value, options, onChange }) => (
  <div>
    <label className="block text-[11px] font-medium text-white/60 mb-1">{label}</label>
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full px-3 py-2 rounded-lg bg-[#1C1C1C] border border-white/[0.1] text-xs text-white focus:outline-none focus:border-[#60CDFF]"
    >
      {options.map((opt) => (
        <option key={opt} value={opt}>
          {opt}
        </option>
      ))}
    </select>
  </div>
);
