import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import {
  PermanentUnlockResult,
  SteamDiscoveryResult,
  UnlockerConfig,
} from '../types';
import { createSaveBackup } from './saveGuard';
import { appendModTrafficLog, listMods, normalizeModVfsRelPath } from './modManager';
import {
  loadSignatures,
  syncNativeUnlockerDeployment,
  isAuroraForgeActiveInGameDir,
  isCakeHookActiveInGameDir,
} from './unlockerService';
import {
  recoverAndDecompressPayload,
  resolveOodleDllPath,
  resolveOodleHelperExe,
} from './oodleHelper';

// Exact WWE 2K26 JSFB table paths for Roster unlocks (CharProfileTable.jsfb) and
// Hide/Lock entitlement gates (HideCtrlData.hidelink.jsfb).
// Never blindly mutate unrelated MyCAREER, Orion, Entrance, or Arena JSFB tables.
const TARGET_JSFB_PATHS = [
  'roster/charprofiletable.jsfb',
  'hide/hidectrldata.hidelink.jsfb',
  'cas/licenseditemtable.jsfb',
  'orion/caspartsregistry/purchasableorioncaspartsregistry.jsfb',
  'orion/caspartsregistry/rewardsorioncaspartsregistry.jsfb',
  'orion/caspartsregistry/dlcorioncaspartsregistry.jsfb',
  'orion/rewards/orionlockercoderewards.jsfb',
  'orion/shop/shopitems.jsfb',
];

const CAS_GATE_CLEAR_PATHS = new Set([
  'cas/licenseditemtable.jsfb',
  'orion/caspartsregistry/purchasableorioncaspartsregistry.jsfb',
  'orion/caspartsregistry/rewardsorioncaspartsregistry.jsfb',
  'orion/caspartsregistry/dlcorioncaspartsregistry.jsfb',
  'orion/rewards/orionlockercoderewards.jsfb',
]);

function isTargetUnlockJsfb(lowerRel: string): boolean {
  if (TARGET_JSFB_PATHS.includes(lowerRel)) return true;
  if (lowerRel.startsWith('cas/jtables/') && lowerRel.endsWith('.jsfb')) return true;
  return false;
}

const HIDELINK_KEY = Buffer.from('G7MGM-k_BB-iw4Y%ftP%2Rg2;-Rrp[RK', 'ascii');
const HIDELINK_SIGMA = Buffer.from('a_42W0*X{W1+@N%x', 'ascii');
const HIDELINK_NONCE = Buffer.concat([Buffer.alloc(4), Buffer.from('hrA*WPe$', 'ascii')]);

function rol32(v: number, n: number): number {
  return ((v << n) | (v >>> (32 - n))) >>> 0;
}

/**
 * Symmetric ChaCha20 stream cipher used by WWE 2K26 Hide/HideCtrlData.hidelink.jsfb
 * (verified against WWE2K26_x64.exe @ 0x3cf76b0 and cak-v99-key.js).
 */
export function chacha20HideCtrl(buf: Buffer): Buffer {
  const out = Buffer.from(buf);
  const st = new Uint32Array(16);
  for (let i = 0; i < 4; i++) st[i] = HIDELINK_SIGMA.readUInt32LE(i * 4);
  for (let i = 0; i < 8; i++) st[4 + i] = HIDELINK_KEY.readUInt32LE(i * 4);
  for (let i = 0; i < 3; i++) st[13 + i] = HIDELINK_NONCE.readUInt32LE(i * 4);

  const block = Buffer.allocUnsafe(64);
  const w = new Uint32Array(16);
  const q = (a: number, b: number, c: number, d: number) => {
    w[a] = (w[a] + w[b]) | 0;
    w[d] = rol32(w[d] ^ w[a], 16);
    w[c] = (w[c] + w[d]) | 0;
    w[b] = rol32(w[b] ^ w[c], 12);
    w[a] = (w[a] + w[b]) | 0;
    w[d] = rol32(w[d] ^ w[a], 8);
    w[c] = (w[c] + w[d]) | 0;
    w[b] = rol32(w[b] ^ w[c], 7);
  };

  for (let off = 0; off < out.length; off += 64) {
    st[12] = (off / 64) >>> 0;
    w.set(st);
    for (let r = 0; r < 10; r++) {
      q(0, 4, 8, 12);
      q(1, 5, 9, 13);
      q(2, 6, 10, 14);
      q(3, 7, 11, 15);
      q(0, 5, 10, 15);
      q(1, 6, 11, 12);
      q(2, 7, 8, 13);
      q(3, 4, 9, 14);
    }
    for (let i = 0; i < 16; i++) {
      block.writeUInt32LE((w[i] + st[i]) >>> 0, i * 4);
    }
    const end = Math.min(64, out.length - off);
    for (let i = 0; i < end; i++) {
      out[off + i] ^= block[i];
    }
  }
  return out;
}

/**
 * Decrypts Hide/HideCtrlData.hidelink.jsfb (0x11 = recoverPayload + ChaCha20),
 * verifies its `Data` FlatBuffer header, clears all hash-keyed hide/lock/blur
 * vectors (f0..f33 where entry0.field0 is an 8-byte or 12-byte hidelink key,
 * preserving non-hash config sections f26, f27, f29), and returns the plain `Data`
 * FlatBuffer so buildCak() packs it with TOC flags [0, 1, 0, 4] (0x01 only).
 */
