import { execFile } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import { nativeImage } from 'electron';
import { SteamDiscoveryResult } from '../types';
import {
  recoverAndDecompressPayload,
  resolveOodleDllPath,
  resolveOodleHelperExe,
} from './oodleHelper';
import { extractStockEntryFromBakedCak, syncAuroraModManifest } from './permanentUnlocker';

const execFileAsync = promisify(execFile);

export type CreationLogoTarget = 'wwe-designs' | 'superstar-logos' | 'arena-logos';

export interface CreationLogoEntry {
  id: string;
  target: CreationLogoTarget;
  tableRel: string;
  logoId: number;
  label: string;
  vfsFolder: string;
  colorDdsRel: string;
  thumbDdsRel: string;
  folderHashHex: string;
  width: number;
  height: number;
  createdAt: string;
}

const TARGET_MAP: Record<CreationLogoTarget, { tableRel: string; baseFolder: string; title: string }> = {
  'wwe-designs': {
    tableRel: 'Logo/WWEDesigns.jsfb',
    baseFolder: 'Logo/COMMON/LGC0_Logo_WWE',
    title: 'WWE Designs',
  },
  'superstar-logos': {
    tableRel: 'Logo/SuperstarLogos.jsfb',
    baseFolder: 'Logo/COMMON/LGC7_Logo_Superstars',
    title: 'Superstar Logos',
  },
  'arena-logos': {
    tableRel: 'Logo/ArenaLogos.jsfb',
    baseFolder: 'Logo/COMMON/LGC6_Logo_Arena',
    title: 'Arena Logos',
  },
};

import { getLogsDir, resolveBundledBinary } from './appPaths';
import { resolveVendorAsset } from './vendorPaths';

function appendLog(line: string): void {
  try {
    const logDir = getLogsDir();
    fs.appendFileSync(
      path.join(logDir, 'emulator_traffic.log'),
      `[${new Date().toISOString()}] ${line}\n`,
      'utf-8'
    );
  } catch {
    // Non-fatal
  }
}

function resolveRefPath(relPath: string): string | null {
  if (relPath === 'texconv.exe') return resolveBundledBinary('texconv.exe');
  return resolveVendorAsset(relPath);
}

function getLogoRegistryPath(stagingPath: string): string {
  return path.join(stagingPath, 'creation_logos_manifest.json');
}

export function listInjectedCreationLogos(stagingPath: string): CreationLogoEntry[] {
  const regPath = getLogoRegistryPath(stagingPath);
  if (!fs.existsSync(regPath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(regPath, 'utf-8'));
    return Array.isArray(parsed) ? (parsed as CreationLogoEntry[]) : [];
  } catch {
    return [];
  }
}

function saveInjectedCreationLogos(stagingPath: string, entries: CreationLogoEntry[]): void {
  const regPath = getLogoRegistryPath(stagingPath);
  fs.mkdirSync(path.dirname(regPath), { recursive: true });
  fs.writeFileSync(regPath, JSON.stringify(entries, null, 2), 'utf-8');
}

/**
 * Clones row 0 of Logo/WWEDesigns.jsfb, Logo/SuperstarLogos.jsfb, or Logo/ArenaLogos.jsfb
 * and appends a new custom logo row using jsfb-append-lib single-point vector-end insertion.
 */
