import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import { SteamDiscoveryResult } from '../types';
import { unpackOverrideIntoDir } from './creationLogoInjector';
import { extractStockEntryFromBakedCak, syncAuroraModManifest } from './permanentUnlocker';

export type WeaponWheelPresetId = 'stock' | 'ecw_deathmatch' | 'attitude_hardcore' | 'custom';
export type RingsideCarnagePresetId = 'stock' | 'doors_tables' | 'glass_chaos';

export interface WeaponCatalogueItem {
  propId: number;
  sdbNameId: number;
  label: string;
  category: 'stock' | 'hardcore';
}

export interface CarnagePresetsState {
  weaponWheelPreset: WeaponWheelPresetId;
  weaponSlots: [number, number, number, number, number, number];
  ringsidePreset: RingsideCarnagePresetId;
  updatedAt?: string;
  embeddedFiles?: string[];
}

export const WEAPON_CATALOGUE: WeaponCatalogueItem[] = [
  { propId: 4, sdbNameId: 4243044350, label: 'Steel Chair', category: 'stock' },
  { propId: 4112, sdbNameId: 2245748427, label: 'Kendo Stick', category: 'stock' },
  { propId: 5, sdbNameId: 3562040523, label: 'Table', category: 'stock' },
  { propId: 11, sdbNameId: 1272619924, label: 'Ladder', category: 'stock' },
  { propId: 102, sdbNameId: 2063057400, label: 'Sledgehammer', category: 'stock' },
  { propId: 21, sdbNameId: 2925785345, label: 'Baseball Bat', category: 'stock' },
  { propId: 167, sdbNameId: 788490917, label: 'Trash Can', category: 'stock' },
  { propId: 4116, sdbNameId: 2209467760, label: 'Light Tube', category: 'hardcore' },
  { propId: 4118, sdbNameId: 1467722139, label: 'Barbed Wire Bat', category: 'hardcore' },
  { propId: 4412, sdbNameId: 835551875, label: 'Breakable Door', category: 'hardcore' },
  { propId: 9257, sdbNameId: 4293629912, label: 'Glass Pane', category: 'hardcore' },
  { propId: 9431, sdbNameId: 1442560308, label: 'Thumbtacks Pouch', category: 'hardcore' },
  { propId: 4322, sdbNameId: 624401594, label: 'Stop Sign', category: 'hardcore' },
  { propId: 6072, sdbNameId: 4168678697, label: 'Chainsaw', category: 'hardcore' },
  { propId: 9339, sdbNameId: 4175963629, label: 'Shopping Cart', category: 'hardcore' },
  { propId: 6333, sdbNameId: 2303302270, label: 'Guitar', category: 'hardcore' },
  { propId: 4114, sdbNameId: 3350396515, label: 'Hockey Stick', category: 'hardcore' },
  { propId: 9448, sdbNameId: 1462021053, label: 'Wrench', category: 'hardcore' },
  { propId: 2996, sdbNameId: 2367016232, label: 'Janice', category: 'hardcore' },
  { propId: 4328, sdbNameId: 2145227827, label: 'Royal Rumble Chair', category: 'hardcore' },
];

export const WEAPON_WHEEL_PRESETS: Record<
  Exclude<WeaponWheelPresetId, 'custom'>,
  [number, number, number, number, number, number]
> = {
  stock: [21, 4, 4112, 11, 102, 4322],
  ecw_deathmatch: [4116, 4118, 4412, 9257, 9431, 4322],
  attitude_hardcore: [4, 4112, 5, 167, 4322, 6333],
};

const RINGSIDE_PROPSET_PATHS = [
  'Environment/PropsSet/PropsSet_Gameplay_ClassicAT.jsfb',
  'Environment/PropsSet/PropsSet_501.jsfb',
  'Environment/PropsSet/PropsSet_502.jsfb',
];