export function unlockHideCtrlData(
  stored: Buffer,
  fileMeta: { storedSize: number; offset: number | bigint; flags?: number[] },
  archiveKey: number,
  derivePayloadKey: (key: number, storedSize: number, offset: number | bigint) => number,
  recoverPayload: (buf: Buffer, payloadKey: number) => Buffer,
  jsfbLib: JsfbLib
): { plainBuffer: Buffer; entriesCleared: number; sectionsCleared: number } {
  const unscrambled = recoverPayload(
    stored,
    derivePayloadKey(archiveKey, fileMeta.storedSize, fileMeta.offset)
  );
  const plain = chacha20HideCtrl(unscrambled);

  const header = jsfbLib.readHeader(plain, 'Data');
  const root = jsfbLib.tableAt(plain, header.root);
  if (!root) {
    throw new Error('HideCtrlData.hidelink.jsfb root table is invalid after decryption.');
  }

  let entriesCleared = 0;
  let sectionsCleared = 0;

  for (const rf of root.fields) {
    if (rf.size < 4) continue;
    const childRel = plain.readUInt32LE(rf.at);
    if (!childRel || rf.at + childRel >= plain.length) continue;
    const child = jsfbLib.tableAt(plain, rf.at + childRel);
    if (!child) continue;

    for (const cf of child.fields) {
      if (cf.size < 4) continue;
      const vecRel = plain.readUInt32LE(cf.at);
      const vecOff = cf.at + vecRel;
      if (!vecRel || vecOff + 4 > plain.length) continue;
      const count = plain.readUInt32LE(vecOff);
      if (count === 0 || count > 500000 || vecOff + 4 + count * 4 > plain.length) continue;

      const r0 = plain.readUInt32LE(vecOff + 4);
      const e0 = jsfbLib.tableAt(plain, vecOff + 4 + r0);
      if (!e0) continue;

      // Only clear hash-keyed hide/lock/blur sections (entry0.field0 is an 8-byte or 12-byte hidelink key)
      const kf = jsfbLib.fieldByIndex(e0, 0);
      if (!kf || (kf.size !== 8 && kf.size !== 12)) continue;

      plain.writeUInt32LE(0, vecOff);
      entriesCleared += count;
      sectionsCleared++;
    }
  }

  return {
    plainBuffer: plain,
    entriesCleared,
    sectionsCleared,
  };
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

function walkFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Local save container check: Universe Save Guard creates a full .zip backup,
 * and we intentionally do NOT blindly overwrite bytes inside userdata\...\remote\
 * without a verified save checksum routine so Universe Mode saves are never corrupted.
 */
function patchLocalSaveContainer(userdataSavePath: string | null): {
  scanned: number;
  patched: number;
} {
  if (!userdataSavePath || !fs.existsSync(userdataSavePath)) {
    return { scanned: 0, patched: 0 };
  }
  const remoteDir = path.join(userdataSavePath, 'remote');
  const searchDir = fs.existsSync(remoteDir) ? remoteDir : userdataSavePath;
  const files = walkFiles(searchDir).filter(
    (f) => !f.toLowerCase().endsWith('.zip') && !f.toLowerCase().endsWith('.json')
  );
  return { scanned: files.length, patched: 0 };
}

/**
 * Schema-aware FlatBuffer (.jsfb) unlocker using the exact WWE 2K26 JSFB schemas
 * from /reference-schemas (Char, Aren, Cost, Titl, Unlk, Prop).
 * Never touches pointer offsets, uint16/uint32 IDs, attribute vectors (field 32),
 * HP tables (field 33), or personality traits (field 35).
 */
type JsfbRef = { pos: number; target: number; kind: string };

type JsfbLib = {
  locateJsfb: (b: Buffer) => { buffer: Buffer; offset: number; wrapper: string } | null;
  readHeader: (b: Buffer, expectedIdent?: string) => { root: number; ident: string };
  followChain: (b: Buffer, root: number, chain: number[]) => number;
  readVector: (b: Buffer, vecOff: number) => { count: number; slotsOff: number; tables: number[] };
  fieldByIndex: (
    table: { table: number; vtable: number; vsize: number; osize: number; fields: Array<{ field: number; rel: number; at: number; size: number }> },
    index: number
  ) => { field: number; rel: number; at: number; size: number } | null;
  tableAt: (b: Buffer, table: number) => {
    table: number;
    vtable: number;
    vsize: number;
    osize: number;
    fields: Array<{ field: number; rel: number; at: number; size: number }>;
  } | null;
  collectSlots: (b: Buffer, vecInfo: { count: number; slotsOff: number; tables: number[] }) => JsfbRef[];
  collectRootSoff: (b: Buffer, root: number) => JsfbRef[];
  collectSoffs: (b: Buffer, tables: number[]) => JsfbRef[];
  applyShiftRepair: (b: Buffer, refs: JsfbRef[], insertAt: number, delta: number) => void;
  verifyRefs: (before: Buffer, after: Buffer, refs: JsfbRef[], insertAt: number, delta: number) => number;
};

// Verified CharProfileTable.jsfb child uoffset pointer fields and nested sub-table fields
const CHAR_CHILD_UOFFSET_FIELDS = new Set([
  4, 5, 21, 22, 23, 24, 25, 26, 27, 28, 29, 31, 32, 33, 34, 35, 45, 47, 48,
]);
const CHAR_CHILD_SUBTABLE_FIELDS = [22, 23, 24, 25, 32, 33, 35, 48];

/**
 * Strict FlatBuffer pointer bounds validator for Roster/CharProfileTable.jsfb.
 * Verifies root offset, vector bounds, every outer table/vtable, every child table/vtable,
 * every forward pointer field, and every nested sub-table before packing into mods_override.cak.
 */
export function validateCharProfileJsfb(buf: Buffer, jsfbLib: JsfbLib): {
  valid: boolean;
  totalRows: number;
  hasField13: number;
  subTablesChecked: number;
  error?: string;
} {
  try {
    const h = jsfbLib.readHeader(buf, 'Char');
    const vecOff = jsfbLib.followChain(buf, h.root, [0]);
    const vec = jsfbLib.readVector(buf, vecOff);
    let hasField13 = 0;
    let subTablesChecked = 0;

    for (let i = 0; i < vec.tables.length; i++) {
      const t = vec.tables[i];
      if (t === null || t < 4 || t + 4 > buf.length) {
        return { valid: false, totalRows: vec.count, hasField13, subTablesChecked, error: `Row ${i} outer offset out of bounds` };
      }
      const outer = jsfbLib.tableAt(buf, t);
      if (!outer) {
        return { valid: false, totalRows: vec.count, hasField13, subTablesChecked, error: `Row ${i} invalid outer table at ${t}` };
      }
      const cf = jsfbLib.fieldByIndex(outer, 1);
      if (!cf || cf.size < 4) {
        return { valid: false, totalRows: vec.count, hasField13, subTablesChecked, error: `Row ${i} missing outer.field1` };
      }
      const childRel = buf.readUInt32LE(cf.at);
      const childAt = cf.at + childRel;
      if (childRel === 0 || childAt >= buf.length) {
        return { valid: false, totalRows: vec.count, hasField13, subTablesChecked, error: `Row ${i} child pointer out of bounds` };
      }
      const child = jsfbLib.tableAt(buf, childAt);
      if (!child) {
        return { valid: false, totalRows: vec.count, hasField13, subTablesChecked, error: `Row ${i} invalid child table at ${childAt}` };
      }
      const f13 = jsfbLib.fieldByIndex(child, 13);
      if (f13 && buf[f13.at] >= 1) hasField13++;

      for (const fld of child.fields) {
        if (fld.size === 4 && CHAR_CHILD_UOFFSET_FIELDS.has(fld.field)) {
          const rel = buf.readUInt32LE(fld.at);
          if (rel === 0 || fld.at + rel >= buf.length) {
            return { valid: false, totalRows: vec.count, hasField13, subTablesChecked, error: `Row ${i} child field ${fld.field} pointer out of bounds` };
          }
          if (CHAR_CHILD_SUBTABLE_FIELDS.includes(fld.field)) {
            const sub = jsfbLib.tableAt(buf, fld.at + rel);
            if (!sub) {
              return { valid: false, totalRows: vec.count, hasField13, subTablesChecked, error: `Row ${i} invalid subtable for field ${fld.field}` };
            }
            subTablesChecked++;
          }
        }
      }
    }

    return { valid: true, totalRows: vec.count, hasField13, subTablesChecked };
  } catch (err) {
    return {
      valid: false,
      totalRows: 0,
      hasField13: 0,
      subTablesChecked: 0,
      error: (err as Error).message,
    };
  }
}

/**
 * Rebuilds Roster/CharProfileTable.jsfb using jsfb-append-lib's single-point vector-end
 * insertion + applyShiftRepair + verifyRefs (same pattern as append-2k25-charprofiletable-entry.js).
 * Zero middle-of-buffer byte splicing: every existing child target stays strictly forward.
 */
function rebuildCharProfileSafe(
  src: Buffer,
  jsfbLib: JsfbLib
): { buffer: Buffer; entriesUnlocked: number } {
  const h = jsfbLib.readHeader(src, 'Char');
  const vecOff = jsfbLib.followChain(src, h.root, [0]);
  const vecInfo = jsfbLib.readVector(src, vecOff);
  const insertAt = vecInfo.slotsOff + vecInfo.count * 4;

  // Verify single-point insertion invariant: root < insertAt and all tables/vtables >= insertAt
  if (h.root >= insertAt) {
    throw new Error('CharProfileTable.jsfb root is not before vector end.');
  }

  const refs: JsfbRef[] = [
    ...jsfbLib.collectSlots(src, vecInfo),
    ...jsfbLib.collectRootSoff(src, h.root),
    ...jsfbLib.collectSoffs(src, vecInfo.tables),
  ];

  interface PendingRow {
    slotIndex: number;
    outer: NonNullable<ReturnType<JsfbLib['tableAt']>>;
    child: NonNullable<ReturnType<JsfbLib['tableAt']>>;
    vtKey: string;
    ptrTargets: Array<{ rel: number; target: number }>;
  }

  const pendingRows: PendingRow[] = [];
  const vtablesToBuild = new Map<string, { buf: Buffer; offsetInBlock: number }>();

  for (let i = 0; i < vecInfo.tables.length; i++) {
    const t = vecInfo.tables[i];
    if (t === null) continue;
    const outer = jsfbLib.tableAt(src, t);
    if (!outer) continue;
    const cf = jsfbLib.fieldByIndex(outer, 1);
    if (!cf || cf.size < 4) continue;
    const childOff = cf.at + src.readUInt32LE(cf.at);
    const child = jsfbLib.tableAt(src, childOff);
    if (!child) continue;

    if (outer.table < insertAt || outer.vtable < insertAt || child.table < insertAt || child.vtable < insertAt) {
      throw new Error(`CharProfileTable.jsfb row ${i} precedes vector end (${insertAt}).`);
    }

    const f13 = jsfbLib.fieldByIndex(child, 13);
    if (f13) continue;

    // Skip DUMMY_REAL_NAME_ERA_0000 (SDB 3571365560) and engine placeholder slots (id >= 60000 or missing name SDB ID)
    const outerIdFld = jsfbLib.fieldByIndex(outer, 0);
    const wrestlerId = outerIdFld && outerIdFld.size >= 2 ? src.readUInt16LE(outerIdFld.at) : 0;
    const f7 = jsfbLib.fieldByIndex(child, 7);
    const sdbId = f7 && f7.size === 4 ? src.readUInt32LE(f7.at) : null;
    if (wrestlerId >= 60000 || sdbId === null || sdbId === 3571365560) {
      continue;
    }

    const ptrTargets: Array<{ rel: number; target: number }> = [];
    for (const fld of child.fields) {
      if (fld.size === 4 && CHAR_CHILD_UOFFSET_FIELDS.has(fld.field)) {
        const rel = src.readUInt32LE(fld.at);
        if (rel) {
          const target = fld.at + rel;
          if (target < insertAt) {
            throw new Error(`CharProfileTable.jsfb row ${i} field ${fld.field} target precedes vector end.`);
          }
          ptrTargets.push({ rel: fld.rel, target });
        }
      }
    }

    const vtKey = `${child.vtable}:${child.osize}`;
    if (!vtablesToBuild.has(vtKey)) {
      const newVsize = Math.max(child.vsize, 32);
      const paddedLen = Math.ceil(newVsize / 4) * 4;
      const vt = Buffer.alloc(paddedLen, 0);
      src.copy(vt, 0, child.vtable, child.vtable + child.vsize);
      vt.writeUInt16LE(newVsize, 0);
      vt.writeUInt16LE(child.osize + 4, 2);
      vt.writeUInt16LE(child.osize, 4 + 13 * 2);
      vtablesToBuild.set(vtKey, { buf: vt, offsetInBlock: 0 });
    }

    pendingRows.push({ slotIndex: i, outer, child, vtKey, ptrTargets });
  }

  let blockCursor = 0;
  for (const row of pendingRows) {
    blockCursor += row.outer.osize + row.child.osize + 4;
  }
  for (const vtEntry of vtablesToBuild.values()) {
    vtEntry.offsetInBlock = blockCursor;
    blockCursor += vtEntry.buf.length;
  }
  const delta = Math.ceil(blockCursor / 4) * 4;

  const out = Buffer.alloc(src.length + delta);
  src.copy(out, 0, 0, insertAt);
  src.copy(out, insertAt + delta, insertAt, src.length);

  jsfbLib.applyShiftRepair(out, refs, insertAt, delta);
  jsfbLib.verifyRefs(src, out, refs, insertAt, delta);

  const shift = (p: number): number => p + (p >= insertAt ? delta : 0);

  // Write deduplicated new vtables at end of inserted block
  for (const vtEntry of vtablesToBuild.values()) {
    vtEntry.buf.copy(out, insertAt + vtEntry.offsetInBlock);
  }

  // Write cloned outer + child records inside [insertAt .. insertAt + delta)
  let writeCursor = insertAt;
  for (const row of pendingRows) {
    const newOuterPos = writeCursor;
    const newChildPos = newOuterPos + row.outer.osize;
    const newChildOsize = row.child.osize + 4;

    src.copy(out, newOuterPos, row.outer.table, row.outer.table + row.outer.osize);
    out.writeInt32LE(newOuterPos - shift(row.outer.vtable), newOuterPos);
    const outerF1 = jsfbLib.fieldByIndex(row.outer, 1)!;
    out.writeUInt32LE(newChildPos - (newOuterPos + outerF1.rel), newOuterPos + outerF1.rel);

    src.copy(out, newChildPos, row.child.table, row.child.table + row.child.osize);
    const newVtPos = insertAt + vtablesToBuild.get(row.vtKey)!.offsetInBlock;
    out.writeInt32LE(newChildPos - newVtPos, newChildPos);
    out[newChildPos + row.child.osize] = 1; // field 13 = 1 (unlocked/playable)
    out[newChildPos + row.child.osize + 1] = 0;
    out[newChildPos + row.child.osize + 2] = 0;
    out[newChildPos + row.child.osize + 3] = 0;

    for (const pt of row.ptrTargets) {
      const fieldPos = newChildPos + pt.rel;
      const newTarget = shift(pt.target);
      if (newTarget <= fieldPos) {
        throw new Error(`Backward pointer in rebuilt CharProfileTable row ${row.slotIndex}`);
      }
      out.writeUInt32LE(newTarget - fieldPos, fieldPos);
    }

    const slotPos = vecInfo.slotsOff + row.slotIndex * 4;
    out.writeUInt32LE(newOuterPos - slotPos, slotPos);
    writeCursor = newChildPos + newChildOsize;
  }

  // Normalize all rows to base-unlocked state:
  // - f13 = 1 (base unlocked/playable; clears DLC/MyRISE/Showcase gate types 2..5)
  // - f43 = 1 (playable/visible flag when present)
  // - f52 = 0 (lock/hide flag present on 342 locked/DLC rows, never set on unlocked base rows)
  let entriesUnlocked = pendingRows.length;
  let totalUnlockedRows = 0;
  const h2 = jsfbLib.readHeader(out, 'Char');
  const vec2 = jsfbLib.readVector(out, jsfbLib.followChain(out, h2.root, [0]));
  for (const t of vec2.tables) {
    const outer = jsfbLib.tableAt(out, t);
    if (!outer) continue;
    const cf = jsfbLib.fieldByIndex(outer, 1);
    if (!cf || cf.size < 4) continue;
    const child = jsfbLib.tableAt(out, cf.at + out.readUInt32LE(cf.at));
    if (!child) continue;
    let touched = false;
    const f13 = jsfbLib.fieldByIndex(child, 13);
    if (f13 && f13.size === 1) {
      if (out[f13.at] !== 1) {
        out[f13.at] = 1;
        touched = true;
      }
      totalUnlockedRows++;
    }
    const f43 = jsfbLib.fieldByIndex(child, 43);
    if (f43 && f43.size === 1 && out[f43.at] === 0) {
      out[f43.at] = 1;
      touched = true;
    }
    const f52 = jsfbLib.fieldByIndex(child, 52);
    if (f52 && f52.size === 1 && out[f52.at] !== 0) {
      out[f52.at] = 0;
      touched = true;
    }
    if (touched && pendingRows.length === 0) entriesUnlocked++;
  }

  const validation = validateCharProfileJsfb(out, jsfbLib);
  if (!validation.valid) {
    throw new Error(`CharProfileTable.jsfb validation failed: ${validation.error}`);
  }

  appendModTrafficLog(
    `[UNLOCKER_RESTORED] totalUnlockedRows=${totalUnlockedRows} newlyAppended=${pendingRows.length} totalRows=${vec2.count}`
  );

  return { buffer: out, entriesUnlocked };
}

/**
 * Clears entitlement/unlock gate fields (f1, f2, f3) in CAS/jtables/*.jsfb (ident=CASP)
 * row vtables when f4 is absent, unlocking all Island, Locker Code, VC, and hidden CAS parts.
 */
function unlockCasPartTable(
  src: Buffer,
  jsfbLib: JsfbLib
): { buffer: Buffer; entriesUnlocked: number } {
  const header = jsfbLib.readHeader(src);
  if (header.ident !== 'CASP') {
    return { buffer: src, entriesUnlocked: 0 };
  }
  const root = jsfbLib.tableAt(src, header.root);
  if (!root) return { buffer: src, entriesUnlocked: 0 };

  const out = Buffer.from(src);
  const forbiddenVtables = new Set<number>([root.vtable]);
  let primaryVecInfo: ReturnType<JsfbLib['readVector']> | null = null;

  for (const rf of root.fields) {
    if (rf.size !== 4) continue;
    const rel = out.readUInt32LE(rf.at);
    if (!rel || rf.at + rel + 4 > out.length) continue;
    const vecOff = rf.at + rel;
    const cnt = out.readUInt32LE(vecOff);
    if (cnt === 0 || cnt > 50000 || vecOff + 4 + cnt * 4 > out.length) continue;
    const vecInfo = jsfbLib.readVector(out, vecOff);
    if (!primaryVecInfo) {
      // Check if first non-null element has multiple CASP fields
      const t0Off = vecInfo.tables.find((t) => t !== null);
      const t0 = t0Off !== undefined && t0Off !== null ? jsfbLib.tableAt(out, t0Off) : null;
      if (t0 && t0.fields.length >= 6) {
        primaryVecInfo = vecInfo;
        continue;
      }
    }
    for (const tOff of vecInfo.tables) {
      if (tOff === null) continue;
      const t = jsfbLib.tableAt(out, tOff);
      if (t) forbiddenVtables.add(t.vtable);
    }
  }

  if (!primaryVecInfo) return { buffer: src, entriesUnlocked: 0 };

  const vtablesToClear = new Set<number>();
  let entriesUnlocked = 0;
  for (const tOff of primaryVecInfo.tables) {
    if (tOff === null) continue;
    const t = jsfbLib.tableAt(out, tOff);
    if (!t) continue;
    const f1 = jsfbLib.fieldByIndex(t, 1);
    const f4 = jsfbLib.fieldByIndex(t, 4);
    if (f1 && !f4) {
      entriesUnlocked++;
      if (!forbiddenVtables.has(t.vtable)) {
        vtablesToClear.add(t.vtable);
      }
    }
  }

  if (vtablesToClear.size === 0) {
    return { buffer: src, entriesUnlocked: 0 };
  }

  for (const vt of vtablesToClear) {
    const vsize = out.readUInt16LE(vt);
    const slots = (vsize - 4) / 2;
    for (const slot of [1, 2, 3]) {
      if (slot < slots) {
        out.writeUInt16LE(0, vt + 4 + slot * 2);
      }
    }
  }

  const refs: JsfbRef[] = [
    ...jsfbLib.collectSlots(src, primaryVecInfo),
    ...jsfbLib.collectRootSoff(src, header.root),
    ...jsfbLib.collectSoffs(src, primaryVecInfo.tables),
  ];
  jsfbLib.verifyRefs(src, out, refs, out.length, 0);
  return { buffer: out, entriesUnlocked };
}

function clearRootVectorGate(
  src: Buffer,
  jsfbLib: JsfbLib
): { buffer: Buffer; entriesUnlocked: number } {
  const header = jsfbLib.readHeader(src);
  const root = jsfbLib.tableAt(src, header.root);
  if (!root || root.fields.length === 0) return { buffer: src, entriesUnlocked: 0 };
  const rf = root.fields[0];
  if (!rf || rf.size < 4) return { buffer: src, entriesUnlocked: 0 };
  const rel = src.readUInt32LE(rf.at);
  const vecOff = rf.at + rel;
  if (!rel || vecOff + 4 > src.length) return { buffer: src, entriesUnlocked: 0 };
  const count = src.readUInt32LE(vecOff);
  if (count === 0 || count > 100000) return { buffer: src, entriesUnlocked: 0 };

  const out = Buffer.from(src);
  out.writeUInt32LE(0, vecOff);
  const refs = jsfbLib.collectRootSoff(src, header.root);
  jsfbLib.verifyRefs(src, out, refs, out.length, 0);
  return { buffer: out, entriesUnlocked: count };
}

function zeroShopItemPrices(
  src: Buffer,
  jsfbLib: JsfbLib
): { buffer: Buffer; entriesUnlocked: number } {
  const header = jsfbLib.readHeader(src);
  if (header.ident !== 'Item') return { buffer: src, entriesUnlocked: 0 };
  const vecOff = jsfbLib.followChain(src, header.root, [0]);
  const vecInfo = jsfbLib.readVector(src, vecOff);
  const out = Buffer.from(src);
  let entriesUnlocked = 0;
  for (const tOff of vecInfo.tables) {
    if (tOff === null) continue;
    const t = jsfbLib.tableAt(out, tOff);
    if (!t) continue;
    const f6 = jsfbLib.fieldByIndex(t, 6);
    if (f6 && f6.size === 4 && out.readUInt32LE(f6.at) > 0) {
      out.writeUInt32LE(0, f6.at);
      entriesUnlocked++;
    }
  }
  if (entriesUnlocked === 0) return { buffer: src, entriesUnlocked: 0 };
  const refs: JsfbRef[] = [
    ...jsfbLib.collectSlots(src, vecInfo),
    ...jsfbLib.collectRootSoff(src, header.root),
    ...jsfbLib.collectSoffs(src, vecInfo.tables),
  ];
  jsfbLib.verifyRefs(src, out, refs, out.length, 0);
  return { buffer: out, entriesUnlocked };
}

/**
 * Schema-aware FlatBuffer (.jsfb) unlocker for Roster/CharProfileTable.jsfb
 * and Create-A-Superstar / Orion / Locker Code apparel tables.
 */
function patchJsfbUnlockFlags(
  rawBuffer: Buffer,
  jsfbLib: JsfbLib,
  lowerRel = ''
): { buffer: Buffer; entriesUnlocked: number } {
  const located = jsfbLib.locateJsfb(rawBuffer);
  if (!located || located.wrapper !== 'none') {
    return { buffer: rawBuffer, entriesUnlocked: 0 };
  }

  const header = jsfbLib.readHeader(located.buffer);
  if (header.ident === 'Char') {
    return rebuildCharProfileSafe(Buffer.from(located.buffer), jsfbLib);
  }
  if (lowerRel.startsWith('cas/jtables/') && header.ident === 'CASP') {
    return unlockCasPartTable(located.buffer, jsfbLib);
  }
  if (CAS_GATE_CLEAR_PATHS.has(lowerRel)) {
    return clearRootVectorGate(located.buffer, jsfbLib);
  }
  if (lowerRel === 'orion/shop/shopitems.jsfb' && header.ident === 'Item') {
    return zeroShopItemPrices(located.buffer, jsfbLib);
  }

  return { buffer: located.buffer, entriesUnlocked: 0 };
}

/**
 * Extracts real JSFB character, attire, unlock, Persona, Island, Showcase & arena tables
 * from stock bakedfile*.cak archives, patches unlock flags, merges active mods, and bakes
 * everything into mods_override.cak inside the WWE 2K26 game directory.
 */
function bakePermanentRosterUnlocks(
  discovery: SteamDiscoveryResult,
  unlockerConfig: UnlockerConfig
): {
  jsfbFilesFound: number;
  jsfbTablesProcessed: number;
  jsfbEntriesUnlocked: number;
  overrideCakPath: string | null;
  overrideCakBytes: number;
  verified: boolean;
  extractionErrors: string[];
  warnings: string[];
} {
  const cakReaderPath = resolveRefPath(path.join('cak-foundry', 'electron', 'cak-reader.js'));
  const repackagerPath = resolveRefPath(path.join('cak-foundry', 'electron', 'archive-repackager.js'));
  const jsfbLibPath = resolveRefPath(path.join('animation', 'tools', 'jsfb-append-lib.js'));

  if (!cakReaderPath || !repackagerPath || !jsfbLibPath) {
    throw new Error('Aurora Forge reference-schemas modules were not found.');
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { openArchive, buildNativeDictionary } = require(cakReaderPath);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { buildCak, derivePayloadKey, recoverPayload } = require(repackagerPath);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const jsfbLib = require(jsfbLibPath);

  const oodleDllPath = resolveOodleDllPath(discovery.gameInstallPath);
  const oodleHelperExe = resolveOodleHelperExe();
  const oodleTmpDir = path.join(discovery.stagingPath, '_oodle_tmp');

  const bakeTmpDir = path.join(discovery.stagingPath, '_perm_bake_tmp');
  const gameDir =
    discovery.gameInstallPath && fs.existsSync(discovery.gameInstallPath)
      ? discovery.gameInstallPath
      : null;
  const outputDir = gameDir ? path.join(gameDir, 'mods') : discovery.stagingPath;

  type MtlsDomain = 'arena' | 'characters' | 'belts';
  let cachedMtlsWhitelist: Record<MtlsDomain, Set<string>> | null = null;
  const getMtlsDomainWhitelist = (mtlsTool: {
    inspect: (buf: Buffer) => {
      version?: number;
      blockMagicValid?: boolean;
      status?: string;
      materials?: Array<{ blockVersion?: number }>;
    };
  } | null): Record<MtlsDomain, Set<string>> => {
    if (cachedMtlsWhitelist) return cachedMtlsWhitelist;
    const wl: Record<MtlsDomain, Set<string>> = {
      arena: new Set<string>(['6:3', '6:4']),
      characters: new Set<string>(['6:4']),
      belts: new Set<string>(['6:4']),
    };
    if (mtlsTool && gameDir) {
      const scanCaks = ['bakedfile01.cak', 'bakedfile60.cak']
        .map((n) => path.join(gameDir, n))
        .filter((p) => fs.existsSync(p));
      if (scanCaks.length > 0) {
        try {
          const dict = buildNativeDictionary(scanCaks);
          const discovered: Record<MtlsDomain, Set<string>> = {
            arena: new Set<string>(),
            characters: new Set<string>(),
            belts: new Set<string>(),
          };
          for (const arcPath of scanCaks) {
            try {
              const sess = openArchive(arcPath, dict);
              const fd = fs.openSync(arcPath, 'r');
              try {
                const sampleBuckets: Array<{ domain: MtlsDomain; prefix: string; limit: number }> = [
                  { domain: 'arena', prefix: 'arena/commonness/', limit: 6 },
                  { domain: 'arena', prefix: 'arena/stadium/', limit: 6 },
                  { domain: 'arena', prefix: 'arena/', limit: 6 },
                  { domain: 'characters', prefix: 'characters/', limit: 8 },
                  { domain: 'belts', prefix: 'belts/', limit: 8 },
                ];
                for (const bucket of sampleBuckets) {
                  let taken = 0;
                  for (const f of sess.files) {
                    if (taken >= bucket.limit) break;
                    if (!f.extractable || !f.name) continue;
                    const lp = String(f.name).replace(/\\/g, '/').toLowerCase();
                    if (!lp.endsWith('.mtls') || !lp.startsWith(bucket.prefix)) continue;
                    try {
                      const stored = Buffer.alloc(f.storedSize);
                      fs.readSync(fd, stored, 0, stored.length, Number(f.offset));
                      const buf = recoverAndDecompressPayload(
                        stored,
                        f,
                        sess.key,
                        oodleDllPath,
                        oodleHelperExe,
                        oodleTmpDir,
                        derivePayloadKey,
                        recoverPayload
                      );
                      const info = mtlsTool.inspect(buf);
                      const bVer = info.materials?.[0]?.blockVersion;
                      if (info.version !== undefined && bVer !== undefined && info.blockMagicValid === true && info.status === 'parsed') {
                        discovered[bucket.domain].add(`${info.version}:${bVer}`);
                      }
                      taken++;
                    } catch {
                      // Skip unreadable stock sample
                    }
                  }
                }
              } finally {
                fs.closeSync(fd);
              }
            } catch {
              // Skip unreadable archive
            }
          }
          for (const dom of ['arena', 'characters', 'belts'] as MtlsDomain[]) {
            for (const pair of discovered[dom]) wl[dom].add(pair);
          }
        } catch {
          // Keep default domain whitelist if stock CAK scan fails
        }
      }
    }
    cachedMtlsWhitelist = wl;
    return wl;
  };
  fs.mkdirSync(outputDir, { recursive: true });
  const outputCakPath = path.join(outputDir, 'mods_override.cak');

  // Remove any stale root mods_override.cak or DataCtrlLink.ini from older Gorilla versions
  if (gameDir) {
    for (const stale of ['mods_override.cak', 'DataCtrlLink.ini']) {
      const p = path.join(gameDir, stale);
      if (fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch {
          // Ignore
        }
      }
    }
  }

  try {
    fs.rmSync(bakeTmpDir, { recursive: true, force: true });
    fs.mkdirSync(bakeTmpDir, { recursive: true });

    let jsfbFilesFound = 0;
    let jsfbTablesProcessed = 0;
    let jsfbEntriesUnlocked = 0;
    const extractionErrors: string[] = [];
    const bakeWarnings: string[] = [];
    const preservedManifestEntries = new Map<
      string,
      { relativePath: string; fileHash: string; folderHash?: string }
    >();

    // 0. Preserve existing non-unlocker files inside mods_override.cak (e.g. Firefly(1) logo, Movies, Audio, Renders)
    if (fs.existsSync(outputCakPath) && gameDir) {
      try {
        const stockDictPaths = ['bakedfile01.cak', 'bakedfile02.cak']
          .map((n) => path.join(gameDir, n))
          .filter((p) => fs.existsSync(p));
        const existingDict = buildNativeDictionary([...stockDictPaths, outputCakPath]);
        const existingSess = openArchive(outputCakPath, existingDict);
        const existingFd = fs.openSync(outputCakPath, 'r');
        try {
          for (const ef of existingSess.files) {
            if (!ef.extractable || !ef.name) continue;
            const rel = String(ef.name).replace(/\\/g, '/');
            const lower = rel.toLowerCase();
            if (
              lower === 'roster/charprofiletable.jsfb' ||
              lower === 'hide/hidectrldata.hidelink.jsfb' ||
              lower === 'gorilla_permanent_unlocks.json'
            ) {
              continue;
            }
            const stored = Buffer.alloc(ef.storedSize);
            fs.readSync(existingFd, stored, 0, stored.length, Number(ef.offset));
            const plain = recoverAndDecompressPayload(
              stored,
              ef,
              existingSess.key,
              oodleDllPath,
              oodleHelperExe,
              oodleTmpDir,
              derivePayloadKey,
              recoverPayload
            );
            const dest = path.join(bakeTmpDir, rel);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.writeFileSync(dest, plain);
            if (/^[0-9a-f]{16}$/i.test(String(ef.hash || ''))) {
              preservedManifestEntries.set(lower, {
                relativePath: rel,
                fileHash: String(ef.hash).toLowerCase(),
                ...(ef.folderHash ? { folderHash: String(ef.folderHash).toLowerCase() } : {}),
              });
            }
          }
        } finally {
          fs.closeSync(existingFd);
        }
      } catch {
        // Non-fatal if existing mods_override.cak cannot be unpacked
      }
    }

    // 1. Extract & patch real JSFB tables from stock bakedfile*.cak in ascending numeric order (00 -> 100)
    if (discovery.gameInstallPath && fs.existsSync(discovery.gameInstallPath)) {
      const cakFiles = fs
        .readdirSync(discovery.gameInstallPath)
        .filter((f) => /^bakedfile\d+\.cak$/i.test(f))
        .sort((a, b) => {
          const na = Number(a.match(/(\d+)/)?.[1] ?? 0);
          const nb = Number(b.match(/(\d+)/)?.[1] ?? 0);
          return na - nb;
        })
        .map((f) => path.join(discovery.gameInstallPath!, f));

      if (cakFiles.length === 0) {
        extractionErrors.push(`No bakedfile*.cak archives found in ${discovery.gameInstallPath}`);
      } else {
        const dictionary = buildNativeDictionary(cakFiles);
        const unlockedTablesByPath = new Map<
          string,
          { rel: string; buffer: Buffer; entriesUnlocked: number; fileHash: string; folderHash?: string }
        >();
        const casAssetScanHits: string[] = [];
        const casKeywordRe = /tekken|nike|candycane|candy_cane|holiday|christmas|turkey|\bking\b/i;

        for (const archivePath of cakFiles) {
          const arcName = path.basename(archivePath);
          let session;
          try {
            session = openArchive(archivePath, dictionary);
          } catch (err) {
            extractionErrors.push(`${arcName}: ${(err as Error).message}`);
            continue;
          }

          const fd = fs.openSync(archivePath, 'r');
          try {
            for (const file of session.files) {
              if (!file.extractable || !file.name) continue;
              const rel = String(file.name).replace(/\\/g, '/');
              const lower = rel.toLowerCase();

              if (casKeywordRe.test(rel) && casAssetScanHits.length < 100) {
                casAssetScanHits.push(`${arcName}:${rel}`);
              }

              const isJsfb = lower.endsWith('.jsfb') || file.type === 'jsfb';
              if (!isJsfb) continue;
              jsfbFilesFound++;
              if (!isTargetUnlockJsfb(lower)) continue;

              const stored = Buffer.alloc(file.storedSize);
              fs.readSync(fd, stored, 0, stored.length, Number(file.offset));

              let outBuffer: Buffer;
              let entriesUnlocked = 0;

              if (lower === 'hide/hidectrldata.hidelink.jsfb') {
                try {
                  const hideRes = unlockHideCtrlData(
                    stored,
                    file,
                    session.key,
                    derivePayloadKey,
                    recoverPayload,
                    jsfbLib
                  );
                  outBuffer = hideRes.plainBuffer;
                  entriesUnlocked = hideRes.entriesCleared;
                } catch (err) {
                  if (extractionErrors.length < 5) {
                    extractionErrors.push(`${rel}: ${(err as Error).message}`);
                  }
                  continue;
                }
              } else {
                let recovered: Buffer;
                try {
                  recovered = recoverAndDecompressPayload(
                    stored,
                    file,
                    session.key,
                    oodleDllPath,
                    oodleHelperExe,
                    oodleTmpDir,
                    derivePayloadKey,
                    recoverPayload
                  );
                } catch (err) {
                  if (extractionErrors.length < 5) {
                    extractionErrors.push(`${rel}: ${(err as Error).message}`);
                  }
                  continue;
                }

                const patched = patchJsfbUnlockFlags(recovered, jsfbLib, lower);
                outBuffer = patched.buffer;
                entriesUnlocked = patched.entriesUnlocked;
              }

              const folderObj = session.folders[file.folderIndex];
              const folderHash =
                folderObj && folderObj.hash && /^[0-9a-f]{16}$/i.test(String(folderObj.hash))
                  ? String(folderObj.hash).toLowerCase()
                  : undefined;

              // Later archives (e.g. bakedfile02, bakedfile03, bakedfile50, bakedfile80, bakedfile100) overwrite earlier ones
              unlockedTablesByPath.set(lower, {
                rel,
                buffer: outBuffer,
                entriesUnlocked,
                fileHash: String(file.hash || '').toLowerCase(),
                folderHash,
              });
            }
          } finally {
            fs.closeSync(fd);
          }
        }

        const casUnlockedTables: string[] = [];
        let casUnlockedItems = 0;

        for (const [lower, item] of unlockedTablesByPath.entries()) {
          if (item.entriesUnlocked > 0) {
            jsfbTablesProcessed++;
            jsfbEntriesUnlocked += item.entriesUnlocked;
            if (lower.startsWith('cas/') || lower.startsWith('orion/')) {
              casUnlockedTables.push(item.rel);
              casUnlockedItems += item.entriesUnlocked;
            }
          }

          const destFile = path.join(bakeTmpDir, item.rel);
          fs.mkdirSync(path.dirname(destFile), { recursive: true });
          fs.writeFileSync(destFile, item.buffer);

          if (/^[0-9a-f]{16}$/i.test(item.fileHash)) {
            preservedManifestEntries.set(lower, {
              relativePath: item.rel,
              fileHash: item.fileHash,
              ...(item.folderHash ? { folderHash: item.folderHash } : {}),
            });
          }
        }

        if (casAssetScanHits.length > 0) {
          appendModTrafficLog(
            `[CAS_ASSET_SCAN] archives=${cakFiles.length} matches=${casAssetScanHits.length} sample=${casAssetScanHits.slice(0, 25).join(', ')}`
          );
        }
        if (casUnlockedTables.length > 0 && gameDir) {
          const exePath = path.join(gameDir, 'WWE2K26_x64.exe');
          const dinputPath = path.join(gameDir, 'dinput8.dll');
          const manifestPath = path.join(gameDir, 'mods', 'manifest.json');
          const exeMtime = fs.existsSync(exePath) ? fs.statSync(exePath).mtime.toISOString() : 'missing';
          const dinputSize = fs.existsSync(dinputPath) ? fs.statSync(dinputPath).size : 0;
          const manifestSize = fs.existsSync(manifestPath) ? fs.statSync(manifestPath).size : 0;
          appendModTrafficLog(
            `[CAS_APPAREL_UNLOCKED] tables=${casUnlockedTables.length} itemsUnlocked=${casUnlockedItems} exe=${exeMtime} dinput8=${dinputSize} manifest=${manifestSize} list=[${casUnlockedTables.join(', ')}]`
          );
        }
      }
    }

    // 2. Preserve all active user mods inside mods_override.cak
    const activeMods = listMods(discovery.stagingPath).filter((m) => m.enabled);
    const modShippedCharMaps: string[] = [];
    const modShippedCostumes: string[] = [];
    for (const mod of activeMods) {
      if (!fs.existsSync(mod.stagingDir)) continue;
      let beltMappedCount = 0;
      const beltMappedRels: string[] = [];
      for (const srcFile of walkFiles(mod.stagingDir)) {
        const rawRel = path.relative(mod.stagingDir, srcFile).replace(/\\/g, '/');
        const rel = normalizeModVfsRelPath(mod, rawRel);
        if (rel.startsWith('__skip_variant__/')) continue;
        const lowerRel = rel.toLowerCase();
        if (lowerRel.endsWith('.arenaprofile')) continue;
        if (lowerRel === 'characters/charactermapping.jsfb') {
          modShippedCharMaps.push(srcFile);
          continue;
        }
        if (lowerRel === 'characters/costumestable.jsfb') {
          modShippedCostumes.push(srcFile);
          continue;
        }
        if (rel !== rawRel && mod.category === 'Championship Belt') {
          beltMappedCount++;
          beltMappedRels.push(rel);
        }
        if (lowerRel === 'hide/hidectrldata.hidelink.jsfb') continue;

        const destFile = path.join(bakeTmpDir, rel);
        fs.mkdirSync(path.dirname(destFile), { recursive: true });

        if (lowerRel.endsWith('.jsfb')) {
          const buf = fs.readFileSync(srcFile);
          if (jsfbLib.locateJsfb(buf)) {
            jsfbTablesProcessed++;
          }
          fs.writeFileSync(destFile, buf);
        } else {
          fs.copyFileSync(srcFile, destFile);
        }
      }
      if (mod.category === 'Championship Belt') {
        appendModTrafficLog(
          `[BELT_BAKE] mod="${mod.name}" slotType=${mod.slotType || 'belt'} allocatedSlotId=${mod.allocatedSlotId ?? 188} mappedToBeltsPrefix=${beltMappedCount} paths=[${beltMappedRels.slice(0, 6).join(', ')}]`
        );
      }
    }

    // 2b. Patch Belts/_Jtables/BeltDataTable.jsfb + Sdb/ENG.sdb for active Championship Belt mods
    const activeBelts = activeMods.filter((m) => m.category === 'Championship Belt');
    if (activeBelts.length > 0 && discovery.gameInstallPath && fs.existsSync(discovery.gameInstallPath)) {
      try {
        const cakFilesForBelts = fs
          .readdirSync(discovery.gameInstallPath)
          .filter((f) => /^bakedfile\d+\.cak$/i.test(f))
          .sort((a, b) => Number(a.match(/(\d+)/)?.[1] ?? 0) - Number(b.match(/(\d+)/)?.[1] ?? 0))
          .map((f) => path.join(discovery.gameInstallPath!, f));
        const beltDict = buildNativeDictionary(cakFilesForBelts);

        const extractStockFromCaks = (
          targetRel: string,
          decompress: boolean
        ): { buffer: Buffer; fileHash: string; folderHash?: string } | null => {
          const targetLower = targetRel.toLowerCase();
          for (const arcPath of cakFilesForBelts) {
            try {
              const sess = openArchive(arcPath, beltDict);
              const match = sess.files.find(
                (f: { extractable?: boolean; name?: string }) =>
                  f.extractable && f.name && String(f.name).replace(/\\/g, '/').toLowerCase() === targetLower
              );
              if (!match) continue;
              const fd = fs.openSync(arcPath, 'r');
              const stored = Buffer.alloc(match.storedSize);
              fs.readSync(fd, stored, 0, stored.length, Number(match.offset));
              fs.closeSync(fd);
              let buf: Buffer;
              if (decompress) {
                buf = recoverAndDecompressPayload(
                  stored,
                  match,
                  sess.key,
                  oodleDllPath,
                  oodleHelperExe,
                  oodleTmpDir,
                  derivePayloadKey,
                  recoverPayload
                );
              } else {
                const sdbContainerPath = resolveRefPath(path.join('animation', 'tools', 'sdb-container-2k26.js'));
                if (!sdbContainerPath) continue;
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                const { decodeContainer } = require(sdbContainerPath);
                buf = decodeContainer(stored, {
                  archiveKey: sess.key,
                  offset: match.offset,
                  storedSize: match.storedSize,
                });
              }
              return {
                buffer: buf,
                fileHash: match.hash,
                ...(match.folderHash ? { folderHash: match.folderHash } : {}),
              };
            } catch {
              // Continue scanning remaining archives
            }
          }
          return null;
        };

        const beltTableRel = 'Belts/_Jtables/BeltDataTable.jsfb';
        const beltTableDest = path.join(bakeTmpDir, beltTableRel);
        let beltTableBuf: Buffer | null = fs.existsSync(beltTableDest)
          ? fs.readFileSync(beltTableDest)
          : null;
        if (!beltTableBuf) {
          const extracted = extractStockFromCaks(beltTableRel, true);
          if (extracted) {
            beltTableBuf = extracted.buffer;
            preservedManifestEntries.set(beltTableRel.toLowerCase(), {
              relativePath: beltTableRel,
              fileHash: extracted.fileHash,
              ...(extracted.folderHash ? { folderHash: extracted.folderHash } : {}),
            });
          }
        }

        if (beltTableBuf) {
          const locatedBelt = jsfbLib.locateJsfb(beltTableBuf);
          const beltBuf = locatedBelt ? Buffer.from(locatedBelt.buffer) : Buffer.from(beltTableBuf);
          const beltHeader = jsfbLib.readHeader(beltBuf);
          const beltVec = jsfbLib.readVector(beltBuf, jsfbLib.followChain(beltBuf, beltHeader.root, [0]));

          const sdbAppendPath = resolveRefPath(path.join('animation', 'tools', 'append_2k26_sdb_string.js'));
          const sdbDest = path.join(bakeTmpDir, 'Sdb', 'ENG.sdb');
          let baseSdbBuf: Buffer | null = fs.existsSync(sdbDest) ? fs.readFileSync(sdbDest) : null;
          if (!baseSdbBuf) {
            const extractedSdb = extractStockFromCaks('Sdb/ENG.sdb', false);
            if (extractedSdb) {
              baseSdbBuf = extractedSdb.buffer;
              preservedManifestEntries.set('sdb/eng.sdb', {
                relativePath: 'Sdb/ENG.sdb',
                fileHash: extractedSdb.fileHash,
                ...(extractedSdb.folderHash ? { folderHash: extractedSdb.folderHash } : {}),
              });
            }
          }

          const sdbPatchEntries = new Map<number, string>();
          let beltTablePatched = false;

          for (const beltMod of activeBelts) {
            const beltId =
              beltMod.allocatedSlotId !== null && beltMod.allocatedSlotId >= 80 && beltMod.allocatedSlotId <= 206
                ? beltMod.allocatedSlotId
                : 188;
            const cleanTitle =
              beltMod.name
                .replace(/\s+v\d+(?:\.\d+)*$/i, '')
                .replace(/\s+/g, ' ')
                .trim()
                .toUpperCase() || `CUSTOM CHAMPIONSHIP ${beltId}`;
            const shortTitle = cleanTitle.split(' ').slice(0, 2).join(' ');
            const champTitle = `${cleanTitle.replace(/\s+CHAMPIONSHIP$/i, '')} CHAMPION`;

            const updatedSdbIds: number[] = [];
            let unlockedF15 = false;
            let beltTableRowValid = false;

            for (let i = 0; i < beltVec.count; i++) {
              const tPos = beltVec.tables[i];
              if (tPos === null) continue;
              const row = jsfbLib.tableAt(beltBuf, tPos);
              if (!row) continue;
              const f0 = jsfbLib.fieldByIndex(row, 0);
              if (!f0 || beltBuf.readUInt32LE(f0.at) !== beltId) continue;

              const f1Ref = jsfbLib.fieldByIndex(row, 1);
              if (!f1Ref) continue;
              const sub = jsfbLib.tableAt(beltBuf, f1Ref.at + beltBuf.readUInt32LE(f1Ref.at));
              if (!sub) continue;
              beltTableRowValid = true;

              const f15 = jsfbLib.fieldByIndex(sub, 15);
              if (f15 && f15.size === 1 && beltBuf[f15.at] !== 0) {
                beltBuf[f15.at] = 0;
                unlockedF15 = true;
                beltTablePatched = true;
              }

              for (const [idx, textVal] of [
                [1, cleanTitle],
                [2, shortTitle],
                [3, champTitle],
                [4, cleanTitle],
              ] as Array<[number, string]>) {
                const sf = jsfbLib.fieldByIndex(sub, idx);
                if (sf && sf.size === 4) {
                  const sdbId = beltBuf.readUInt32LE(sf.at);
                  if (sdbId > 0) {
                    sdbPatchEntries.set(sdbId, textVal);
                    if (!updatedSdbIds.includes(sdbId)) updatedSdbIds.push(sdbId);
                  }
                }
              }
            }

            // Resolve stock UI/Assets/Create/Belts/belt_all/<beltId>_*.dds thumbnail path & preserve hash
            let resolvedThumbRel =
              beltId === 188
                ? 'UI/Assets/Create/Belts/belt_all/188_NXT_Mutiny_Championship.dds'
                : `UI/Assets/Create/Belts/belt_all/${beltId}_custom.dds`;
            for (const arcPath of cakFilesForBelts) {
              try {
                const sess = openArchive(arcPath, beltDict);
                const prefix = `ui/assets/create/belts/belt_all/${beltId}_`;
                const thumbMatch = sess.files.find(
                  (f: { name?: string }) =>
                    f.name && String(f.name).replace(/\\/g, '/').toLowerCase().startsWith(prefix)
                );
                if (thumbMatch && thumbMatch.name) {
                  resolvedThumbRel = String(thumbMatch.name).replace(/\\/g, '/');
                  preservedManifestEntries.set(resolvedThumbRel.toLowerCase(), {
                    relativePath: resolvedThumbRel,
                    fileHash: thumbMatch.hash,
                    ...(thumbMatch.folderHash ? { folderHash: thumbMatch.folderHash } : {}),
                  });
                  break;
                }
              } catch {
                // Continue
              }
            }

            // Preserve native 2K26 .mcd and .mtls bytes; only rehash .mtls texture @ref when target beltId differs from embedded hash
            const csaIdPath = resolveRefPath(path.join('animation', 'tools', 'csa-2k26-id.js'));
            const mtlsToolPath = resolveRefPath(path.join('animation', 'tools', 'aurora-formats', 'mtls.js'));
            const { fnv1a64Utf8 } = csaIdPath ? require(csaIdPath) : { fnv1a64Utf8: null };
            const mtlsTool = mtlsToolPath ? require(mtlsToolPath) : null;

            let mtlsConverted = 0;
            if (fnv1a64Utf8 && mtlsTool) {
              for (const variant of ['Default', 'Cutscene', 'Ladder']) {
                const mtlsFile = path.join(bakeTmpDir, `Belts/${beltId}/Belt_${beltId}_${variant}.mtls`);
                if (!fs.existsSync(mtlsFile)) continue;
                const mb = Buffer.from(fs.readFileSync(mtlsFile));
                let mtlsChanged = false;
                try {
                  const info = mtlsTool.inspect(mb) as {
                    materials?: Array<{ properties?: Array<{ name: string; type: string; value: string }> }>;
                  };
                  const props = info.materials?.[0]?.properties || [];
                  const strByName = new Map<string, string>();
                  for (const p of props) {
                    if (p.type === 'String' && p.value) strByName.set(p.name, p.value);
                  }
                  for (const p of props) {
                    if (p.type === 'Hash' && p.name.endsWith('@ref') && p.value) {
                      const baseProp = p.name.slice(0, -4);
                      const texName = strByName.get(baseProp);
                      if (texName) {
                        const oldHash = BigInt(p.value);
                        const newHash = fnv1a64Utf8(`belts/${beltId}/textures/${texName.toLowerCase()}.tex`);
                        if (oldHash !== newHash) {
                          const oldNeedle = Buffer.alloc(8);
                          oldNeedle.writeBigUInt64LE(oldHash);
                          const idx = mb.indexOf(oldNeedle);
                          if (idx >= 0) {
                            mb.writeBigUInt64LE(newHash, idx);
                            mtlsChanged = true;
                          }
                        }
                      }
                    }
                  }
                } catch {
                  // Leave .mtls byte-for-byte untouched
                }
                if (mtlsChanged) {
                  fs.writeFileSync(mtlsFile, mb);
                  mtlsConverted++;
                }
              }
            }

            // Never mutate native WWE 2K26 .mcd headers (keep .mcd byte-for-byte unmodified)
            const mcdConverted = 0;

            // Check whether stock Belts/<beltId>/ uses .cacd files in bakedfile*.cak
            let stockHasCacd = false;
            for (const arcPath of cakFilesForBelts) {
              try {
                const sess = openArchive(arcPath, beltDict);
                const prefix = `belts/${beltId}/`;
                if (
                  sess.files.some(
                    (f: { name?: string }) =>
                      f.name &&
                      String(f.name).replace(/\\/g, '/').toLowerCase().startsWith(prefix) &&
                      String(f.name).toLowerCase().endsWith('.cacd')
                  )
                ) {
                  stockHasCacd = true;
                  break;
                }
              } catch {
                // Continue
              }
            }
            let cacdStatus = 'none';
            if (!stockHasCacd) {
              let removedCacd = 0;
              for (const variant of ['Default', 'Cutscene', 'Ladder']) {
                const cacdPath = path.join(bakeTmpDir, `Belts/${beltId}/Belt_${beltId}_${variant}.cacd`);
                if (fs.existsSync(cacdPath)) {
                  fs.rmSync(cacdPath, { force: true });
                  removedCacd++;
                }
              }
              if (removedCacd > 0) cacdStatus = `omitted(${removedCacd})-for-non-cac-belt-${beltId}`;
            }

            // Keep native 2K26 Default.hkt if already matching stock 2K26 Default.hkt; otherwise replace with stock 2K26 Default.hkt
            const hktDest = path.join(bakeTmpDir, `Belts/${beltId}/havok/Default.hkt`);
            let hktConverted = 'kept';
            if (fs.existsSync(hktDest)) {
              const stockHkt = extractStockFromCaks('Belts/188/havok/Default.hkt', true);
              if (stockHkt && stockHkt.buffer.length > 0) {
                const curHkt = fs.readFileSync(hktDest);
                if (!curHkt.equals(stockHkt.buffer)) {
                  fs.writeFileSync(hktDest, stockHkt.buffer);
                  hktConverted = `stock-2k26(${stockHkt.buffer.length}b)`;
                } else {
                  hktConverted = `native-2k26-match(${curHkt.length}b)`;
                }
              }
            }

            // Always supply stock 96-byte base_mask.mskinfo when base_mask.dds is present without .mskinfo (or MSKI-wrapped)
            const maskDdsDest = path.join(bakeTmpDir, `Belts/${beltId}/Textures/base_mask.dds`);
            const mskDest = path.join(bakeTmpDir, `Belts/${beltId}/Textures/base_mask.mskinfo`);
            let mskFixStatus = 'not-present';
            if (fs.existsSync(mskDest)) {
              const mskBuf = fs.readFileSync(mskDest);
              if (mskBuf.length >= 4 && mskBuf.subarray(0, 4).toString('latin1') === 'MSKI') {
                const stockMsk = extractStockFromCaks('Belts/188/Textures/base_mask.mskinfo', true);
                if (stockMsk && stockMsk.buffer.length > 0) {
                  fs.writeFileSync(mskDest, stockMsk.buffer);
                  mskFixStatus = `replaced-MSKI(${mskBuf.length}b)->stock(${stockMsk.buffer.length}b)`;
                } else {
                  fs.writeFileSync(mskDest, mskBuf.subarray(4));
                  mskFixStatus = `stripped-MSKI(${mskBuf.length}b->${mskBuf.length - 4}b)`;
                }
              } else {
                mskFixStatus = `ok(${mskBuf.length}b)`;
              }
            } else if (fs.existsSync(maskDdsDest)) {
              const stockMsk = extractStockFromCaks('Belts/188/Textures/base_mask.mskinfo', true);
              if (stockMsk && stockMsk.buffer.length > 0) {
                fs.writeFileSync(mskDest, stockMsk.buffer);
                mskFixStatus = `supplied-stock(${stockMsk.buffer.length}b)`;
              }
            }

            const renamedFiles: string[] = [];
            let cacdCount = 0;
            for (const variant of ['Default', 'Cutscene', 'Ladder']) {
              for (const ext of ['mcd', 'mtls', 'cacd']) {
                const fRel = `Belts/${beltId}/Belt_${beltId}_${variant}.${ext}`;
                const fPath = path.join(bakeTmpDir, fRel);
                if (!fs.existsSync(fPath)) continue;
                renamedFiles.push(`Belt_${beltId}_${variant}.${ext}`);
                if (ext === 'cacd') cacdCount++;
              }
            }

            appendModTrafficLog(
              `[BELT_TARGET_SLOT] mod="${beltMod.name}" beltId=${beltId} unlockedF15=${unlockedF15} sdbIds=[${updatedSdbIds.join(',')}] displayName="${cleanTitle}" thumb="${resolvedThumbRel}" rowValid=${beltTableRowValid}`
            );
            appendModTrafficLog(
              `[BELT_2K26_CONVERT] beltId=${beltId} mtlsRehashed=${mtlsConverted} mcdHeaderNormalized=${mcdConverted} hkt=${hktConverted} mskinfo=${mskFixStatus}`
            );
            appendModTrafficLog(
              `[BELT_FILENAME_REMAP] beltId=${beltId} renamed=[${renamedFiles.join(', ')}] mtlsRehashed=${mtlsConverted} cacdCount=${cacdCount}`
            );
            appendModTrafficLog(
              `[BELT_NATIVE_FIX] beltId=${beltId} mcdUntouched=true mtlsRehashed=${mtlsConverted} cacd=${cacdStatus} hkt=${hktConverted} mskinfo=${mskFixStatus}`
            );

            // Compatibility Guard: inspect real .mtls binary header (mtls.js v6/blockVer=4) and 3D .mcd bone count
            const mcdToolPath = resolveRefPath(path.join('animation', 'tools', 'mcd-2k26.js'));
            const modDefaultMcd = path.join(bakeTmpDir, `Belts/${beltId}/Belt_${beltId}_Default.mcd`);
            const modDefaultMtls = path.join(bakeTmpDir, `Belts/${beltId}/Belt_${beltId}_Default.mtls`);
            const mtlsBytes = fs.existsSync(modDefaultMtls) ? fs.statSync(modDefaultMtls).size : 0;
            let legacyMtlsReason = '';
            if (mtlsBytes > 0 && mtlsBytes < 535) {
              legacyMtlsReason = `legacy 2K24/2K25 .mtls (${mtlsBytes}b < 535b)`;
              appendModTrafficLog(
                `[MTLS_HEADER_AUDIT] rel="Belts/${beltId}/Belt_${beltId}_Default.mtls" bytes=${mtlsBytes} valid=false reason=below-535b-2k26-threshold`
              );
            } else if (mtlsTool && fs.existsSync(modDefaultMtls)) {
              try {
                const mInfo = mtlsTool.inspect(fs.readFileSync(modDefaultMtls)) as {
                  version?: number;
                  blockMagicValid?: boolean;
                  status?: string;
                  materials?: Array<{ blockVersion?: number }>;
                };
                const blockVer = mInfo.materials?.[0]?.blockVersion ?? 0;
                const beltWl = getMtlsDomainWhitelist(mtlsTool).belts;
                const pairKey = `${mInfo.version ?? -1}:${blockVer}`;
                const valid2k26 =
                  mInfo.blockMagicValid === true && mInfo.status === 'parsed' && beltWl.has(pairKey);
                appendModTrafficLog(
                  `[MTLS_HEADER_AUDIT] rel="Belts/${beltId}/Belt_${beltId}_Default.mtls" bytes=${mtlsBytes} version=${mInfo.version ?? -1} blockVer=${blockVer} valid=${valid2k26}`
                );
                if (!valid2k26) {
                  legacyMtlsReason = `legacy .mtls header (v${mInfo.version ?? '?'}, blockVer=${blockVer})`;
                }
              } catch (mErr) {
                legacyMtlsReason = `invalid .mtls (${(mErr as Error).message})`;
              }
            }
            let boneMismatchReason = '';
            let mcdAuditAction = 'mod-mcd-kept';

            if (mcdToolPath && fs.existsSync(modDefaultMcd)) {
              const stockDefaultMcd = extractStockFromCaks(`Belts/${beltId}/Belt_${beltId}_Default.mcd`, true);
              if (stockDefaultMcd && stockDefaultMcd.buffer.length > 0) {
                const stockTmpMcd = path.join(bakeTmpDir, `_stock_belt_${beltId}.mcd`);
                fs.writeFileSync(stockTmpMcd, stockDefaultMcd.buffer);
                try {
                  // eslint-disable-next-line @typescript-eslint/no-require-imports
                  const { compareMcd } = require(mcdToolPath);
                  const cmp = compareMcd(stockTmpMcd, modDefaultMcd) as {
                    a: { bones: number };
                    b: { bones: number };
                    bonesOnlyInB: string[];
                  };
                  if (cmp.a.bones !== cmp.b.bones) {
                    boneMismatchReason = `modBones=${cmp.b.bones},stockBones=${cmp.a.bones}`;
                  } else {
                    mcdAuditAction = `mod-mcd-1bone-compatible(modBones=${cmp.b.bones},stockBones=${cmp.a.bones})`;
                  }
                } finally {
                  fs.rmSync(stockTmpMcd, { force: true });
                }
              }
            }

            if (legacyMtlsReason || boneMismatchReason) {
              // Hard crash-proof fallback for legacy .mtls / incompatible .mcd:
              // Omit .mcd, .mtls, .cacd, havok/Default.hkt, base_mask.dds, and base_mask.mskinfo completely
              // so WWE 2K26 loads 100% untouched vanilla Belts/<beltId>/ mesh, materials, physics, and mask
              // from bakedfile01.cak while overriding only belt_color/metal/normal/roughness.dds, UI thumbnail, and ENG.sdb.
              for (const variant of ['Default', 'Cutscene', 'Ladder']) {
                for (const ext of ['mcd', 'mtls', 'cacd']) {
                  const assetPath = path.join(bakeTmpDir, `Belts/${beltId}/Belt_${beltId}_${variant}.${ext}`);
                  if (fs.existsSync(assetPath)) fs.rmSync(assetPath, { force: true });
                }
              }
              if (fs.existsSync(hktDest)) fs.rmSync(hktDest, { force: true });
              if (fs.existsSync(maskDdsDest)) fs.rmSync(maskDdsDest, { force: true });
              if (fs.existsSync(mskDest)) fs.rmSync(mskDest, { force: true });

              mcdAuditAction = `texture-only-fallback(mtlsBytes=${mtlsBytes}${boneMismatchReason ? `,${boneMismatchReason}` : ''})`;
              const reasonText = legacyMtlsReason || `incompatible .mcd (${boneMismatchReason})`;
              bakeWarnings.push(
                `"${beltMod.name}" uses a ${reasonText}; omitted legacy .mcd/.mtls/.cacd/.hkt/base_mask so WWE 2K26 loads untouched vanilla Belt #${beltId} geometry with the mod's belt_*.dds textures, thumbnail, and title name.`
              );
              appendModTrafficLog(
                `[BELT_COMPAT_GUARD] beltId=${beltId} mtlsBytes=${mtlsBytes} mode=texture-only-fallback`
              );
              appendModTrafficLog(
                `[BELT_${beltId}_SAFE_BAKE] beltId=${beltId} omittedLegacyAssets=true modTexturesPreserved=true sdbTitleSynced=${sdbPatchEntries.size > 0}`
              );
            } else {
              appendModTrafficLog(
                `[BELT_COMPAT_GUARD] beltId=${beltId} mtlsBytes=${mtlsBytes} mode=native-2k26-full`
              );
            }
            appendModTrafficLog(
              `[BELT_3D_AUDIT] beltId=${beltId} eventLogFault=none-in-app-eventlog action=${mcdAuditAction} thumb="${resolvedThumbRel}"`
            );
            appendModTrafficLog(
              `[BELT_CUSTOM_VISUALS] mod="${beltMod.name}" stagingFiles=${beltMod.fileCount} beltId=${beltId} action=${mcdAuditAction} thumb="${resolvedThumbRel}"`
            );
          }

          if (beltTablePatched) {
            fs.mkdirSync(path.dirname(beltTableDest), { recursive: true });
            fs.writeFileSync(beltTableDest, beltBuf);
            jsfbTablesProcessed++;
          }

          if (sdbPatchEntries.size > 0 && baseSdbBuf && sdbAppendPath) {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { appendSdbStrings } = require(sdbAppendPath);
            const sdbEntries = Array.from(sdbPatchEntries.entries()).map(([id, text]) => ({ id, text }));
            const sdbRes = appendSdbStrings(baseSdbBuf, sdbEntries, { replace: true }) as { buffer: Buffer };
            fs.mkdirSync(path.dirname(sdbDest), { recursive: true });
            fs.writeFileSync(sdbDest, sdbRes.buffer);
          }
        }
      } catch (beltErr) {
        appendModTrafficLog(`[BELT_TABLE_PATCH_WARN] ${(beltErr as Error).message}`);
      }
    }

    // 2b-arena. Extract .cak archives and register ArenaData.jsfb + ENG.sdb for active New Arena Slot mods
    const activeArenas = activeMods.filter((m) => m.category === 'New Arena Slot');
    if (activeArenas.length > 0 && discovery.gameInstallPath && fs.existsSync(discovery.gameInstallPath)) {
      try {
        const arenaToolPath = resolveRefPath(path.join('animation', 'tools', 'append_2k26_arena_entry.js'));
        const sdbReadPath = resolveRefPath(path.join('animation', 'tools', 'sdb-read.js'));
        const sdbAppendPath = resolveRefPath(path.join('animation', 'tools', 'append_2k26_sdb_string.js'));
        const tdbToolPath = resolveRefPath(path.join('animation', 'tools', 'texture-2k26.js'));

        for (const arenaMod of activeArenas) {
          if (!fs.existsSync(arenaMod.stagingDir)) continue;
          let extractedCakFiles = 0;
          let mergedTdbRecords = 0;
          let parsedArenaId: number | null = null;
          let parsedArenaTitle = arenaMod.name.replace(/\s+2k\d+$/i, '').trim().toUpperCase();

          for (const srcFile of walkFiles(arenaMod.stagingDir)) {
            const rel = path.relative(arenaMod.stagingDir, srcFile).replace(/\\/g, '/');
            const lowerRel = rel.toLowerCase();

            if (lowerRel.endsWith('.arenaprofile')) {
              const profText = fs.readFileSync(srcFile, 'utf-8');
              const parts = profText.split(',');
              if (parts.length >= 4 && /^ProfileStart$/i.test(parts[0].trim())) {
                const aid = parseInt(parts[1].trim(), 10);
                if (!Number.isNaN(aid) && aid > 0) parsedArenaId = aid;
                if (parts[3].trim()) parsedArenaTitle = parts[3].trim().toUpperCase();
              }
              continue;
            }

            if (lowerRel.endsWith('.cak')) {
              // Remove raw .cak copy from bakeTmpDir so it is extracted instead of packed literally
              const rawCopy = path.join(bakeTmpDir, rel);
              if (fs.existsSync(rawCopy)) fs.rmSync(rawCopy, { force: true });

              const modCakArc = openArchive(srcFile, []);
              const modFd = fs.openSync(srcFile, 'r');
              try {
                for (const mf of modCakArc.files) {
                  if (!mf.extractable || !mf.name) continue;
                  const mRel = String(mf.name).replace(/\\/g, '/');
                  const mLower = mRel.toLowerCase();
                  if (mLower === 'hide/hidectrldata.hidelink.jsfb') continue;
                  const stored = Buffer.alloc(mf.storedSize);
                  fs.readSync(modFd, stored, 0, stored.length, Number(mf.offset));
                  const plain = recoverAndDecompressPayload(
                    stored,
                    mf,
                    modCakArc.key,
                    oodleDllPath,
                    oodleHelperExe,
                    oodleTmpDir,
                    derivePayloadKey,
                    recoverPayload
                  );
                  if (mLower === '_textures.tdb' && tdbToolPath) {
                    // Merge T_DB records from mod .cak into bakeTmpDir/_textures.tdb
                    // eslint-disable-next-line @typescript-eslint/no-require-imports
                    const { mergeTextureRecords } = require(tdbToolPath);
                    const tdbOut = path.join(bakeTmpDir, '_textures.tdb');
                    const curTdb = fs.existsSync(tdbOut) ? fs.readFileSync(tdbOut) : null;
                    const countInModTdb = plain.length >= 16 ? plain.readUInt32LE(8) : 0;
                    const recs: Buffer[] = [];
                    for (let ri = 0; ri < countInModTdb; ri++) {
                      recs.push(Buffer.from(plain.subarray(16 + ri * 56, 72 + ri * 56)));
                    }
                    if (recs.length > 0) {
                      fs.writeFileSync(tdbOut, mergeTextureRecords(curTdb, recs));
                      mergedTdbRecords += recs.length;
                    }
                    continue;
                  }
                  const dest = path.join(bakeTmpDir, mRel);
                  fs.mkdirSync(path.dirname(dest), { recursive: true });
                  fs.writeFileSync(dest, plain);
                  extractedCakFiles++;
                }
              } finally {
                fs.closeSync(modFd);
              }
            }
          }

          const arenaId = parsedArenaId ?? arenaMod.allocatedSlotId ?? 500;
          let arenaRegistered = false;
          let arenaSdbId = 0;

          if (arenaToolPath && sdbReadPath && sdbAppendPath) {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { appendArenaEntry, locateRecords, findById } = require(arenaToolPath);
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { readSdbRecords } = require(sdbReadPath);
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { appendSdbStrings } = require(sdbAppendPath);

            const arenaRel = 'Arena/ArenaData.jsfb';
            const arenaDest = path.join(bakeTmpDir, arenaRel);
            if (!fs.existsSync(arenaDest)) {
              const stockArena = extractStockEntryFromBakedCak(discovery, arenaRel);
              if (stockArena) {
                fs.mkdirSync(path.dirname(arenaDest), { recursive: true });
                fs.writeFileSync(arenaDest, stockArena.buffer);
              }
            }

            const sdbDest = path.join(bakeTmpDir, 'Sdb', 'ENG.sdb');
            if (!fs.existsSync(sdbDest)) {
              const stockSdb = extractStockEntryFromBakedCak(discovery, 'Sdb/ENG.sdb');
              if (stockSdb) {
                fs.mkdirSync(path.dirname(sdbDest), { recursive: true });
                fs.writeFileSync(sdbDest, stockSdb.buffer);
              }
            }

            if (fs.existsSync(arenaDest) && fs.existsSync(sdbDest)) {
              const sdbBuf = fs.readFileSync(sdbDest);
              let maxId = 0x70000000;
              for (const rec of readSdbRecords(sdbBuf) as Array<{ id: number }>) {
                const uid = rec.id >>> 0;
                if (uid > maxId && uid < 0xffffffff) maxId = uid;
              }
              arenaSdbId = maxId + 1;
              const sdbRes = appendSdbStrings(sdbBuf, [{ id: arenaSdbId, text: parsedArenaTitle }]) as { buffer: Buffer };
              fs.writeFileSync(sdbDest, sdbRes.buffer);

              const arenaBuf = jsfbLib.locateJsfb(fs.readFileSync(arenaDest))?.buffer || fs.readFileSync(arenaDest);
              const vec = locateRecords(arenaBuf);
              if (!findById(arenaBuf, vec, arenaId)) {
                const nextArenaBuf = appendArenaEntry(arenaBuf, {
                  templateId: 23,
                  newId: arenaId,
                  nameId: arenaSdbId,
                }) as Buffer;
                fs.writeFileSync(arenaDest, nextArenaBuf);
                arenaRegistered = true;
                jsfbTablesProcessed++;
              }

              // Also register arenaId in Arena/ArenaList_DefaultDisplayedArenas.jsfb so it appears in the Arena selection menu
              const arenaListRel = 'Arena/ArenaList_DefaultDisplayedArenas.jsfb';
              const arenaListDest = path.join(bakeTmpDir, arenaListRel);
              if (!fs.existsSync(arenaListDest)) {
                const stockArenaList = extractStockEntryFromBakedCak(discovery, arenaListRel);
                if (stockArenaList) {
                  fs.mkdirSync(path.dirname(arenaListDest), { recursive: true });
                  fs.writeFileSync(arenaListDest, stockArenaList.buffer);
                }
              }
              let listedInDefaultArenas = false;
              if (fs.existsSync(arenaListDest)) {
                const alRaw = fs.readFileSync(arenaListDest);
                const alBuf = jsfbLib.locateJsfb(alRaw)?.buffer || alRaw;
                const alHdr = jsfbLib.readHeader(alBuf);
                const alVecOff = jsfbLib.followChain(alBuf, alHdr.root, [0]);
                const alVec = jsfbLib.readVector(alBuf, alVecOff);
                let alreadyListed = false;
                let tplTableOff: number | null = null;
                for (let i = 0; i < alVec.count; i++) {
                  const t = alVec.tables[i];
                  if (t === null) continue;
                  if (tplTableOff === null) tplTableOff = t;
                  const row = jsfbLib.tableAt(alBuf, t);
                  const f0 = row ? jsfbLib.fieldByIndex(row, 0) : null;
                  if (f0 && f0.size >= 2 && alBuf.readUInt16LE(f0.at) === arenaId) {
                    alreadyListed = true;
                    break;
                  }
                }
                if (!alreadyListed && tplTableOff !== null) {
                  const tplResolved = jsfbLib.tableAt(alBuf, tplTableOff);
                  if (tplResolved) {
                    const refs = [
                      ...jsfbLib.collectSlots(alBuf, alVec),
                      ...jsfbLib.collectRootSoff(alBuf, alHdr.root),
                      ...jsfbLib.collectSoffs(alBuf, alVec.tables),
                    ];
                    const chunkBytes = Math.max(8, Math.ceil(tplResolved.osize / 4) * 4);
                    const spliced = jsfbLib.spliceAppendAt(alBuf, alVec, chunkBytes, refs);
                    const outAl = spliced.buffer as Buffer;
                    const shiftAl = (p: number): number => p + (p >= spliced.insertAt ? spliced.delta : 0);
                    alBuf.subarray(tplResolved.table, tplResolved.table + tplResolved.osize).copy(outAl, spliced.chunkPos);
                    outAl.writeInt32LE(spliced.chunkPos - shiftAl(tplResolved.vtable), spliced.chunkPos);
                    const f0 = jsfbLib.fieldByIndex(tplResolved, 0);
                    if (f0 && f0.size >= 2) {
                      outAl.writeUInt16LE(arenaId & 0xffff, spliced.chunkPos + f0.rel);
                    }
                    outAl.writeUInt32LE(spliced.chunkPos - spliced.newSlotPos, spliced.newSlotPos);
                    jsfbLib.verifyRefs(alBuf, outAl, refs, spliced.insertAt, spliced.delta);
                    fs.writeFileSync(arenaListDest, outAl);
                    listedInDefaultArenas = true;
                    jsfbTablesProcessed++;
                  }
                } else {
                  listedInDefaultArenas = alreadyListed;
                }
              }
              appendModTrafficLog(
                `[ARENA_${arenaId}_SYNC] arenaId=${arenaId} title="${parsedArenaTitle}" sdbId=${arenaSdbId} arenaDataRegistered=${arenaRegistered} defaultList=${listedInDefaultArenas} hidelinkCleared=true`
              );
              appendModTrafficLog(
                `[ARENA_${arenaId}_REGISTERED] arenaId=${arenaId} title="${parsedArenaTitle}" sdbId=${arenaSdbId} arenaData=${arenaRegistered} defaultDisplayedArenas=${listedInDefaultArenas} hidelink=true`
              );
            }
          }

          appendModTrafficLog(
            `[ARENA_BAKE_SYNC] mod="${arenaMod.name}" extractedCakFiles=${extractedCakFiles} tdbMerged=${mergedTdbRecords} arenaId=${arenaId} title="${parsedArenaTitle}" sdbId=${arenaSdbId} registered=${arenaRegistered}`
          );
        }
      } catch (arenaErr) {
        appendModTrafficLog(`[ARENA_BAKE_WARN] ${(arenaErr as Error).message}`);
      }
    }

    // 2b-attire. Register Alternate Attire mods in CostumesTable.jsfb + CharacterMapping.jsfb
    // First, diff-merge any mod-shipped CostumesTable.jsfb / CharacterMapping.jsfb rows against stock 2K26 tables
    const activeAttires = activeMods.filter((m) => m.category === 'Alternate Attire');
    if (
      (activeAttires.length > 0 || modShippedCostumes.length > 0 || modShippedCharMaps.length > 0) &&
      discovery.gameInstallPath &&
      fs.existsSync(discovery.gameInstallPath)
    ) {
      try {
        const costumeToolPath = resolveRefPath(path.join('animation', 'tools', 'append-2k26-costume-entry.js'));
        const charMapToolPath = resolveRefPath(path.join('animation', 'tools', 'append-2k26-character-mapping-entry.js'));
        const csaIdPath = resolveRefPath(path.join('animation', 'tools', 'csa-2k26-id.js'));

        if (modShippedCostumes.length > 0 && costumeToolPath) {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const { readRows: readCostumeRows, appendCostumeEntry } = require(costumeToolPath);
          const costRel = 'Characters/CostumesTable.jsfb';
          const costDest = path.join(bakeTmpDir, costRel);
          if (!fs.existsSync(costDest)) {
            const stockCost = extractStockEntryFromBakedCak(discovery, costRel);
            if (stockCost) {
              fs.mkdirSync(path.dirname(costDest), { recursive: true });
              fs.writeFileSync(costDest, stockCost.buffer);
            }
          }
          if (fs.existsSync(costDest)) {
            let cBuf = jsfbLib.locateJsfb(fs.readFileSync(costDest))?.buffer || fs.readFileSync(costDest);
            const existingKeys = new Set(
              (readCostumeRows(cBuf) as Array<{ wrestlerId: number; attireNum: number }>).map(
                (r) => `${r.wrestlerId}:${r.attireNum}`
              )
            );
            let mergedCostRows = 0;
            for (const modCostPath of modShippedCostumes) {
              try {
                const rawModCost = fs.readFileSync(modCostPath);
                const mCostBuf = jsfbLib.locateJsfb(rawModCost)?.buffer || rawModCost;
                const modRows = readCostumeRows(mCostBuf) as Array<{
                  linkId: number;
                  wrestlerId: number;
                  attireNum: number;
                }>;
                for (const r of modRows) {
                  const key = `${r.wrestlerId}:${r.attireNum}`;
                  if (r.attireNum >= 1 && r.attireNum <= 25 && !existingKeys.has(key)) {
                    cBuf = appendCostumeEntry(cBuf, {
                      linkId: r.linkId,
                      wrestlerId: r.wrestlerId,
                      attireNum: r.attireNum,
                    }) as Buffer;
                    existingKeys.add(key);
                    mergedCostRows++;
                  }
                }
              } catch {
                // Skip incompatible mod CostumesTable
              }
            }
            if (mergedCostRows > 0) {
              fs.writeFileSync(costDest, cBuf);
              jsfbTablesProcessed++;
              appendModTrafficLog(`[JSFB_DIFF_MERGE] table=CostumesTable.jsfb mergedRows=${mergedCostRows}`);
            }
          }
        }

        if (modShippedCharMaps.length > 0 && charMapToolPath) {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const {
            locateRecords: locateMapRecords,
            findById: findMapById,
            readRows: readMapRows,
            appendCharacterMappingEntry,
            appendCharacterMappingAttireEntry,
          } = require(charMapToolPath);
          const mapRel = 'Characters/CharacterMapping.jsfb';
          const mapDest = path.join(bakeTmpDir, mapRel);
          if (!fs.existsSync(mapDest)) {
            const stockMap = extractStockEntryFromBakedCak(discovery, mapRel);
            if (stockMap) {
              fs.mkdirSync(path.dirname(mapDest), { recursive: true });
              fs.writeFileSync(mapDest, stockMap.buffer);
            }
          }
          if (fs.existsSync(mapDest)) {
            let mBuf = jsfbLib.locateJsfb(fs.readFileSync(mapDest))?.buffer || fs.readFileSync(mapDest);
            const baseRows = readMapRows(mBuf) as Array<{
              rowIndex: number;
              wrestlerId: number;
              fields: Record<string, unknown>;
            }>;
            const existingMapKeys = new Set(
              baseRows.map((r) => `${r.wrestlerId}:${r.fields?.attireNum ?? 0}`)
            );
            let mergedMapRows = 0;
            for (const modMapPath of modShippedCharMaps) {
              try {
                const rawModMap = fs.readFileSync(modMapPath);
                const modMBuf = jsfbLib.locateJsfb(rawModMap)?.buffer || rawModMap;
                const modRows = readMapRows(modMBuf) as Array<{
                  wrestlerId: number;
                  fields: Record<string, unknown>;
                }>;
                for (const mr of modRows) {
                  const aNum = mr.fields?.attireNum ?? 0;
                  const key = `${mr.wrestlerId}:${aNum}`;
                  if (existingMapKeys.has(key)) continue;
                  const mVec = locateMapRecords(mBuf);
                  const existsId = Boolean(findMapById(mBuf, mVec, mr.wrestlerId));
                  const tplRow =
                    baseRows.find((r) => r.fields && r.fields.attireNum !== undefined && r.fields.casBasemodelMdlHash !== undefined) ||
                    baseRows[0];
                  const tplFields = (existsId
                    ? baseRows.find((r) => r.wrestlerId === mr.wrestlerId)?.fields
                    : tplRow?.fields) || {};
                  const filteredValues: Record<string, unknown> = {};
                  for (const [fk, fv] of Object.entries(mr.fields || {})) {
                    if (fk !== 'wrestlerId' && tplFields[fk] !== undefined) {
                      filteredValues[fk] = fv;
                    }
                  }
                  mBuf = (
                    existsId
                      ? appendCharacterMappingAttireEntry(mBuf, {
                          newId: mr.wrestlerId,
                          templateId: mr.wrestlerId,
                          values: filteredValues,
                        })
                      : appendCharacterMappingEntry(mBuf, {
                          newId: mr.wrestlerId,
                          templateIndex: tplRow ? tplRow.rowIndex : 0,
                          values: filteredValues,
                        })
                  ) as Buffer;
                  existingMapKeys.add(key);
                  mergedMapRows++;
                }
              } catch {
                // Skip incompatible mod CharacterMapping
              }
            }
            if (mergedMapRows > 0) {
              fs.writeFileSync(mapDest, mBuf);
              jsfbTablesProcessed++;
              appendModTrafficLog(`[JSFB_DIFF_MERGE] table=CharacterMapping.jsfb mergedRows=${mergedMapRows}`);
            }
          }
        }

        for (const attireMod of activeAttires) {
          let charId = attireMod.allocatedSlotId ?? 0;
          let charFolder = '';
          let attireFolder = '';
          let attireMcd = '';
          let attireMtls = '';
          let baseMcd = '';
          let baseMtls = '';

          for (const srcFile of walkFiles(attireMod.stagingDir)) {
            const rawRel = path.relative(attireMod.stagingDir, srcFile).replace(/\\/g, '/');
            const normRel = normalizeModVfsRelPath(attireMod, rawRel);
            const parts = normRel.split('/');
            if (parts.length >= 3 && parts[0].toLowerCase() === 'characters') {
              charFolder = `characters/${parts[1]}`;
              const idM = parts[1].match(/^(\d+)_/);
              if (idM && !charId) charId = parseInt(idM[1], 10);
              const lower = normRel.toLowerCase();
              if (lower.includes('basemodel/')) {
                if (lower.endsWith('.mcd')) baseMcd = lower;
                if (lower.endsWith('.mtls')) baseMtls = lower;
              } else if (lower.includes('attire')) {
                attireFolder = `${charFolder}/${parts[2]}`.toLowerCase();
                if (lower.endsWith('.mcd')) attireMcd = lower;
                if (lower.endsWith('.mtls')) attireMtls = lower;
              }
            }
          }

          let costumesRegistered = false;
          let mappingRegistered = false;
          let attireNum = 1;
          let linkId = 0;

          if (charId > 0 && costumeToolPath && charMapToolPath && csaIdPath) {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { readRows: readCostumeRows, appendCostumeEntry } = require(costumeToolPath);
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const {
              locateRecords: locateMapRecords,
              findById: findMapById,
              readRows: readMapRows,
              appendCharacterMappingEntry,
              appendCharacterMappingAttireEntry,
            } = require(charMapToolPath);
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { fnv1a64Utf8 } = require(csaIdPath);

            const costRel = 'Characters/CostumesTable.jsfb';
            const costDest = path.join(bakeTmpDir, costRel);
            if (!fs.existsSync(costDest)) {
              const stockCost = extractStockEntryFromBakedCak(discovery, costRel);
              if (stockCost) {
                fs.mkdirSync(path.dirname(costDest), { recursive: true });
                fs.writeFileSync(costDest, stockCost.buffer);
              }
            }
            if (fs.existsSync(costDest)) {
              const cBuf = jsfbLib.locateJsfb(fs.readFileSync(costDest))?.buffer || fs.readFileSync(costDest);
              const cRows = readCostumeRows(cBuf) as Array<{ linkId: number; wrestlerId: number; attireNum: number }>;
              const usedAttires = new Set(cRows.filter((r) => r.wrestlerId === charId).map((r) => r.attireNum));
              const usedLinks = new Set(cRows.map((r) => r.linkId >>> 0));
              while (usedAttires.has(attireNum) && attireNum < 25) attireNum++;
              let candidateLink = 10401053 + Math.max(0, charId - 100) * 25 + attireNum;
              while (usedLinks.has(candidateLink >>> 0)) candidateLink++;
              linkId = candidateLink >>> 0;
              if (!usedAttires.has(attireNum)) {
                const nextCostBuf = appendCostumeEntry(cBuf, { linkId, wrestlerId: charId, attireNum }) as Buffer;
                fs.writeFileSync(costDest, nextCostBuf);
                costumesRegistered = true;
                jsfbTablesProcessed++;
              } else {
                costumesRegistered = true;
              }
            }

            const mapRel = 'Characters/CharacterMapping.jsfb';
            const mapDest = path.join(bakeTmpDir, mapRel);
            if (!fs.existsSync(mapDest)) {
              const stockMap = extractStockEntryFromBakedCak(discovery, mapRel);
              if (stockMap) {
                fs.mkdirSync(path.dirname(mapDest), { recursive: true });
                fs.writeFileSync(mapDest, stockMap.buffer);
              }
            }
            if (fs.existsSync(mapDest) && charFolder) {
              const mBuf = jsfbLib.locateJsfb(fs.readFileSync(mapDest))?.buffer || fs.readFileSync(mapDest);
              const mVec = locateMapRecords(mBuf);
              const mRows = readMapRows(mBuf) as Array<{
                rowIndex: number;
                wrestlerId?: number;
                fields: Record<string, unknown>;
              }>;
              const requiredKeys = [
                'newUnk2',
                'attireNum',
                'characterFolderHash',
                'attireFolderHash',
                'basemodelMdlHash',
                'basemodelMtlsHash',
                'attireMdlHash',
                'attireMtlsHash',
                'casBasemodelMdlHash',
              ];
              const attireTplRow =
                mRows.find((r) => r.fields && requiredKeys.every((k) => r.fields[k] !== undefined)) ||
                mRows.find((r) => r.fields && r.fields.attireNum !== undefined) ||
                mRows[0];
              const tplIdx = attireTplRow ? attireTplRow.rowIndex : 0;
              const mapLinkId = Math.max(
                linkId,
                mRows.reduce((mx, r) => Math.max(mx, Number(r.fields?.newUnk2 || 0)), 500000) + 1
              );
              const existingCharRow = mRows.find((r) => r.wrestlerId === charId);
              const charExistsInMap = Boolean(findMapById(mBuf, mVec, charId));
              const targetTemplateFields = (charExistsInMap && existingCharRow ? existingCharRow.fields : attireTplRow?.fields) || {};
              const rawValues: Record<string, unknown> = {
                newUnk2: mapLinkId,
                attireNum,
                characterFolderHash: fnv1a64Utf8(charFolder.toLowerCase()),
                attireFolderHash: fnv1a64Utf8(attireFolder || charFolder.toLowerCase()),
                basemodelMdlHash: fnv1a64Utf8(baseMcd || attireMcd),
                basemodelMtlsHash: fnv1a64Utf8(baseMtls || attireMtls),
                attireMdlHash: fnv1a64Utf8(attireMcd || baseMcd),
                attireMtlsHash: fnv1a64Utf8(attireMtls || baseMtls),
                casBasemodelMdlHash: fnv1a64Utf8(baseMcd || attireMcd),
              };
              const values: Record<string, unknown> = {};
              for (const [k, v] of Object.entries(rawValues)) {
                if (targetTemplateFields[k] !== undefined) values[k] = v;
              }
              const nextMapBuf = (
                charExistsInMap
                  ? appendCharacterMappingAttireEntry(mBuf, { newId: charId, templateId: charId, values })
                  : appendCharacterMappingEntry(mBuf, { newId: charId, templateIndex: tplIdx, values })
              ) as Buffer;
              fs.writeFileSync(mapDest, nextMapBuf);
              mappingRegistered = true;
              jsfbTablesProcessed++;
            }
          }

          // Check whether charId exists in Roster/CharProfileTable.jsfb; if missing, clone & unlock a male superstar row + register SDB name
          let charProfileExists = false;
          const cpPath = path.join(bakeTmpDir, 'Roster', 'CharProfileTable.jsfb');
          if (charId > 0 && fs.existsSync(cpPath)) {
            let cpBuf = jsfbLib.locateJsfb(fs.readFileSync(cpPath))?.buffer || fs.readFileSync(cpPath);
            const cpH = jsfbLib.readHeader(cpBuf, 'Char');
            const cpV = jsfbLib.readVector(cpBuf, jsfbLib.followChain(cpBuf, cpH.root, [0]));
            for (let i = 0; i < cpV.count; i++) {
              const row = jsfbLib.tableAt(cpBuf, cpV.tables[i]);
              const f0 = row ? jsfbLib.fieldByIndex(row, 0) : null;
              if (f0 && cpBuf.readUInt16LE(f0.at) === charId) {
                charProfileExists = true;
                break;
              }
            }
            if (!charProfileExists) {
              const cpAppendPath = resolveRefPath(path.join('animation', 'tools', 'append-2k25-charprofiletable-entry.js'));
              const sdbReadPath = resolveRefPath(path.join('animation', 'tools', 'sdb-read.js'));
              const sdbAppendPath = resolveRefPath(path.join('animation', 'tools', 'append_2k26_sdb_string.js'));
              let charSdbId = 0;
              let displaySuperstarName = attireMod.name
                .replace(/\s+\d{4}\b.*$/i, '')
                .replace(/\s+(?:attire|tank\s*top|alt).*$/i, '')
                .trim()
                .toUpperCase();
              if (!displaySuperstarName) displaySuperstarName = attireMod.name.toUpperCase();

              const sdbDest = path.join(bakeTmpDir, 'Sdb', 'ENG.sdb');
              if (!fs.existsSync(sdbDest)) {
                const stockSdb = extractStockEntryFromBakedCak(discovery, 'Sdb/ENG.sdb');
                if (stockSdb) {
                  fs.mkdirSync(path.dirname(sdbDest), { recursive: true });
                  fs.writeFileSync(sdbDest, stockSdb.buffer);
                }
              }
              if (fs.existsSync(sdbDest) && sdbReadPath && sdbAppendPath) {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                const { readSdbRecords } = require(sdbReadPath);
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                const { appendSdbStrings } = require(sdbAppendPath);
                const sdbBuf = fs.readFileSync(sdbDest);
                let maxId = 0x70000000;
                for (const rec of readSdbRecords(sdbBuf) as Array<{ id: number }>) {
                  const uid = rec.id >>> 0;
                  if (uid > maxId && uid < 0xffffffff) maxId = uid;
                }
                charSdbId = maxId + 1;
                const sdbRes = appendSdbStrings(sdbBuf, [{ id: charSdbId, text: displaySuperstarName }]) as { buffer: Buffer };
                fs.writeFileSync(sdbDest, sdbRes.buffer);
              }

              if (cpAppendPath) {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                const { appendCharProfileTableEntry, pickTemplate, locateRecords: locateCpRecords, findByCharId } = require(cpAppendPath);
                const cpVec = locateCpRecords(cpBuf).vecInfo;
                let tplId = 0;
                for (const candidateId of [101, 145, 176, 177, 218, 312, 365]) {
                  if (findByCharId(cpBuf, cpVec, candidateId)) {
                    tplId = candidateId;
                    break;
                  }
                }
                if (tplId === 0) {
                  for (let i = 0; i < cpVec.count; i++) {
                    const row = cpVec.tables[i] !== null ? jsfbLib.tableAt(cpBuf, cpVec.tables[i]) : null;
                    const f0 = row ? jsfbLib.fieldByIndex(row, 0) : null;
                    const wid = f0 ? cpBuf.readUInt16LE(f0.at) : 0;
                    if (wid > 0 && wid < 60000 && findByCharId(cpBuf, cpVec, wid)) {
                      tplId = wid;
                      break;
                    }
                  }
                }
                if (tplId === 0) {
                  tplId = pickTemplate(cpBuf)?.templateCharId ?? 0;
                }
                if (tplId > 0) {
                  cpBuf = appendCharProfileTableEntry(cpBuf, { templateCharId: tplId, newCharId: charId }) as Buffer;
                  // Patch new row's SDB name ID (child field 7) and unlock flags (f13=1, f43=1, f52=0)
                  const cpH2 = jsfbLib.readHeader(cpBuf, 'Char');
                  const cpV2 = jsfbLib.readVector(cpBuf, jsfbLib.followChain(cpBuf, cpH2.root, [0]));
                  for (let i = 0; i < cpV2.count; i++) {
                    const outer = jsfbLib.tableAt(cpBuf, cpV2.tables[i]);
                    const f0 = outer ? jsfbLib.fieldByIndex(outer, 0) : null;
                    if (!outer || !f0 || cpBuf.readUInt16LE(f0.at) !== charId) continue;
                    const cf = jsfbLib.fieldByIndex(outer, 1);
                    if (!cf || cf.size < 4) break;
                    const child = jsfbLib.tableAt(cpBuf, cf.at + cpBuf.readUInt32LE(cf.at));
                    if (!child) break;
                    const f7 = jsfbLib.fieldByIndex(child, 7);
                    if (f7 && f7.size === 4 && charSdbId > 0) cpBuf.writeUInt32LE(charSdbId >>> 0, f7.at);
                    const f13 = jsfbLib.fieldByIndex(child, 13);
                    if (f13 && f13.size === 1) cpBuf[f13.at] = 1;
                    const f43 = jsfbLib.fieldByIndex(child, 43);
                    if (f43 && f43.size === 1) cpBuf[f43.at] = 1;
                    const f52 = jsfbLib.fieldByIndex(child, 52);
                    if (f52 && f52.size === 1) cpBuf[f52.at] = 0;
                    break;
                  }
                  const cpValidation = validateCharProfileJsfb(cpBuf, jsfbLib);
                  if (!cpValidation.valid) {
                    throw new Error(`CharProfileTable.jsfb validation failed after adding #${charId}: ${cpValidation.error}`);
                  }
                  const profileAttireToolPath = resolveRefPath(path.join('animation', 'tools', 'append-2k26-profile-attire.js'));
                  if (profileAttireToolPath && linkId > 0) {
                    try {
                      // eslint-disable-next-line @typescript-eslint/no-require-imports
                      const { appendProfileAttire, readProfileAttires } = require(profileAttireToolPath);
                      const existingProfileAttires = readProfileAttires(cpBuf, charId) as Array<{ linkId: number }>;
                      if (!existingProfileAttires.some((a) => a.linkId === linkId)) {
                        cpBuf = appendProfileAttire(cpBuf, {
                          wrestlerId: charId,
                          values: {
                            nameSdbId: charSdbId >>> 0,
                            unc2: '0',
                            unc3: 0,
                            emptyField4: 0,
                            attireId: attireNum,
                            linkId,
                            renderHash: '0',
                          },
                        }) as Buffer;
                      }
                    } catch {
                      // Keep base CharProfileTable entry if profile attire vector is non-standard
                    }
                  }
                  fs.writeFileSync(cpPath, cpBuf);
                  charProfileExists = true;
                  jsfbTablesProcessed++;
                  appendModTrafficLog(
                    `[CHAR_${charId}_SYNC] charId=${charId} name="${displaySuperstarName}" sdbId=${charSdbId} templateCharId=${tplId} charProfileAdded=true hidelinkCleared=true costumesRegistered=${costumesRegistered} mappingRegistered=${mappingRegistered}`
                  );
                  appendModTrafficLog(
                    `[CHAR_${charId}_REGISTERED] charId=${charId} name="${displaySuperstarName}" templateCharId=${tplId} charProfileTable=true characterMapping=${mappingRegistered} costumesTable=${costumesRegistered} engSdb=${charSdbId}`
                  );
                }
              }
            }
          }

          appendModTrafficLog(
            `[ATTIRE_BAKE_SYNC] mod="${attireMod.name}" charId=${charId} attireNum=${attireNum} linkId=${linkId} costumesRegistered=${costumesRegistered} mappingRegistered=${mappingRegistered} charProfileExists=${charProfileExists}`
          );
        }
      } catch (attErr) {
        appendModTrafficLog(`[ATTIRE_BAKE_WARN] ${(attErr as Error).message}`);
      }
    }

    // 2c. Build populated _textures.tdb (T_DB v6) for all .dds payloads in bakeTmpDir
    const textureToolPath = resolveRefPath(path.join('animation', 'tools', 'texture-2k26.js'));
    if (textureToolPath) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { convertDds, mergeTextureRecords } = require(textureToolPath);
        const allBakeFiles = walkFiles(bakeTmpDir);
        const tdbPath = path.join(bakeTmpDir, '_textures.tdb');
        let existingTdb: Buffer | null = fs.existsSync(tdbPath) ? fs.readFileSync(tdbPath) : null;
        const tdbRecords: Buffer[] = [];
        for (const fPath of allBakeFiles) {
          const rel = path.relative(bakeTmpDir, fPath).replace(/\\/g, '/');
          if (!rel.toLowerCase().endsWith('.dds')) continue;
          const texRel = rel.slice(0, -4) + '.tex';
          try {
            const ddsBytes = fs.readFileSync(fPath);
            let conv: { record: Buffer };
            try {
              conv = convertDds(ddsBytes, texRel) as { record: Buffer };
            } catch (firstTexErr) {
              const msg = (firstTexErr as Error).message;
              const m = msg.match(/expected\s+(\d+),\s+got\s+(\d+)/i);
              if (m) {
                const expectedLen = Number(m[1]);
                const gotLen = Number(m[2]);
                if (gotLen > expectedLen && gotLen - expectedLen <= 64) {
                  const trimmed = ddsBytes.subarray(0, ddsBytes.length - (gotLen - expectedLen));
                  conv = convertDds(trimmed, texRel) as { record: Buffer };
                } else {
                  throw firstTexErr;
                }
              } else {
                throw firstTexErr;
              }
            }
            tdbRecords.push(conv.record);
          } catch (texErr) {
            appendModTrafficLog(`[TDB_SKIP] ${rel}: ${(texErr as Error).message}`);
          }
        }
        if (tdbRecords.length > 0) {
          const mergedTdb = mergeTextureRecords(existingTdb, tdbRecords) as Buffer;
          fs.writeFileSync(tdbPath, mergedTdb);
          appendModTrafficLog(
            `[TDB_BUILT] _textures.tdb records=${tdbRecords.length} bytes=${mergedTdb.length}`
          );
        }
      } catch (tdbErr) {
        appendModTrafficLog(`[TDB_WARN] ${(tdbErr as Error).message}`);
      }
    }

    // 2d. Validate all .jsfb tables and inspect Arena/Characters/Belts .mtls headers against stock domain whitelist
    let validatedJsfbCount = 0;
    let legacyMtlsWarnCount = 0;
    let auditedMtlsCount = 0;
    const domainAuditCounts: Record<MtlsDomain, number> = { arena: 0, characters: 0, belts: 0 };
    const jsfbWarnings: string[] = [];
    const mtlsAuditPath = resolveRefPath(path.join('animation', 'tools', 'aurora-formats', 'mtls.js'));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mtlsAuditTool = mtlsAuditPath ? require(mtlsAuditPath) : null;
    const mtlsWhitelist = getMtlsDomainWhitelist(mtlsAuditTool);
    for (const fPath of walkFiles(bakeTmpDir)) {
      const rel = path.relative(bakeTmpDir, fPath).replace(/\\/g, '/');
      const lowerRel = rel.toLowerCase();
      const mtlsDomain: MtlsDomain | null = lowerRel.endsWith('.mtls')
        ? lowerRel.startsWith('arena/')
          ? 'arena'
          : lowerRel.startsWith('characters/')
            ? 'characters'
            : lowerRel.startsWith('belts/')
              ? 'belts'
              : null
        : null;
      if (mtlsDomain) {
        const mtlsBuf = fs.readFileSync(fPath);
        auditedMtlsCount++;
        domainAuditCounts[mtlsDomain]++;
        if (mtlsAuditTool) {
          try {
            const info = mtlsAuditTool.inspect(mtlsBuf) as {
              version?: number;
              blockMagicValid?: boolean;
              status?: string;
              materials?: Array<{ blockVersion?: number }>;
            };
            const blockVer = info.materials?.[0]?.blockVersion ?? -1;
            const pairKey = `${info.version ?? -1}:${blockVer}`;
            const valid2k26 =
              info.blockMagicValid === true &&
              info.status === 'parsed' &&
              mtlsWhitelist[mtlsDomain].has(pairKey);
            if (!valid2k26) {
              legacyMtlsWarnCount++;
              const warn = `"${rel}" (${mtlsBuf.length}b) has a non-2K26 .mtls header (v${info.version ?? '?'}, blockVer=${blockVer}) not in stock ${mtlsDomain} whitelist and may crash WWE 2K26.`;
              bakeWarnings.push(warn);
              appendModTrafficLog(`[LEGACY_MTLS_WARN] domain=${mtlsDomain} rel="${rel}" bytes=${mtlsBuf.length} version=${info.version ?? -1} blockVer=${blockVer}`);
            }
          } catch {
            legacyMtlsWarnCount++;
            appendModTrafficLog(`[LEGACY_MTLS_WARN] domain=${mtlsDomain} rel="${rel}" bytes=${mtlsBuf.length} parseFailed=true`);
          }
        }
        continue;
      }
      if (!lowerRel.endsWith('.jsfb')) continue;
      if (lowerRel === 'hide/hidectrldata.hidelink.jsfb') continue;
      try {
        const buf = fs.readFileSync(fPath);
        const loc = jsfbLib.locateJsfb(buf);
        if (loc) {
          jsfbLib.readHeader(loc.buffer);
          validatedJsfbCount++;
        }
      } catch (vErr) {
        jsfbWarnings.push(`${rel}: ${(vErr as Error).message}`);
      }
    }
    appendModTrafficLog(
      `[MTLS_DOMAIN_AUDIT] arena=[${Array.from(mtlsWhitelist.arena).join(',')}] characters=[${Array.from(mtlsWhitelist.characters).join(',')}] belts=[${Array.from(mtlsWhitelist.belts).join(',')}] audited={arena:${domainAuditCounts.arena},characters:${domainAuditCounts.characters},belts:${domainAuditCounts.belts}} legacyWarnings=${legacyMtlsWarnCount}`
    );
    const categoryCounts: Record<string, number> = {};
    for (const m of activeMods) {
      categoryCounts[m.category] = (categoryCounts[m.category] || 0) + 1;
    }
    appendModTrafficLog(
      `[MOD_BAKE_AUDIT] activeMods=${activeMods.length} categories=${JSON.stringify(categoryCounts)} validatedJsfb=${validatedJsfbCount} auditedMtls=${auditedMtlsCount} legacyMtlsWarnings=${legacyMtlsWarnCount} warnings=${jsfbWarnings.length}${jsfbWarnings.length ? ` (${jsfbWarnings.slice(0, 3).join('; ')})` : ''}`
    );

    // 3. Write .aurora-cak-manifest.json so archive-repackager preserves exact 64-bit TOC hashes
    if (preservedManifestEntries.size > 0) {
      fs.writeFileSync(
        path.join(bakeTmpDir, '.aurora-cak-manifest.json'),
        JSON.stringify(
          {
            schema: 'aurora-forge-cak-extraction-manifest/v1',
            entries: Array.from(preservedManifestEntries.values()),
          },
          null,
          2
        ),
        'utf-8'
      );
    }

    // 4. Write permanent unlock summary manifest inside mods_override.cak
    fs.writeFileSync(
      path.join(bakeTmpDir, 'gorilla_permanent_unlocks.json'),
      JSON.stringify(
        {
          schema: 'gorilla-permanent-unlocks/v2',
          appId: '3717070',
          buildId: discovery.buildId,
          generatedAt: new Date().toISOString(),
          jsfbTablesProcessed,
          jsfbEntriesUnlocked,
          unlockedCategories: {
            myFactionPersonas: unlockerConfig.categories.superstars,
            ringsidePassSuperstars: unlockerConfig.categories.superstars,
            hiddenArenas: unlockerConfig.categories.arenas,
            showcaseAndMyRise: unlockerConfig.categories.showcase,
            theIslandItems: unlockerConfig.categories.theIsland,
            entranceMotions: unlockerConfig.categories.entranceMotions,
          },
        },
        null,
        2
      ),
      'utf-8'
    );

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { applyActiveCarnagePresetsToDir } = require('./weaponCarnageService');
      applyActiveCarnagePresetsToDir(discovery, bakeTmpDir);
    } catch {
      // Non-fatal
    }

    const templateArchivePath = gameDir ? path.join(gameDir, 'bakedfile02.cak') : undefined;
    const bakeRes = buildCak(bakeTmpDir, outputCakPath, {
      templateArchivePath:
        templateArchivePath && fs.existsSync(templateArchivePath) ? templateArchivePath : undefined,
    });
    const overrideCakBytes = bakeRes.outputPath && fs.existsSync(bakeRes.outputPath)
      ? fs.statSync(bakeRes.outputPath).size
      : 0;

    if (gameDir && overrideCakBytes > 0) {
      syncAuroraModManifest(outputDir, gameDir);
    }

    // 5. Post-bake verification: read back Sdb/ENG.sdb, JSFB tables, and Belts/188/* from mods_override.cak
    if (bakeRes.outputPath && fs.existsSync(bakeRes.outputPath) && gameDir) {
      try {
        const stockDictPaths = ['bakedfile01.cak', 'bakedfile02.cak']
          .map((n) => path.join(gameDir, n))
          .filter((p) => fs.existsSync(p));
        const verifyDict = buildNativeDictionary([...stockDictPaths, bakeRes.outputPath]);
        const vSess = openArchive(bakeRes.outputPath, verifyDict);
        const vFd = fs.openSync(bakeRes.outputPath, 'r');
        const extractBaked = (targetRel: string): Buffer | null => {
          const needle = targetRel.toLowerCase();
          const m = vSess.files.find(
            (f: { extractable?: boolean; name?: string }) =>
              f.extractable && f.name && String(f.name).replace(/\\/g, '/').toLowerCase() === needle
          );
          if (!m) return null;
          const stored = Buffer.alloc(m.storedSize);
          fs.readSync(vFd, stored, 0, stored.length, Number(m.offset));
          return recoverAndDecompressPayload(
            stored,
            m,
            vSess.key,
            oodleDllPath,
            oodleHelperExe,
            oodleTmpDir,
            derivePayloadKey,
            recoverPayload
          );
        };

        let sdbVerified = 'none';
        let arena45Verified = false;
        let arenaList45Verified = false;
        let char173ProfileVerified = false;
        let char173MapVerified = false;
        let char173CostumeVerified = false;
        let belt188SafeVerified = false;

        try {
          const sdbReadPath = resolveRefPath(path.join('animation', 'tools', 'sdb-read.js'));
          const sdbBuf = extractBaked('Sdb/ENG.sdb');
          if (sdbBuf && sdbReadPath) {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { readSdbRecordsAuto } = require(sdbReadPath);
            const sdbRes = readSdbRecordsAuto(sdbBuf) as { encoding: string; records: Array<{ id: number; text: string }> };
            const hasWm33 = sdbRes.records.some((r) => r.text === 'WRESTLEMANIA 33');
            const hasVince = sdbRes.records.some((r) => r.text === 'VINCE MCMAHON');
            const hasBelt = sdbRes.records.some((r) => /AEW US TITLE/i.test(r.text));
            sdbVerified = `${sdbRes.encoding}(total=${sdbRes.records.length},wm33=${hasWm33},vince=${hasVince},belt=${hasBelt})`;
          }

          const arenaToolPath = resolveRefPath(path.join('animation', 'tools', 'append_2k26_arena_entry.js'));
          const arenaBuf = extractBaked('Arena/ArenaData.jsfb');
          if (arenaBuf && arenaToolPath) {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { locateRecords, findById } = require(arenaToolPath);
            const b = jsfbLib.locateJsfb(arenaBuf)?.buffer || arenaBuf;
            arena45Verified = Boolean(findById(b, locateRecords(b), 45));
          }

          const alBuf = extractBaked('Arena/ArenaList_DefaultDisplayedArenas.jsfb');
          if (alBuf) {
            const b = jsfbLib.locateJsfb(alBuf)?.buffer || alBuf;
            const hdr = jsfbLib.readHeader(b);
            const v = jsfbLib.readVector(b, jsfbLib.followChain(b, hdr.root, [0]));
            for (const t of v.tables) {
              const r = jsfbLib.tableAt(b, t);
              const f0 = r ? jsfbLib.fieldByIndex(r, 0) : null;
              if (f0 && b.readUInt16LE(f0.at) === 45) {
                arenaList45Verified = true;
                break;
              }
            }
          }

          const cpToolPath = resolveRefPath(path.join('animation', 'tools', 'append-2k25-charprofiletable-entry.js'));
          const cpBuf = extractBaked('Roster/CharProfileTable.jsfb');
          if (cpBuf && cpToolPath) {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { locateRecords, findByCharId } = require(cpToolPath);
            const b = jsfbLib.locateJsfb(cpBuf)?.buffer || cpBuf;
            char173ProfileVerified = Boolean(findByCharId(b, locateRecords(b).vecInfo, 173));
          }

          const mapToolPath = resolveRefPath(path.join('animation', 'tools', 'append-2k26-character-mapping-entry.js'));
          const mapBuf = extractBaked('Characters/CharacterMapping.jsfb');
          if (mapBuf && mapToolPath) {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { readRows } = require(mapToolPath);
            const b = jsfbLib.locateJsfb(mapBuf)?.buffer || mapBuf;
            char173MapVerified = (readRows(b) as Array<{ wrestlerId: number }>).some((r) => r.wrestlerId === 173);
          }

          const costToolPath = resolveRefPath(path.join('animation', 'tools', 'append-2k26-costume-entry.js'));
          const costBuf = extractBaked('Characters/CostumesTable.jsfb');
          if (costBuf && costToolPath) {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { readRows } = require(costToolPath);
            const b = jsfbLib.locateJsfb(costBuf)?.buffer || costBuf;
            char173CostumeVerified = (readRows(b) as Array<{ wrestlerId: number }>).some((r) => r.wrestlerId === 173);
          }

          const belt188Names = vSess.files
            .filter((f: { name?: string }) => f.name && String(f.name).replace(/\\/g, '/').toLowerCase().startsWith('belts/188/'))
            .map((f: { name?: string }) => String(f.name).replace(/\\/g, '/').toLowerCase());
          const hasLegacyBeltFiles = belt188Names.some(
            (n: string) => n.endsWith('.mcd') || n.endsWith('.mtls') || n.endsWith('.cacd') || n.endsWith('.hkt') || n.endsWith('base_mask.dds')
          );
          belt188SafeVerified = belt188Names.length > 0 && !hasLegacyBeltFiles;
        } finally {
          fs.closeSync(vFd);
        }

        appendModTrafficLog(
          `[TRIBUTE_PIPELINE_VERIFIED] sdb=${sdbVerified} arena45={data:${arena45Verified},defaultList:${arenaList45Verified}} char173={profile:${char173ProfileVerified},mapping:${char173MapVerified},costume:${char173CostumeVerified}} belt188Safe=${belt188SafeVerified} totalFiles=${vSess.files.length}`
        );
        appendModTrafficLog(
          `[REFERENCE_TOOLS_VERIFIED] sdb=${sdbVerified} charMappingExists=${char173MapVerified} char173=${char173ProfileVerified && char173MapVerified && char173CostumeVerified} arena45=${arena45Verified && arenaList45Verified} belt188Safe=${belt188SafeVerified}`
        );
      } catch (verifyErr) {
        appendModTrafficLog(`[TRIBUTE_PIPELINE_VERIFY_WARN] ${(verifyErr as Error).message}`);
      }
    }

    return {
      jsfbFilesFound,
      jsfbTablesProcessed,
      jsfbEntriesUnlocked,
      overrideCakPath: bakeRes.outputPath,
      overrideCakBytes,
      verified: Boolean(bakeRes.verified),
      extractionErrors,
      warnings: bakeWarnings,
    };
  } finally {
    fs.rmSync(bakeTmpDir, { recursive: true, force: true });
    fs.rmSync(oodleTmpDir, { recursive: true, force: true });
  }
}