function appendLogoRowToJsfb(
  srcBuf: Buffer,
  jsfbLib: {
    readHeader: (buf: Buffer) => { root: number };
    followChain: (buf: Buffer, table: number, path: number[]) => number;
    readVector: (buf: Buffer, vecOff: number) => {
      at: number;
      count: number;
      slotsOff: number;
      tables: Array<number | null>;
    };
    tableAt: (
      buf: Buffer,
      off: number
    ) => {
      table: number;
      vtable: number;
      vsize: number;
      osize: number;
      fields: Array<{ field: number; rel: number; at: number; size: number }>;
    } | null;
    fieldByIndex: (
      table: NonNullable<ReturnType<typeof jsfbLib.tableAt>>,
      index: number
    ) => { field: number; rel: number; at: number; size: number } | null;
    collectSlots: (buf: Buffer, vecInfo: unknown) => unknown[];
    collectRootSoff: (buf: Buffer, root: number) => unknown[];
    collectSoffs: (buf: Buffer, tables: Array<number | null>) => unknown[];
    spliceAppendAt: (
      buf: Buffer,
      vecInfo: unknown,
      chunkBytes: number,
      refs: unknown[]
    ) => { buffer: Buffer; insertAt: number; delta: number; chunkPos: number; newSlotPos: number };
    verifyRefs: (before: Buffer, after: Buffer, refs: unknown[], insertAt: number, delta: number) => number;
  },
  params: {
    logoId: number;
    label: string;
    folderHash: bigint;
    colorTexHash: bigint;
    thumbTexHash: bigint;
    maskTexHash: bigint;
    blurTexHash: bigint;
    mskHash: bigint;
  }
): { buffer: Buffer; verifiedRefs: number } {
  const hdr = jsfbLib.readHeader(srcBuf);
  const vecOff = jsfbLib.followChain(srcBuf, hdr.root, [0]);
  const vecInfo = jsfbLib.readVector(srcBuf, vecOff);
  const tplOff = vecInfo.tables.find((t) => t !== null);
  if (tplOff === undefined || tplOff === null) {
    throw new Error('Logo JSFB table contains no template rows.');
  }
  const tpl = jsfbLib.tableAt(srcBuf, tplOff);
  if (!tpl) {
    throw new Error('Could not resolve template row in Logo JSFB.');
  }

  // Locate full f5 u64 vector (4 + count * 8 bytes, e.g. 4 + 13*8 = 108 bytes) & f7 empty table
  const f5Tpl = jsfbLib.fieldByIndex(tpl, 5);
  const f5SrcTarget = f5Tpl && f5Tpl.size === 4 ? f5Tpl.at + srcBuf.readUInt32LE(f5Tpl.at) : null;
  const f5Count = f5SrcTarget && f5SrcTarget + 4 <= srcBuf.length ? srcBuf.readUInt32LE(f5SrcTarget) : 0;
  const f5BlockBytes =
    f5SrcTarget && f5Count > 0 && f5Count <= 64 && f5SrcTarget + 4 + f5Count * 8 <= srcBuf.length
      ? 4 + f5Count * 8
      : 0;

  const f7Tpl = jsfbLib.fieldByIndex(tpl, 7);
  const f7SrcTarget = f7Tpl && f7Tpl.size === 4 ? f7Tpl.at + srcBuf.readUInt32LE(f7Tpl.at) : null;
  const f7Resolved = f7SrcTarget ? jsfbLib.tableAt(srcBuf, f7SrcTarget) : null;

  const labelBytes = Buffer.from(params.label, 'utf8');
  const labelBlockLen = Math.ceil((4 + labelBytes.length + 1) / 4) * 4;
  const f7BlockLen = f7Resolved ? Math.ceil((f7Resolved.vsize + f7Resolved.osize) / 4) * 4 : 0;
  const rowBytes = Math.ceil(tpl.osize / 4) * 4;
  const totalChunkBytes = rowBytes + labelBlockLen + f7BlockLen + f5BlockBytes;

  const refs = [
    ...jsfbLib.collectSlots(srcBuf, vecInfo),
    ...jsfbLib.collectRootSoff(srcBuf, hdr.root),
    ...jsfbLib.collectSoffs(srcBuf, vecInfo.tables),
  ];

  const spliced = jsfbLib.spliceAppendAt(srcBuf, vecInfo, totalChunkBytes, refs);
  const out = spliced.buffer;
  const shift = (p: number): number => p + (p >= spliced.insertAt ? spliced.delta : 0);

  const rowPos = spliced.chunkPos;
  srcBuf.subarray(tpl.table, tpl.table + tpl.osize).copy(out, rowPos);
  out.writeInt32LE(rowPos - shift(tpl.vtable), rowPos);

  const f0 = jsfbLib.fieldByIndex(tpl, 0);
  if (f0 && f0.size >= 4) {
    out.writeUInt32LE(params.logoId >>> 0, rowPos + f0.rel);
  }
  const f2 = jsfbLib.fieldByIndex(tpl, 2);
  if (f2 && f2.size >= 1) {
    out.writeUInt8(0, rowPos + f2.rel);
  }
  const f3 = jsfbLib.fieldByIndex(tpl, 3);
  if (f3 && f3.size >= 8) {
    out.writeBigUInt64LE(params.folderHash, rowPos + f3.rel);
  }
  const f6 = jsfbLib.fieldByIndex(tpl, 6);
  if (f6 && f6.size >= 8) {
    out.writeBigUInt64LE(params.mskHash, rowPos + f6.rel);
  }

  let cursor = rowPos + rowBytes;

  // Write label UTF-8 string
  const f1 = jsfbLib.fieldByIndex(tpl, 1);
  if (f1 && f1.size === 4) {
    out.writeUInt32LE(labelBytes.length, cursor);
    labelBytes.copy(out, cursor + 4);
    out[cursor + 4 + labelBytes.length] = 0;
    out.writeUInt32LE(cursor - (rowPos + f1.rel), rowPos + f1.rel);
    cursor += labelBlockLen;
  }

  // Write cloned f7 empty table if present
  if (f7Tpl && f7Resolved) {
    const vtPos = cursor;
    srcBuf.subarray(f7Resolved.vtable, f7Resolved.vtable + f7Resolved.vsize).copy(out, vtPos);
    const tblPos = vtPos + f7Resolved.vsize;
    srcBuf.subarray(f7Resolved.table, f7Resolved.table + f7Resolved.osize).copy(out, tblPos);
    out.writeInt32LE(tblPos - vtPos, tblPos);
    out.writeUInt32LE(tblPos - (rowPos + f7Tpl.rel), rowPos + f7Tpl.rel);
    cursor += f7BlockLen;
  }

  // Write cloned f5 13-element u64 vector:
  // [0]@+4 = design_color.tex, [2]@+20 = design_thum.tex, [3]@+28 = design_mask.tex, [5]@+44 = design_blur.tex
  if (f5Tpl && f5SrcTarget && f5BlockBytes >= 52) {
    srcBuf.subarray(f5SrcTarget, f5SrcTarget + f5BlockBytes).copy(out, cursor);
    out.writeBigUInt64LE(params.colorTexHash, cursor + 4);
    out.writeBigUInt64LE(params.thumbTexHash, cursor + 20);
    out.writeBigUInt64LE(params.maskTexHash, cursor + 28);
    out.writeBigUInt64LE(params.blurTexHash, cursor + 44);
    out.writeUInt32LE(cursor - (rowPos + f5Tpl.rel), rowPos + f5Tpl.rel);
  }

  // Link new vector slot -> new row
  out.writeUInt32LE(rowPos - spliced.newSlotPos, spliced.newSlotPos);
  const verifiedRefs = jsfbLib.verifyRefs(srcBuf, out, refs, spliced.insertAt, spliced.delta);
  return { buffer: out, verifiedRefs };
}