const MATCH_CREATOR_TABLES_PATH = 'MatchCreator/MatchCreatorTables.jsfb';

import { getConfigDir, getLogsDir } from './appPaths';
function getCarnagePresetsPath(): string {
  return path.join(getConfigDir(), 'carnage-presets.json');
}
function getEmulatorLogPath(): string {
  return path.join(getLogsDir(), 'emulator_traffic.log');
}

interface RingsideSpawn {
  propId: number;
  x: number;
  y: number;
  z: number;
}

const RINGSIDE_SPAWNS: Record<Exclude<RingsideCarnagePresetId, 'stock'>, RingsideSpawn[]> = {
  doors_tables: [
    { propId: 4412, x: 475.0, y: 0.0, z: 0.0 },
    { propId: 4412, x: -475.0, y: 0.0, z: 0.0 },
    { propId: 5, x: 0.0, y: 0.0, z: 520.0 },
    { propId: 5, x: -220.0, y: 0.0, z: 520.0 },
  ],
  glass_chaos: [
    { propId: 9257, x: 475.0, y: 0.0, z: 0.0 },
    { propId: 9257, x: -475.0, y: 0.0, z: 0.0 },
    { propId: 4412, x: 220.0, y: 0.0, z: 520.0 },
    { propId: 4412, x: -220.0, y: 0.0, z: 520.0 },
    { propId: 4418, x: 0.0, y: 0.0, z: 520.0 },
    { propId: 4418, x: 475.0, y: 0.0, z: 200.0 },
  ],
};