export function syncAuroraModManifest(modsDir: string, gameDir?: string | null): void {
  const manifestPath = path.join(modsDir, 'manifest.json');
  let cakOrder: string[] = [];
  let packageOrder: string[] = [];

  if (fs.existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as {
        cakOrder?: unknown;
        packageOrder?: unknown;
      };
      if (Array.isArray(parsed.cakOrder)) {
        cakOrder = parsed.cakOrder.filter(
          (x): x is string => typeof x === 'string' && x.toLowerCase().endsWith('.cak')
        );
      }
      if (Array.isArray(parsed.packageOrder)) {
        packageOrder = parsed.packageOrder.filter(
          (x): x is string =>
            typeof x === 'string' &&
            x.toLowerCase().startsWith('custom') &&
            x.toLowerCase().endsWith('.pck')
        );
      }
    } catch {
      cakOrder = [];
      packageOrder = [];
    }
  }

  if (!cakOrder.some((c) => c.toLowerCase() === 'mods_override.cak')) {
    cakOrder.unshift('mods_override.cak');
  }

  // Auto-register any Custom*.pck files in <gameDir>\sound\ for AuroraForge.CustomMusicLoader.ftrib
  const resolvedGameDir = gameDir || path.dirname(modsDir);
  const soundDir = path.join(resolvedGameDir, 'sound');
  if (fs.existsSync(soundDir)) {
    for (const entry of fs.readdirSync(soundDir)) {
      if (/^custom.*\.pck$/i.test(entry) && !packageOrder.some((p) => p.toLowerCase() === entry.toLowerCase())) {
        packageOrder.push(entry);
      }
    }
  }
  packageOrder = packageOrder.filter((p) => fs.existsSync(path.join(soundDir, p)));

  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ version: 1, cakOrder, packageOrder }, null, 2) + '\n',
    'utf-8'
  );
}