function getNextLogoId(srcBuf: Buffer, jsfbLib: {
  readHeader: (buf: Buffer) => { root: number };
  followChain: (buf: Buffer, table: number, path: number[]) => number;
  readVector: (buf: Buffer, vecOff: number) => { count: number; tables: Array<number | null> };
  tableAt: (buf: Buffer, off: number) => { fields: Array<{ field: number; at: number; size: number }> } | null;
  fieldByIndex: (table: NonNullable<ReturnType<typeof jsfbLib.tableAt>>, index: number) => { at: number; size: number } | null;
}): number {
  const hdr = jsfbLib.readHeader(srcBuf);
  const vec = jsfbLib.readVector(srcBuf, jsfbLib.followChain(srcBuf, hdr.root, [0]));
  const used = new Set<number>();
  for (const t of vec.tables) {
    if (t === null) continue;
    const r = jsfbLib.tableAt(srcBuf, t);
    const f0 = r ? jsfbLib.fieldByIndex(r, 0) : null;
    if (f0 && f0.size >= 4) used.add(srcBuf.readUInt32LE(f0.at) >>> 0);
  }
  let candidate = 50000;
  while (used.has(candidate)) candidate++;
  return candidate;
}

async function convertToDds(
  texconvPath: string,
  sourcePath: string,
  outDdsPath: string,
  width: number,
  height: number,
  ddsFormat: 'BC7_UNORM' | 'BC3_UNORM' | 'BC3_UNORM_SRGB' | 'BC1_UNORM',
  tmpDir: string
): Promise<void> {
  const jobDir = path.join(tmpDir, `_tex_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  fs.mkdirSync(jobDir, { recursive: true });
  try {
    const ext = path.extname(sourcePath).toLowerCase() || '.png';
    let stagedIn = path.join(jobDir, `input${ext}`);
    let paddedWithAlpha = false;
    if (ext !== '.dds') {
      try {
        const srcImg = nativeImage.createFromPath(sourcePath);
        if (!srcImg.isEmpty()) {
          const { width: srcW, height: srcH } = srcImg.getSize();
          if (srcW > 0 && srcH > 0) {
            const scale = Math.min(width / srcW, height / srcH);
            const fitW = Math.max(1, Math.min(width, Math.round(srcW * scale)));
            const fitH = Math.max(1, Math.min(height, Math.round(srcH * scale)));
            const resized = srcImg.resize({ width: fitW, height: fitH, quality: 'best' });
            const srcBmp = resized.toBitmap();
            const canvas = Buffer.alloc(width * height * 4, 0);
            const offsetX = Math.floor((width - fitW) / 2);
            const offsetY = Math.floor((height - fitH) / 2);
            for (let y = 0; y < fitH; y++) {
              const srcStart = y * fitW * 4;
              const dstStart = ((offsetY + y) * width + offsetX) * 4;
              srcBmp.copy(canvas, dstStart, srcStart, srcStart + fitW * 4);
            }
            const paddedImg = nativeImage.createFromBitmap(canvas, { width, height });
            stagedIn = path.join(jobDir, 'input.png');
            fs.writeFileSync(stagedIn, paddedImg.toPNG());
            paddedWithAlpha = true;
          }
        }
      } catch {
        // Fallback to direct texconv conversion
      }
    }
    if (!paddedWithAlpha) {
      fs.copyFileSync(sourcePath, stagedIn);
    }
    await execFileAsync(
      texconvPath,
      ['-f', ddsFormat, '-w', String(width), '-h', String(height), '-m', '1', '-y', '-o', jobDir, stagedIn],
      { windowsHide: true }
    );
    const produced = path.join(jobDir, 'input.dds');
    if (!fs.existsSync(produced)) throw new Error('texconv.exe failed to produce DDS.');
    fs.mkdirSync(path.dirname(outDdsPath), { recursive: true });
    fs.copyFileSync(produced, outDdsPath);
  } finally {
    fs.rmSync(jobDir, { recursive: true, force: true });
  }
}

export function unpackOverrideIntoDir(
  discovery: SteamDiscoveryResult,
  overrideCakPath: string,
  destDir: string,
  oodleTmpDir: string
): Array<{ relativePath: string; fileHash: string; folderHash?: string }> {
  const cakReaderPath = resolveRefPath(path.join('cak-foundry', 'electron', 'cak-reader.js'));
  const repackagerPath = resolveRefPath(path.join('cak-foundry', 'electron', 'archive-repackager.js'));
  if (!cakReaderPath || !repackagerPath) throw new Error('CAK reference modules missing.');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { openArchive, buildNativeDictionary } = require(cakReaderPath);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { derivePayloadKey, recoverPayload } = require(repackagerPath);

  const gameDir = discovery.gameInstallPath;
  const stockCaks =
    gameDir && fs.existsSync(gameDir)
      ? fs
          .readdirSync(gameDir)
          .filter((f) => /^bakedfile\d+\.cak$/i.test(f))
          .map((f) => path.join(gameDir, f))
      : [];
  const dict = buildNativeDictionary([...stockCaks, overrideCakPath]);
  const sess = openArchive(overrideCakPath, dict);
  const oodleDllPath = resolveOodleDllPath(gameDir);
  const oodleHelperExe = resolveOodleHelperExe();
  const manifestEntries: Array<{ relativePath: string; fileHash: string; folderHash?: string }> = [];

  const fd = fs.openSync(overrideCakPath, 'r');
  try {
    for (const f of sess.files) {
      if (!f.extractable || !f.name) continue;
      const rel = String(f.name).replace(/\\/g, '/');
      const stored = Buffer.alloc(f.storedSize);
      fs.readSync(fd, stored, 0, stored.length, Number(f.offset));
      const plain = recoverAndDecompressPayload(
        stored,
        f,
        sess.key,
        oodleDllPath,
        oodleHelperExe,
        oodleTmpDir,
        derivePayloadKey,
        recoverPayload
      );
      const outPath = path.join(destDir, rel);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, plain);
      manifestEntries.push({
        relativePath: rel,
        fileHash: f.hash,
        ...(f.folderHash ? { folderHash: f.folderHash } : {}),
      });
    }
  } finally {
    fs.closeSync(fd);
  }
  return manifestEntries;
}

export async function injectCreationSuiteLogo(
  discovery: SteamDiscoveryResult,
  payload: {
    sourcePath: string;
    label: string;
    target: CreationLogoTarget;
    size: 512 | 1024;
  }
): Promise<{ ok: boolean; message: string; entry?: CreationLogoEntry; logos: CreationLogoEntry[] }> {
  const gameDir = discovery.gameInstallPath;
  if (!gameDir || !fs.existsSync(gameDir)) {
    return {
      ok: false,
      message: 'WWE 2K26 game folder not found.',
      logos: listInjectedCreationLogos(discovery.stagingPath),
    };
  }
  if (!payload.sourcePath || !fs.existsSync(payload.sourcePath)) {
    return {
      ok: false,
      message: 'Selected image file does not exist.',
      logos: listInjectedCreationLogos(discovery.stagingPath),
    };
  }

  const texconvPath = resolveRefPath('texconv.exe');
  const jsfbLibPath = resolveRefPath(path.join('animation', 'tools', 'jsfb-append-lib.js'));
  const tdbToolPath = resolveRefPath(path.join('animation', 'tools', 'texture-2k26.js'));
  const csaIdPath = resolveRefPath(path.join('animation', 'tools', 'csa-2k26-id.js'));
  const repackagerPath = resolveRefPath(path.join('cak-foundry', 'electron', 'archive-repackager.js'));

  if (!texconvPath || !jsfbLibPath || !tdbToolPath || !csaIdPath || !repackagerPath) {
    return {
      ok: false,
      message: 'Required Aurora Forge reference tools were not found.',
      logos: listInjectedCreationLogos(discovery.stagingPath),
    };
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const jsfbLib = require(jsfbLibPath);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { convertDds, mergeTextureRecords } = require(tdbToolPath);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { fnv1a64Utf8 } = require(csaIdPath);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { buildCak } = require(repackagerPath);

  const outputDir = path.join(gameDir, 'mods');
  const overrideCakPath = path.join(outputDir, 'mods_override.cak');
  const workDir = path.join(discovery.stagingPath, '_logo_bake_tmp');
  const oodleTmpDir = path.join(discovery.stagingPath, '_logo_oodle_tmp');
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(oodleTmpDir, { recursive: true });

  try {
    let manifestEntries: Array<{ relativePath: string; fileHash: string; folderHash?: string }> = [];
    if (fs.existsSync(overrideCakPath)) {
      manifestEntries = unpackOverrideIntoDir(discovery, overrideCakPath, workDir, oodleTmpDir);
    }

    const cfg = TARGET_MAP[payload.target];
    const tableDest = path.join(workDir, cfg.tableRel);
    if (!fs.existsSync(tableDest)) {
      const stockTable = extractStockEntryFromBakedCak(discovery, cfg.tableRel);
      if (!stockTable) {
        return {
          ok: false,
          message: `Could not extract ${cfg.tableRel} from stock bakedfile*.cak.`,
          logos: listInjectedCreationLogos(discovery.stagingPath),
        };
      }
      fs.mkdirSync(path.dirname(tableDest), { recursive: true });
      fs.writeFileSync(tableDest, stockTable.buffer);
    }

    const tblBuf = jsfbLib.locateJsfb(fs.readFileSync(tableDest))?.buffer || fs.readFileSync(tableDest);
    const logoId = getNextLogoId(tblBuf, jsfbLib);
    const vfsFolder = `${cfg.baseFolder}/${logoId}`;
    const colorDdsRel = `${vfsFolder}/Textures/design_color.dds`;
    const thumbDdsRel = `${vfsFolder}/design_thum.dds`;
    const maskDdsRel = `${vfsFolder}/Textures/design_mask.dds`;
    const blurDdsRel = `${vfsFolder}/Textures/design_blur.dds`;
    const mskRel = `${vfsFolder}/Textures/design.mskinfo`;

    const targetW = payload.target === 'arena-logos' ? 1024 : payload.size;
    const targetH = payload.target === 'arena-logos' ? 512 : payload.size;

    await convertToDds(
      texconvPath,
      payload.sourcePath,
      path.join(workDir, colorDdsRel),
      targetW,
      targetH,
      'BC3_UNORM_SRGB',
      workDir
    );
    await convertToDds(
      texconvPath,
      payload.sourcePath,
      path.join(workDir, thumbDdsRel),
      256,
      256,
      'BC3_UNORM',
      workDir
    );
    await convertToDds(
      texconvPath,
      payload.sourcePath,
      path.join(workDir, maskDdsRel),
      targetW,
      targetH,
      'BC3_UNORM_SRGB',
      workDir
    );
    await convertToDds(
      texconvPath,
      payload.sourcePath,
      path.join(workDir, blurDdsRel),
      targetW,
      targetH,
      'BC1_UNORM',
      workDir
    );

    const stockMsk = extractStockEntryFromBakedCak(discovery, 'Logo/COMMON/LGC0_Logo_WWE/00002/Textures/design.mskinfo');
    if (stockMsk) {
      const mskDest = path.join(workDir, mskRel);
      fs.mkdirSync(path.dirname(mskDest), { recursive: true });
      fs.writeFileSync(mskDest, stockMsk.buffer);
    }

    // Register color, thumb, mask, and blur in _textures.tdb
    const colorTexRel = colorDdsRel.slice(0, -4) + '.tex';
    const thumbTexRel = thumbDdsRel.slice(0, -4) + '.tex';
    const maskTexRel = maskDdsRel.slice(0, -4) + '.tex';
    const blurTexRel = blurDdsRel.slice(0, -4) + '.tex';
    const colorConv = convertDds(fs.readFileSync(path.join(workDir, colorDdsRel)), colorTexRel) as { record: Buffer; info: { width: number; height: number; format: string } };
    const thumbConv = convertDds(fs.readFileSync(path.join(workDir, thumbDdsRel)), thumbTexRel) as { record: Buffer; info: { width: number; height: number; format: string } };
    const maskConv = convertDds(fs.readFileSync(path.join(workDir, maskDdsRel)), maskTexRel) as { record: Buffer };
    const blurConv = convertDds(fs.readFileSync(path.join(workDir, blurDdsRel)), blurTexRel) as { record: Buffer };
    const tdbPath = path.join(workDir, '_textures.tdb');
    let existingTdb = fs.existsSync(tdbPath) ? fs.readFileSync(tdbPath) : null;
    const newRecords = [colorConv.record, thumbConv.record, maskConv.record, blurConv.record];
    if (existingTdb && existingTdb.length >= 16) {
      const newKeys = new Set(newRecords.map((r) => r.readBigUInt64LE(0).toString()));
      const oldCount = existingTdb.readUInt32LE(8);
      const kept: Buffer[] = [];
      for (let i = 0; i < oldCount; i++) {
        const row = existingTdb.subarray(16 + i * 56, 72 + i * 56);
        if (!newKeys.has(row.readBigUInt64LE(0).toString())) kept.push(row);
      }
      const hdrT = Buffer.from(existingTdb.subarray(0, 16));
      hdrT.writeUInt32LE(kept.length, 8);
      existingTdb = Buffer.concat([hdrT, ...kept, existingTdb.subarray(16 + oldCount * 56)]);
    }
    fs.writeFileSync(tdbPath, mergeTextureRecords(existingTdb, newRecords));

    // Append new row to target Logo JSFB table
    const folderHash = fnv1a64Utf8(vfsFolder.toLowerCase()) as bigint;
    const colorTexHash = fnv1a64Utf8(colorTexRel.toLowerCase()) as bigint;
    const thumbTexHash = fnv1a64Utf8(thumbTexRel.toLowerCase()) as bigint;
    const maskTexHash = fnv1a64Utf8(maskTexRel.toLowerCase()) as bigint;
    const blurTexHash = fnv1a64Utf8(blurTexRel.toLowerCase()) as bigint;
    const mskHash = fnv1a64Utf8(mskRel.toLowerCase()) as bigint;

    const cleanLabel = (payload.label || path.basename(payload.sourcePath, path.extname(payload.sourcePath)))
      .trim()
      .slice(0, 64) || `CUSTOM LOGO ${logoId}`;

    const { buffer: nextTblBuf, verifiedRefs } = appendLogoRowToJsfb(tblBuf, jsfbLib, {
      logoId,
      label: cleanLabel,
      folderHash,
      colorTexHash,
      thumbTexHash,
      maskTexHash,
      blurTexHash,
      mskHash,
    });
    fs.writeFileSync(tableDest, nextTblBuf);
    appendLog(
      `[CREATION_LOGO_VERIFY] table=${cfg.tableRel} logoId=${logoId} label="${cleanLabel}" color={${colorConv.info.width}x${colorConv.info.height},${colorConv.info.format}} thumb={${thumbConv.info.width}x${thumbConv.info.height},${thumbConv.info.format}} f5Offsets=[+4,+20,+28,+44] verifyRefs=${verifiedRefs}`
    );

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
    syncAuroraModManifest(outputDir, gameDir);

    const entry: CreationLogoEntry = {
      id: `${payload.target}_${logoId}`,
      target: payload.target,
      tableRel: cfg.tableRel,
      logoId,
      label: cleanLabel,
      vfsFolder,
      colorDdsRel,
      thumbDdsRel,
      folderHashHex: folderHash.toString(16).padStart(16, '0'),
      width: targetW,
      height: targetH,
      createdAt: new Date().toISOString(),
    };
    const logos = [...listInjectedCreationLogos(discovery.stagingPath), entry];
    saveInjectedCreationLogos(discovery.stagingPath, logos);

    appendLog(
      `[CREATION_LOGO_INJECT] table=${cfg.tableRel} logoId=${logoId} label="${cleanLabel}" vfs="${vfsFolder}" hash=0x${entry.folderHashHex} verifyRefs=${verifiedRefs}`
    );

    return {
      ok: true,
      message: `Injected "${cleanLabel}" (ID #${logoId}) into ${cfg.title} (${cfg.tableRel}) inside mods_override.cak.`,
      entry,
      logos,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Creation Suite Logo injection failed: ${(err as Error).message}`,
      logos: listInjectedCreationLogos(discovery.stagingPath),
    };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.rmSync(oodleTmpDir, { recursive: true, force: true });
  }
}

export async function removeInjectedCreationLogo(
  discovery: SteamDiscoveryResult,
  entryId: string
): Promise<{ ok: boolean; message: string; logos: CreationLogoEntry[] }> {
  const logos = listInjectedCreationLogos(discovery.stagingPath);
  const target = logos.find((l) => l.id === entryId);
  if (!target) {
    return { ok: false, message: 'Logo entry not found.', logos };
  }

  const gameDir = discovery.gameInstallPath;
  const repackagerPath = resolveRefPath(path.join('cak-foundry', 'electron', 'archive-repackager.js'));
  if (!gameDir || !repackagerPath) {
    return { ok: false, message: 'Game directory or repackager unavailable.', logos };
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { buildCak } = require(repackagerPath);
  const outputDir = path.join(gameDir, 'mods');
  const overrideCakPath = path.join(outputDir, 'mods_override.cak');
  const workDir = path.join(discovery.stagingPath, '_logo_rm_tmp');
  const oodleTmpDir = path.join(discovery.stagingPath, '_logo_rm_oodle_tmp');
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(oodleTmpDir, { recursive: true });

  try {
    if (fs.existsSync(overrideCakPath)) {
      const manifestEntries = unpackOverrideIntoDir(discovery, overrideCakPath, workDir, oodleTmpDir);
      const rmDir = path.join(workDir, target.vfsFolder);
      if (fs.existsSync(rmDir)) fs.rmSync(rmDir, { recursive: true, force: true });

      const remaining = manifestEntries.filter(
        (m) => !m.relativePath.toLowerCase().startsWith(`${target.vfsFolder.toLowerCase()}/`)
      );
      if (remaining.length > 0) {
        fs.writeFileSync(
          path.join(workDir, '.aurora-cak-manifest.json'),
          JSON.stringify({ schema: 'aurora-forge-cak-extraction-manifest/v1', entries: remaining }, null, 2),
          'utf-8'
        );
      }

      // Restore stock table if no other custom logos remain for this target
      const nextLogos = logos.filter((l) => l.id !== entryId);
      if (!nextLogos.some((l) => l.tableRel === target.tableRel)) {
        const stockTbl = extractStockEntryFromBakedCak(discovery, target.tableRel);
        if (stockTbl) {
          fs.writeFileSync(path.join(workDir, target.tableRel), stockTbl.buffer);
        }
      }

      const templateArchivePath = path.join(gameDir, 'bakedfile02.cak');
      buildCak(workDir, overrideCakPath, {
        templateArchivePath: fs.existsSync(templateArchivePath) ? templateArchivePath : undefined,
      });
      syncAuroraModManifest(outputDir, gameDir);
      saveInjectedCreationLogos(discovery.stagingPath, nextLogos);
      appendLog(`[CREATION_LOGO_REMOVE] table=${target.tableRel} logoId=${target.logoId} label="${target.label}"`);
      return { ok: true, message: `Removed "${target.label}" (#${target.logoId}) from mods_override.cak.`, logos: nextLogos };
    }
    const nextLogos = logos.filter((l) => l.id !== entryId);
    saveInjectedCreationLogos(discovery.stagingPath, nextLogos);
    return { ok: true, message: `Removed "${target.label}" from logo list.`, logos: nextLogos };
  } catch (err) {
    return { ok: false, message: `Remove failed: ${(err as Error).message}`, logos };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.rmSync(oodleTmpDir, { recursive: true, force: true });
  }
}