let carnageCakMutex: Promise<void> = Promise.resolve();
function withCarnageCakLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = carnageCakMutex.then(fn, fn);
  carnageCakMutex = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function resolveRefPath(relPath: string): string | null {
  const candidates = [
    path.join(app.getAppPath(), 'reference-schemas', relPath),
    path.join(process.cwd(), 'reference-schemas', relPath),
    path.join(process.resourcesPath || '', 'reference-schemas', relPath),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

function appendCarnageLog(line: string): void {
  try {
    const logPath = getEmulatorLogPath();
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${line}\n`, 'utf-8');
  } catch {
    // Non-fatal
  }
}

export function getCarnagePresetsState(): CarnagePresetsState {
  try {
    const presetsPath = getCarnagePresetsPath();
    if (fs.existsSync(presetsPath)) {
      const parsed = JSON.parse(fs.readFileSync(presetsPath, 'utf-8')) as Partial<CarnagePresetsState>;
      const slots = Array.isArray(parsed.weaponSlots) && parsed.weaponSlots.length === 6
        ? (parsed.weaponSlots.map((n) => Number(n) || 4) as [number, number, number, number, number, number])
        : [...WEAPON_WHEEL_PRESETS.stock] as [number, number, number, number, number, number];
      return {
        weaponWheelPreset: parsed.weaponWheelPreset || 'stock',
        weaponSlots: slots,
        ringsidePreset: parsed.ringsidePreset || 'stock',
        updatedAt: parsed.updatedAt,
        embeddedFiles: parsed.embeddedFiles || [],
      };
    }
  } catch {
    // Fallback to stock
  }
  return {
    weaponWheelPreset: 'stock',
    weaponSlots: [...WEAPON_WHEEL_PRESETS.stock] as [number, number, number, number, number, number],
    ringsidePreset: 'stock',
    embeddedFiles: [],
  };
}

function saveCarnagePresetsState(state: CarnagePresetsState): void {
  const presetsPath = getCarnagePresetsPath();
  fs.mkdirSync(path.dirname(presetsPath), { recursive: true });
  fs.writeFileSync(presetsPath, JSON.stringify(state, null, 2), 'utf-8');
}

/**
 * Patches MatchCreator/MatchCreatorTables.jsfb weapon_wheel via matchcreator-weapon-wheel.js
 * so any missing hardcore props are registered and slots 0..5 match weaponSlots.
 */
function patchMatchCreatorWeaponWheel(
  srcBuf: Buffer,
  weaponSlots: [number, number, number, number, number, number],
  wheelTool: {
    inspectWeaponWheel: (buf: Buffer) => {
      rows: Array<{ index: number; propId: number; sdbNameId: number; unknownU64: string }>;
    };
    updateWeaponWheel: (
      buf: Buffer,
      updates: Array<{ propId: number; sdbNameId: number }>
    ) => { buffer: Buffer; rowCount: number };
  }
): Buffer {
  const catById = new Map(WEAPON_CATALOGUE.map((c) => [c.propId, c]));
  const initial = wheelTool.inspectWeaponWheel(srcBuf);
  const existingIds = new Set(initial.rows.map((r) => r.propId));

  // 1. Ensure all selected hardcore props (and full catalogue hardcore props) are registered in weapon_wheel
  const missingUpdates: Array<{ propId: number; sdbNameId: number }> = [];
  for (const item of WEAPON_CATALOGUE) {
    if (!existingIds.has(item.propId)) {
      missingUpdates.push({ propId: item.propId, sdbNameId: item.sdbNameId });
    }
  }
  let out = srcBuf;
  if (missingUpdates.length > 0) {
    out = wheelTool.updateWeaponWheel(out, missingUpdates).buffer;
  }

  // 2. Place the chosen 6-slot loadout at rows 0..5 while preserving valid unique propId/sdbNameId pairs
  const after = wheelTool.inspectWeaponWheel(out);
  const rowById = new Map(after.rows.map((r) => [r.propId, r]));
  const orderedIds: number[] = [];
  const seen = new Set<number>();
  for (const pid of weaponSlots) {
    if (!seen.has(pid) && (rowById.has(pid) || catById.has(pid))) {
      orderedIds.push(pid);
      seen.add(pid);
    }
  }
  for (const r of after.rows) {
    if (!seen.has(r.propId)) {
      orderedIds.push(r.propId);
      seen.add(r.propId);
    }
  }

  // Build ordered updates array matching row count
  const reorderedUpdates = orderedIds.slice(0, after.rows.length).map((pid) => {
    const existing = rowById.get(pid);
    const cat = catById.get(pid);
    return {
      propId: pid,
      sdbNameId: existing?.sdbNameId || cat?.sdbNameId || 4243044350,
    };
  });

  // Note: updateWeaponWheel matches by propId, so we write rows 0..5 directly via jsfb-append-lib if reordering
  const jsfbLibPath = resolveRefPath(path.join('animation', 'tools', 'jsfb-append-lib.js'));
  if (!jsfbLibPath) return out;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fb = require(jsfbLibPath);
  const root = out.readUInt32LE(0);
  const wheelTableOff = fb.followChain(out, root, [3]);
  const wheelTable = fb.tableAt(out, wheelTableOff);
  const dataFld = fb.fieldByIndex(wheelTable, 0);
  const vecOff = dataFld.at + out.readUInt32LE(dataFld.at);
  const vec = fb.readVector(out, vecOff);

  for (let i = 0; i < Math.min(reorderedUpdates.length, vec.tables.length); i++) {
    const rowOff = vec.tables[i];
    const rowTbl = fb.tableAt(out, rowOff);
    const pFld = fb.fieldByIndex(rowTbl, 0);
    const nFld = fb.fieldByIndex(rowTbl, 1);
    if (pFld && nFld) {
      out.writeUInt32LE(reorderedUpdates[i].propId >>> 0, pFld.at);
      out.writeUInt32LE(reorderedUpdates[i].sdbNameId >>> 0, nFld.at);
    }
  }

  // Re-verify weapon_wheel integrity
  wheelTool.inspectWeaponWheel(out);
  return out;
}

/**
 * Appends a self-contained PropRow (with XYZ position, zero rotation, 1.0 scale)
 * to a PropsSet_*.jsfb file using jsfb-append-lib spliceAppendAt + verifyRefs.
 */
function appendRingsidePropRow(
  srcBuf: Buffer,
  spawn: RingsideSpawn,
  instanceSeed: number,
  fb: {
    readHeader: (b: Buffer, ident?: string) => { root: number };
    tableAt: (b: Buffer, off: number) => { fields: Array<{ field: number; at: number; size: number }> } | null;
    readVector: (b: Buffer, off: number) => { count: number; slotsOff: number; tables: number[] };
    collectRootSoff: (b: Buffer, root: number) => unknown[];
    collectSlots: (b: Buffer, vec: unknown) => unknown[];
    collectSoffs: (b: Buffer, tables: number[]) => unknown[];
    uoffsetRef: (b: Buffer, at: number) => unknown;
    spliceAppendAt: (
      b: Buffer,
      vec: unknown,
      chunkSize: number,
      refs: unknown[]
    ) => { buffer: Buffer; chunkPos: number; newSlotPos: number; insertAt: number; delta: number };
    verifyRefs: (before: Buffer, after: Buffer, refs: unknown[], insertAt: number, delta: number) => number;
  }
): Buffer {
  const hdr = fb.readHeader(srcBuf, 'Prop');
  const root = fb.tableAt(srcBuf, hdr.root);
  if (!root || !root.fields[0]) throw new Error('Invalid PropsSet root');
  const f0VecOff = root.fields[0].at + srcBuf.readUInt32LE(root.fields[0].at);
  const vec = fb.readVector(srcBuf, f0VecOff);

  const refs: unknown[] = [
    ...fb.collectRootSoff(srcBuf, hdr.root),
    fb.uoffsetRef(srcBuf, root.fields[0].at),
    ...fb.collectSlots(srcBuf, vec),
    ...fb.collectSoffs(srcBuf, vec.tables),
  ];

  // Collect nested soff & uoffset refs inside existing PropRows so verifyRefs checks the whole file
  for (const tOff of vec.tables) {
    const rt = fb.tableAt(srcBuf, tOff);
    if (!rt) continue;
    for (const fld of rt.fields) {
      if ((fld.field === 2 || fld.field === 3 || fld.field === 4 || fld.field === 6) && fld.size === 4) {
        const target = fld.at + srcBuf.readUInt32LE(fld.at);
        refs.push(fb.uoffsetRef(srcBuf, fld.at));
        refs.push(...fb.collectSoffs(srcBuf, [target]));
      }
    }
  }

  // Self-contained chunk layout (all 4-byte aligned):
  // [0..27]   PropRow (28B): soff(4), f0:propId(4), f1:crc(4), f2:posOff(4), f3:rotOff(4), f4:scaleOff(4), f5:u16(2)+pad(2)
  // [28..45]  PropRow vtable (18B + 2B pad = 20B): vsize=18, osize=28, fields 0..6
  // [48..63]  Vec3 Pos table (16B): soff(4), x(4), y(4), z(4)
  // [64..75]  Vec3 Pos vtable (10B + 2B pad = 12B): vsize=10, osize=16, f0=4, f1=8, f2=12
  // [76..79]  Empty table (4B) for f3 rot
  // [80..83]  Empty vtable (4B): vsize=4, osize=4
  // [84..99]  Vec3 Scale table (16B): soff(4), 1.0, 1.0, 1.0
  // [100..111] Vec3 Scale vtable (12B)
  const chunkSize = 112;
  const spliced = fb.spliceAppendAt(srcBuf, vec, chunkSize, refs);
  const out = spliced.buffer;
  const c = spliced.chunkPos;

  const rowAt = c;
  const rowVtAt = c + 28;
  const posAt = c + 48;
  const posVtAt = c + 64;
  const rotAt = c + 76;
  const rotVtAt = c + 80;
  const scaleAt = c + 84;
  const scaleVtAt = c + 100;

  // Link new vector slot -> rowAt
  out.writeUInt32LE(rowAt - spliced.newSlotPos, spliced.newSlotPos);

  // PropRow
  out.writeInt32LE(rowAt - rowVtAt, rowAt);
  out.writeUInt32LE(spawn.propId >>> 0, rowAt + 4);
  out.writeUInt32LE(instanceSeed >>> 0, rowAt + 8);
  out.writeUInt32LE(posAt - (rowAt + 12), rowAt + 12);
  out.writeUInt32LE(rotAt - (rowAt + 16), rowAt + 16);
  out.writeUInt32LE(scaleAt - (rowAt + 20), rowAt + 20);
  out.writeUInt16LE(15001, rowAt + 24);

  // PropRow vtable (vsize=18, osize=28; f0=4, f1=8, f2=12, f3=16, f4=20, f5=24, f6=0)
  out.writeUInt16LE(18, rowVtAt);
  out.writeUInt16LE(28, rowVtAt + 2);
  out.writeUInt16LE(4, rowVtAt + 4);
  out.writeUInt16LE(8, rowVtAt + 6);
  out.writeUInt16LE(12, rowVtAt + 8);
  out.writeUInt16LE(16, rowVtAt + 10);
  out.writeUInt16LE(20, rowVtAt + 12);
  out.writeUInt16LE(24, rowVtAt + 14);
  out.writeUInt16LE(0, rowVtAt + 16);

  // Vec3 Pos
  out.writeInt32LE(posAt - posVtAt, posAt);
  out.writeFloatLE(spawn.x, posAt + 4);
  out.writeFloatLE(spawn.y, posAt + 8);
  out.writeFloatLE(spawn.z, posAt + 12);
  out.writeUInt16LE(10, posVtAt);
  out.writeUInt16LE(16, posVtAt + 2);
  out.writeUInt16LE(4, posVtAt + 4);
  out.writeUInt16LE(8, posVtAt + 6);
  out.writeUInt16LE(12, posVtAt + 8);

  // Empty rot table
  out.writeInt32LE(rotAt - rotVtAt, rotAt);
  out.writeUInt16LE(4, rotVtAt);
  out.writeUInt16LE(4, rotVtAt + 2);

  // Vec3 Scale (1, 1, 1)
  out.writeInt32LE(scaleAt - scaleVtAt, scaleAt);
  out.writeFloatLE(1.0, scaleAt + 4);
  out.writeFloatLE(1.0, scaleAt + 8);
  out.writeFloatLE(1.0, scaleAt + 12);
  out.writeUInt16LE(10, scaleVtAt);
  out.writeUInt16LE(16, scaleVtAt + 2);
  out.writeUInt16LE(4, scaleVtAt + 4);
  out.writeUInt16LE(8, scaleVtAt + 6);
  out.writeUInt16LE(12, scaleVtAt + 8);

  fb.verifyRefs(srcBuf, out, refs, spliced.insertAt, spliced.delta);
  return out;
}

/**
 * Applies active Weapon Wheel and Ringside Carnage presets into a bake staging dir.
 */
export function applyActiveCarnagePresetsToDir(
  discovery: SteamDiscoveryResult,
  workDir: string,
  stateOverride?: CarnagePresetsState,
  manifestEntries?: Array<{ relativePath: string; fileHash: string; folderHash?: string }>
): {
  embeddedFiles: string[];
  manifestEntries?: Array<{ relativePath: string; fileHash: string; folderHash?: string }>;
} {
  const state = stateOverride || getCarnagePresetsState();
  const jsfbLibPath = resolveRefPath(path.join('animation', 'tools', 'jsfb-append-lib.js'));
  const wheelPath = resolveRefPath(path.join('animation', 'tools', 'aurora-formats', 'matchcreator-weapon-wheel.js'));
  if (!jsfbLibPath || !wheelPath) {
    return { embeddedFiles: [], manifestEntries };
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fb = require(jsfbLibPath);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const wheelTool = require(wheelPath);
  const embeddedFiles: string[] = [];
  let updatedManifest = manifestEntries;

  const isCustomWheel =
    state.weaponWheelPreset !== 'stock' ||
    state.weaponSlots.some((id, idx) => id !== WEAPON_WHEEL_PRESETS.stock[idx]);

  if (isCustomWheel) {
    const stockMc = extractStockEntryFromBakedCak(discovery, MATCH_CREATOR_TABLES_PATH);
    if (stockMc) {
      const patchedMc = patchMatchCreatorWeaponWheel(stockMc.buffer, state.weaponSlots, wheelTool);
      const dest = path.join(workDir, MATCH_CREATOR_TABLES_PATH);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, patchedMc);
      embeddedFiles.push(MATCH_CREATOR_TABLES_PATH);
    }
  } else {
    const dest = path.join(workDir, MATCH_CREATOR_TABLES_PATH);
    if (fs.existsSync(dest)) fs.rmSync(dest, { force: true });
    if (updatedManifest) {
      updatedManifest = updatedManifest.filter(
        (e) => e.relativePath.toLowerCase() !== MATCH_CREATOR_TABLES_PATH.toLowerCase()
      );
    }
  }

  if (state.ringsidePreset !== 'stock') {
    const spawns = RINGSIDE_SPAWNS[state.ringsidePreset];
    for (const rel of RINGSIDE_PROPSET_PATHS) {
      const stockPs = extractStockEntryFromBakedCak(discovery, rel);
      if (!stockPs) continue;
      let buf = stockPs.buffer;
      spawns.forEach((sp, idx) => {
        buf = appendRingsidePropRow(buf, sp, 0x70001000 + idx * 97 + sp.propId, fb);
      });
      const dest = path.join(workDir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf);
      embeddedFiles.push(rel);
    }
  } else {
    const psSet = new Set(RINGSIDE_PROPSET_PATHS.map((p) => p.toLowerCase()));
    for (const rel of RINGSIDE_PROPSET_PATHS) {
      const dest = path.join(workDir, rel);
      if (fs.existsSync(dest)) fs.rmSync(dest, { force: true });
    }
    if (updatedManifest) {
      updatedManifest = updatedManifest.filter((e) => !psSet.has(e.relativePath.toLowerCase()));
    }
  }

  return { embeddedFiles, manifestEntries: updatedManifest };
}

export function verifyCarnageInCak(
  discovery: SteamDiscoveryResult,
  overrideCakPath: string
): string[] {
  const cakReaderPath = resolveRefPath(path.join('cak-foundry', 'electron', 'cak-reader.js'));
  if (!cakReaderPath || !fs.existsSync(overrideCakPath)) return [];
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { openArchive, buildNativeDictionary } = require(cakReaderPath);
  const gameDir = discovery.gameInstallPath;
  const stockCaks =
    gameDir && fs.existsSync(gameDir)
      ? ['bakedfile01.cak', 'bakedfile02.cak']
          .map((n) => path.join(gameDir, n))
          .filter((p) => fs.existsSync(p))
      : [];
  const dict = buildNativeDictionary([...stockCaks, overrideCakPath]);
  const sess = openArchive(overrideCakPath, dict);
  const names = new Set(
    sess.files
      .filter((f: { extractable?: boolean; name?: string }) => f.extractable && f.name)
      .map((f: { name: string }) => String(f.name).replace(/\\/g, '/').toLowerCase())
  );

  const present: string[] = [];
  for (const rel of [MATCH_CREATOR_TABLES_PATH, ...RINGSIDE_PROPSET_PATHS]) {
    if (names.has(rel.toLowerCase())) present.push(rel);
  }
  return present;
}

export async function applyCarnagePresets(
  discovery: SteamDiscoveryResult,
  payload: {
    weaponWheelPreset: WeaponWheelPresetId;
    weaponSlots: [number, number, number, number, number, number];
    ringsidePreset: RingsideCarnagePresetId;
  }
): Promise<{ ok: boolean; message: string; state: CarnagePresetsState }> {
  return withCarnageCakLock(async () => {
    const nextState: CarnagePresetsState = {
      weaponWheelPreset: payload.weaponWheelPreset,
      weaponSlots: payload.weaponSlots,
      ringsidePreset: payload.ringsidePreset,
      updatedAt: new Date().toISOString(),
      embeddedFiles: [],
    };

    const gameDir = discovery.gameInstallPath;
    if (!gameDir || !fs.existsSync(gameDir)) {
      saveCarnagePresetsState(nextState);
      return {
        ok: false,
        message: 'WWE 2K26 game folder not found. Saved presets locally, but could not bake mods_override.cak.',
        state: nextState,
      };
    }

    const repackagerPath = resolveRefPath(path.join('cak-foundry', 'electron', 'archive-repackager.js'));
    if (!repackagerPath) {
      return { ok: false, message: 'Aurora Forge CAK repackager not found.', state: getCarnagePresetsState() };
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { buildCak } = require(repackagerPath);

    const outputDir = path.join(gameDir, 'mods');
    fs.mkdirSync(outputDir, { recursive: true });
    const overrideCakPath = path.join(outputDir, 'mods_override.cak');
    const workDir = path.join(discovery.stagingPath, '_carnage_bake_tmp');
    const oodleTmpDir = path.join(discovery.stagingPath, '_carnage_oodle_tmp');
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.mkdirSync(workDir, { recursive: true });
    fs.mkdirSync(oodleTmpDir, { recursive: true });

    try {
      let manifestEntries: Array<{ relativePath: string; fileHash: string; folderHash?: string }> = [];
      if (fs.existsSync(overrideCakPath)) {
        manifestEntries = unpackOverrideIntoDir(discovery, overrideCakPath, workDir, oodleTmpDir);
      }

      const applied = applyActiveCarnagePresetsToDir(discovery, workDir, nextState, manifestEntries);
      manifestEntries = applied.manifestEntries || manifestEntries;

      if (manifestEntries.length > 0) {
        fs.writeFileSync(
          path.join(workDir, '.aurora-cak-manifest.json'),
          JSON.stringify({ schema: 'aurora-forge-cak-extraction-manifest/v1', entries: manifestEntries }, null, 2),
          'utf-8'
        );
      }

      const templateArchivePath = path.join(gameDir, 'bakedfile02.cak');
      buildCak(workDir, overrideCakPath, {
        templateArchivePath: fs.existsSync(templateArchivePath) ? templateArchivePath : undefined,
      });

      if (!fs.existsSync(path.join(outputDir, 'manifest.json'))) {
        syncAuroraModManifest(outputDir, gameDir);
      }

      const verified = verifyCarnageInCak(discovery, overrideCakPath);
      nextState.embeddedFiles = verified;
      saveCarnagePresetsState(nextState);

      appendCarnageLog(
        `[CARNAGE_BUILDER_APPLIED] wheelPreset=${nextState.weaponWheelPreset} slots=[${nextState.weaponSlots.join(',')}] ringsidePreset=${nextState.ringsidePreset} embedded=[${verified.join(', ')}]`
      );

      return {
        ok: true,
        message: `Baked Weapons & Carnage (${verified.length} override .jsfb file(s) embedded in mods_override.cak).`,
        state: nextState,
      };
    } catch (err) {
      appendCarnageLog(`[CARNAGE_BUILDER_ERROR] err="${(err as Error).message}"`);
      return {
        ok: false,
        message: `Carnage bake failed: ${(err as Error).message}`,
        state: getCarnagePresetsState(),
      };
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
      fs.rmSync(oodleTmpDir, { recursive: true, force: true });
    }
  });
}