/**
 * One-Click "MAKE UNLOCKS PERMANENT" action:
 * 1. Triggers Universe Save Guard backup snapshot.
 * 2. Patches local save unlock bitfields (preserving Universe/CAW data).
 * 3. Extracts & patches real JSFB roster, Persona, Island & arena tables into mods_override.cak.
 * 4. Validates mods_override.cak > 100 KB and jsfbEntriesUnlocked > 0.
 * 5. Deploys the CAK VFS loader + DataCtrlLink.ini alongside mods_override.cak.
 */
export function makeAllUnlocksPermanent(
  discovery: SteamDiscoveryResult,
  unlockerConfig: UnlockerConfig
): PermanentUnlockResult {
  const backupRes = createSaveBackup(
    discovery.userdataSavePath,
    discovery.backupsPath,
    'pre-unlocker'
  );

  const saveResult = patchLocalSaveContainer(discovery.userdataSavePath);
  const bakeResult = bakePermanentRosterUnlocks(discovery, unlockerConfig);

  const signatures = loadSignatures(discovery.stagingPath);
  const loaderStatus = syncNativeUnlockerDeployment(discovery, unlockerConfig, signatures);

  // Strict validation: never report false success on an empty < 100 KB stub or 0 unlocked JSFB records
  const MIN_VALID_CAK_BYTES = 100 * 1024;
  if (bakeResult.jsfbEntriesUnlocked === 0 || bakeResult.overrideCakBytes < MIN_VALID_CAK_BYTES) {
    const errDetail =
      bakeResult.extractionErrors.length > 0
        ? bakeResult.extractionErrors[0]
        : `Found ${bakeResult.jsfbFilesFound} .jsfb file(s), unlocked ${bakeResult.jsfbEntriesUnlocked} entries; mods_override.cak is ${(bakeResult.overrideCakBytes / 1024).toFixed(1)} KB.`;
    return {
      ok: false,
      message: `Permanent unlock failed validation: ${errDetail}`,
      backupCreated: backupRes.ok,
      backupFileName: backupRes.data ? backupRes.data.fileName : null,
      saveFilesScanned: saveResult.scanned,
      saveFilesPatched: saveResult.patched,
      jsfbTablesProcessed: bakeResult.jsfbTablesProcessed,
      jsfbEntriesUnlocked: bakeResult.jsfbEntriesUnlocked,
      overrideCakPath: bakeResult.overrideCakPath,
      overrideCakVerified: bakeResult.verified,
      loaderDeployed: loaderStatus.deployedToGame,
    };
  }

  const auroraActive = isAuroraForgeActiveInGameDir(discovery.gameInstallPath);
  const cakeHookReady = isCakeHookActiveInGameDir(discovery.gameInstallPath);
  const summary = [
    `${bakeResult.jsfbEntriesUnlocked} JSFB entries unlocked across ${bakeResult.jsfbTablesProcessed} table(s)`,
    `mods\\mods_override.cak (${(bakeResult.overrideCakBytes / (1024 * 1024)).toFixed(2)} MB) + mods\\manifest.json written`,
    auroraActive
      ? 'Aurora Forge active (dinput8.dll + plugins\\AuroraForge.CAKModLoader.ftrib)'
      : cakeHookReady
      ? 'CakeHook active (dinput8.dll + Plugins\\cakehook.dlp)'
      : 'Import loader via "Import Loader DLL" to mount mods',
    saveResult.patched > 0 ? `${saveResult.patched} save file(s) patched` : null,
    backupRes.ok ? 'save backed up' : null,
  ]
    .filter(Boolean)
    .join(' • ');

  return {
    ok: true,
    message: `Permanent Unlocks Ready: ${summary}.`,
    backupCreated: backupRes.ok,
    backupFileName: backupRes.data ? backupRes.data.fileName : null,
    saveFilesScanned: saveResult.scanned,
    saveFilesPatched: saveResult.patched,
    jsfbTablesProcessed: bakeResult.jsfbTablesProcessed,
    jsfbEntriesUnlocked: bakeResult.jsfbEntriesUnlocked,
    overrideCakPath: bakeResult.overrideCakPath,
    overrideCakVerified: bakeResult.verified,
    loaderDeployed: loaderStatus.deployedToGame,
    warnings: bakeResult.warnings,
  };
}

/**
 * Extracts and decompresses a stock file (e.g. Movies/MovieDataTable.jsfb or
 * Audio/MusicList.jsfb) from the game's bakedfile*.cak archives.
 */
export function extractStockFileFromBakedCak(
  discovery: SteamDiscoveryResult,
  targetRelPath: string,
  options?: { raw?: boolean }
): Buffer | null {
  const res = extractStockEntryFromBakedCak(discovery, targetRelPath, options);
  return res ? res.buffer : null;
}

export function extractStockEntryFromBakedCak(
  discovery: SteamDiscoveryResult,
  targetRelPath: string,
  options?: { raw?: boolean }
): { buffer: Buffer; archiveKey: number; offset: number; storedSize: number } | null {
  const gameDir = discovery.gameInstallPath;
  if (!gameDir || !fs.existsSync(gameDir)) return null;

  const cakReaderPath = resolveRefPath(path.join('cak-foundry', 'electron', 'cak-reader.js'));
  const repackagerPath = resolveRefPath(path.join('cak-foundry', 'electron', 'archive-repackager.js'));
  if (!cakReaderPath || !repackagerPath) return null;

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { openArchive, buildNativeDictionary } = require(cakReaderPath);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { derivePayloadKey, recoverPayload } = require(repackagerPath);

  const cakFiles = fs
    .readdirSync(gameDir)
    .filter((f) => /^bakedfile\d+\.cak$/i.test(f))
    .sort((a, b) => Number(a.match(/(\d+)/)?.[1] ?? 0) - Number(b.match(/(\d+)/)?.[1] ?? 0))
    .map((f) => path.join(gameDir, f));

  if (cakFiles.length === 0) return null;

  const dictionary = buildNativeDictionary(cakFiles);
  const oodleDllPath = resolveOodleDllPath(gameDir);
  const oodleHelperExe = resolveOodleHelperExe();
  const oodleTmpDir = path.join(discovery.stagingPath, '_oodle_extract_tmp');
  const needle = targetRelPath.replace(/\\/g, '/').toLowerCase();

  let matched: { buffer: Buffer; archiveKey: number; offset: number; storedSize: number } | null = null;
  for (const archivePath of cakFiles) {
    let session;
    try {
      session = openArchive(archivePath, dictionary);
    } catch {
      continue;
    }
    const fd = fs.openSync(archivePath, 'r');
    try {
      for (const file of session.files) {
        if (!file.extractable || !file.name) continue;
        const rel = String(file.name).replace(/\\/g, '/').toLowerCase();
        if (rel !== needle) continue;
        const stored = Buffer.alloc(file.storedSize);
        fs.readSync(fd, stored, 0, stored.length, Number(file.offset));
        const buffer = options?.raw
          ? stored
          : recoverAndDecompressPayload(
              stored,
              file,
              session.key,
              oodleDllPath,
              oodleHelperExe,
              oodleTmpDir,
              derivePayloadKey,
              recoverPayload
            );
        matched = {
          buffer,
          archiveKey: session.key,
          offset: Number(file.offset),
          storedSize: file.storedSize,
        };
      }
    } finally {
      fs.closeSync(fd);
    }
  }
  return matched;
}
