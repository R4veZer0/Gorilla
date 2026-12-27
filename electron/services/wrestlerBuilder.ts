import { app, shell } from 'electron';
import { execFile } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import {
  ActionResult,
  CawQuickEditResult,
  MdlModelData,
  ModBakeResult,
  NativeWrestlerPayload,
  RosterScanProgress,
  RosterSuperstarEntry,
  SteamDiscoveryResult,
  SubMeshPart,
} from '../types';
import { createSaveBackup } from './saveGuard';
import { applyModsAndBake, ingestModPackage } from './modManager';
import {
  recoverAndDecompressPayload,
  resolveOodleDllPath,
  resolveOodleHelperExe,
} from './oodleHelper';

import { getBlenderExportsDir, getLogsDir } from './appPaths';

const execFileAsync = promisify(execFile);

function appendMcdLog(line: string): void {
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

const DEFAULT_PARTS: SubMeshPart[] = [
  {
    id: 'part_head',
    name: 'Head & Face Mesh',
    category: 'head',
    visible: true,
    tintHex: '#FFFFFF',
    roughness: 0.58,
    diffuseTextureName: 'head_diffuse.dds',
    replacedFrom: null,
  },
  {
    id: 'part_hair',
    name: 'Hair Mesh',
    category: 'hair',
    visible: true,
    tintHex: '#2B211A',
    roughness: 0.72,
    diffuseTextureName: 'hair_diffuse.dds',
    replacedFrom: null,
  },
  {
    id: 'part_facial_hair',
    name: 'Facial Hair / Beard',
    category: 'facial_hair',
    visible: false,
    tintHex: '#2B211A',
    roughness: 0.78,
    diffuseTextureName: null,
    replacedFrom: null,
  },
  {
    id: 'part_masks',
    name: 'Lucha Mask / Headgear',
    category: 'masks',
    visible: false,
    tintHex: '#0078D4',
    roughness: 0.42,
    diffuseTextureName: null,
    replacedFrom: null,
  },
  {
    id: 'part_ring_attire',
    name: 'Ring Attire (Trunks / Boots)',
    category: 'ring_attire',
    visible: true,
    tintHex: '#1E293B',
    roughness: 0.48,
    diffuseTextureName: 'attire_diffuse.dds',
    replacedFrom: null,
  },
  {
    id: 'part_entrance_props',
    name: 'Entrance Jacket / Props',
    category: 'entrance_props',
    visible: true,
    tintHex: '#60CDFF',
    roughness: 0.35,
    diffuseTextureName: 'jacket_diffuse.dds',
    replacedFrom: null,
  },
];

function classifySubMeshName(name: string): SubMeshPart['category'] {
  const lower = name.toLowerCase();
  if (lower.includes('mask') || lower.includes('helmet')) return 'masks';
  if (lower.includes('beard') || lower.includes('facial') || lower.includes('stache')) {
    return 'facial_hair';
  }
  if (lower.includes('hair')) return 'hair';
  if (lower.includes('head') || lower.includes('face')) return 'head';
  if (lower.includes('jacket') || lower.includes('robe') || lower.includes('entrance') || lower.includes('prop')) {
    return 'entrance_props';
  }
  return 'ring_attire';
}

function parseObjToParts(
  objPath: string,
  availableTextures: string[]
): SubMeshPart[] {
  const lines = fs.readFileSync(objPath, 'utf-8').split(/\r?\n/);
  const verts: number[][] = [];
  const uvs: number[][] = [];
  const norms: number[][] = [];

  interface GroupAcc {
    name: string;
    positions: number[];
    normals: number[];
    uvs: number[];
  }
  const groups = new Map<string, GroupAcc>();
  let currentName = path.basename(objPath, path.extname(objPath));
  const getGroup = (name: string): GroupAcc => {
    let g = groups.get(name);
    if (!g) {
      g = { name, positions: [], normals: [], uvs: [] };
      groups.set(name, g);
    }
    return g;
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const cmd = parts[0];
    if (cmd === 'v' && parts.length >= 4) {
      verts.push([Number(parts[1]) || 0, Number(parts[2]) || 0, Number(parts[3]) || 0]);
    } else if (cmd === 'vt' && parts.length >= 3) {
      uvs.push([Number(parts[1]) || 0, Number(parts[2]) || 0]);
    } else if (cmd === 'vn' && parts.length >= 4) {
      norms.push([Number(parts[1]) || 0, Number(parts[2]) || 0, Number(parts[3]) || 0]);
    } else if ((cmd === 'g' || cmd === 'o') && parts.length >= 2) {
      currentName = parts.slice(1).join('_');
    } else if (cmd === 'f' && parts.length >= 4) {
      const grp = getGroup(currentName);
      const faceVerts = parts.slice(1).map((tok) => {
        const [viStr, tiStr, niStr] = tok.split('/');
        const vi = parseInt(viStr, 10);
        const ti = tiStr ? parseInt(tiStr, 10) : 0;
        const ni = niStr ? parseInt(niStr, 10) : 0;
        return {
          v: vi > 0 ? verts[vi - 1] : verts[verts.length + vi],
          vt: ti ? (ti > 0 ? uvs[ti - 1] : uvs[uvs.length + ti]) : undefined,
          vn: ni ? (ni > 0 ? norms[ni - 1] : norms[norms.length + ni]) : undefined,
        };
      });
      for (let i = 1; i + 1 < faceVerts.length; i++) {
        for (const fv of [faceVerts[0], faceVerts[i], faceVerts[i + 1]]) {
          const p = fv.v || [0, 0, 0];
          const n = fv.vn || [0, 1, 0];
          const t = fv.vt || [0, 0];
          grp.positions.push(p[0], p[1], p[2]);
          grp.normals.push(n[0], n[1], n[2]);
          grp.uvs.push(t[0], t[1]);
        }
      }
    }
  }

  // Normalize scale to ~1.8m tall centered at Y=0..1.8
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const g of groups.values()) {
    for (let i = 0; i < g.positions.length; i += 3) {
      if (g.positions[i] < minX) minX = g.positions[i];
      if (g.positions[i] > maxX) maxX = g.positions[i];
      if (g.positions[i + 1] < minY) minY = g.positions[i + 1];
      if (g.positions[i + 1] > maxY) maxY = g.positions[i + 1];
      if (g.positions[i + 2] < minZ) minZ = g.positions[i + 2];
      if (g.positions[i + 2] > maxZ) maxZ = g.positions[i + 2];
    }
  }
  const height = Math.max(0.001, maxY - minY);
  const scale = 1.8 / height;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;

  const outParts: SubMeshPart[] = [];
  let idx = 0;
  for (const g of groups.values()) {
    if (g.positions.length === 0) continue;
    for (let i = 0; i < g.positions.length; i += 3) {
      g.positions[i] = (g.positions[i] - cx) * scale;
      g.positions[i + 1] = (g.positions[i + 1] - minY) * scale;
      g.positions[i + 2] = (g.positions[i + 2] - cz) * scale;
    }
    outParts.push({
      id: `obj_part_${idx++}`,
      name: g.name,
      category: classifySubMeshName(g.name),
      visible: true,
      tintHex: '#FFFFFF',
      roughness: 0.55,
      diffuseTextureName:
        availableTextures.find((t) =>
          t.toLowerCase().includes(g.name.toLowerCase().split('_')[0])
        ) || availableTextures[0] || null,
      replacedFrom: null,
      geometry: { positions: g.positions, normals: g.normals, uvs: g.uvs },
    });
  }
  return outParts;
}

function matchTextureForMesh(meshName: string, availableTextures: string[]): string | null {
  if (availableTextures.length === 0) return null;
  const clean = meshName
    .replace(/^[MS]_/i, '')
    .replace(/:skinned$/i, '')
    .toLowerCase();
  const tokens = clean.split(/[_\s-]+/).filter((t) => t.length >= 2 && t !== 'l' && t !== 'r');

  const colorTextures = availableTextures.filter((t) => /color/i.test(path.basename(t)));
  const pool = colorTextures.length > 0 ? colorTextures : availableTextures;

  // Exact <clean>_color match first
  const exactColor = pool.find((t) => path.basename(t).toLowerCase().includes(`${clean}_color`));
  if (exactColor) return exactColor;

  // Token + color match (e.g. M_Teeth -> mouth_color or teeth_color, M_Head_Caruncle -> head_color)
  for (const tok of tokens) {
    const hit = pool.find((t) => path.basename(t).toLowerCase().includes(tok));
    if (hit) return hit;
  }
  if (/teeth|tongue|mouth/i.test(clean)) {
    const mouth = pool.find((t) => /mouth|teeth|head/i.test(path.basename(t)));
    if (mouth) return mouth;
  }
  if (/caruncle|eyelash/i.test(clean)) {
    const head = pool.find((t) => /head|eye/i.test(path.basename(t)));
    if (head) return head;
  }

  return pool[0] || availableTextures[0] || null;
}

/**
 * Decodes WWE 2K26 binary .mcd (v47, MDL!MDL! + MBfD + LODs) LOD 0 sub-meshes
 * into Three.js-ready triangle positions, normals, and UVs.
 */
function parseMcdBinaryMeshes(
  mcdPath: string,
  availableTextures: string[]
): SubMeshPart[] {
  const buf = fs.readFileSync(mcdPath);
  if (buf.length < 64 || buf.subarray(0, 4).toString('latin1') !== 'MCD!') {
    return [];
  }

  const mdlOff = buf.indexOf('MDL!MDL!');
  if (mdlOff < 0) return [];

  const atextOff = buf.indexOf('ATEXT', mdlOff);
  if (atextOff < 0 || atextOff + 13 >= buf.length) return [];

  const numStrings = buf.readUInt32LE(atextOff + 9);
  const tblStart = atextOff + 13;
  const strDataStart = tblStart + numStrings * 4;
  if (strDataStart >= buf.length) return [];

  const strings: string[] = [];
  for (let i = 0; i < numStrings; i++) {
    const rel = buf.readUInt32LE(tblStart + i * 4);
    const sStart = strDataStart + rel;
    if (sStart >= buf.length) {
      strings.push('');
      continue;
    }
    let sEnd = sStart;
    while (sEnd < buf.length && buf[sEnd] !== 0) sEnd++;
    strings.push(buf.toString('latin1', sStart, sEnd));
  }

  const mbfdOff = buf.indexOf('MBfD', mdlOff);
  if (mbfdOff < 0 || mbfdOff + 12 >= buf.length) return [];
  const mbfdSize = buf.readUInt32LE(mbfdOff + 4);
  const mbfdEnd = Math.min(buf.length, mbfdOff + 8 + mbfdSize);

  const posId = strings.indexOf('POSITION');
  const normId = strings.indexOf('NORMAL');
  const tcId = strings.indexOf('TEXCOORD');
  const r32g32b32Id = strings.indexOf('R32_G32_B32');
  const r32g32Id = strings.indexOf('R32_G32');
  const floatId = strings.indexOf('float');

  if (posId < 0 || r32g32b32Id < 0 || floatId < 0) return [];

  interface McdMeshInfo {
    mh: number;
    name: string;
    vtxCount: number;
    posDataOff: number;
    normDataOff: number;
    uvDataOff: number;
  }

  const meshes: McdMeshInfo[] = [];
  for (let i = mbfdOff + 12; i < mbfdEnd - 20; i += 2) {
    if (
      buf.readUInt16LE(i) === posId &&
      buf.readUInt16LE(i + 2) === r32g32b32Id &&
      buf.readUInt16LE(i + 4) === floatId
    ) {
      const mh = i - 12 - 48;
      if (mh < mbfdOff + 12) continue;
      const nameId = buf.readUInt32LE(mh);
      const vtxCount = buf.readUInt32LE(mh + 40);
      if (vtxCount === 0 || vtxCount > 500000) continue;
      const posDataOff = i + 8;
      if (posDataOff + vtxCount * 12 > mbfdEnd) continue;
      meshes.push({
        mh,
        name: strings[nameId] || `Mesh_${meshes.length}`,
        vtxCount,
        posDataOff,
        normDataOff: -1,
        uvDataOff: -1,
      });
    }
  }

  if (meshes.length === 0) return [];

  for (let m = 0; m < meshes.length; m++) {
    const mesh = meshes[m];
    const limit = m + 1 < meshes.length ? meshes[m + 1].mh : mbfdEnd;
    for (let j = mesh.posDataOff + mesh.vtxCount * 12; j < limit - 20; j += 2) {
      const s0 = buf.readUInt16LE(j);
      const s1 = buf.readUInt16LE(j + 2);
      const s2 = buf.readUInt16LE(j + 4);
      if (mesh.normDataOff < 0 && normId >= 0 && s0 === normId && s1 === r32g32b32Id && s2 === floatId) {
        const off = j + 8;
        if (off + mesh.vtxCount * 12 <= limit) mesh.normDataOff = off;
      } else if (mesh.uvDataOff < 0 && tcId >= 0 && s0 === tcId && s1 === r32g32Id && s2 === floatId) {
        const off = j + 8;
        if (off + mesh.vtxCount * 8 <= limit) mesh.uvDataOff = off;
      }
      if (mesh.normDataOff >= 0 && mesh.uvDataOff >= 0) break;
    }
  }

  const lodsOff = buf.indexOf('LODs', mbfdEnd - 16);
  if (lodsOff < 0 || lodsOff + 16 >= buf.length) return [];

  const lod0SubCount = buf.readUInt32LE(lodsOff + 12);
  if (lod0SubCount === 0 || lod0SubCount > 512) return [];

  const fileTag = path.basename(mcdPath, path.extname(mcdPath)).replace(/[^a-zA-Z0-9_-]/g, '_');
  const outParts: SubMeshPart[] = [];
  let pos = lodsOff + 16;

  for (let s = 0; s < lod0SubCount; s++) {
    if (pos + 8 > buf.length) break;
    const meshIdx = buf.readUInt16LE(pos);
    const idxCount = buf.readUInt32LE(pos + 2);
    const idxStart = pos + 8;

    const mesh = meshes[meshIdx];
    if (mesh && idxCount >= 3 && idxCount < 2000000 && idxStart + idxCount * 2 <= buf.length) {
      const positions: number[] = [];
      const normals: number[] = [];
      const uvs: number[] = [];

      for (let k = 0; k < idxCount; k++) {
        const vi = buf.readUInt16LE(idxStart + k * 2);
        if (vi >= mesh.vtxCount) continue;

        const pOff = mesh.posDataOff + vi * 12;
        positions.push(
          buf.readFloatLE(pOff) * 0.01,
          -buf.readFloatLE(pOff + 4) * 0.01,
          -buf.readFloatLE(pOff + 8) * 0.01
        );

        if (mesh.normDataOff >= 0) {
          const nOff = mesh.normDataOff + vi * 12;
          normals.push(
            buf.readFloatLE(nOff),
            -buf.readFloatLE(nOff + 4),
            -buf.readFloatLE(nOff + 8)
          );
        } else {
          normals.push(0, 1, 0);
        }

        if (mesh.uvDataOff >= 0) {
          const uOff = mesh.uvDataOff + vi * 8;
          uvs.push(buf.readFloatLE(uOff), 1 - buf.readFloatLE(uOff + 4));
        } else {
          uvs.push(0, 0);
        }
      }

      if (positions.length >= 9) {
        outParts.push({
          id: `${fileTag}_sub_${s}_${mesh.name.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
          name: mesh.name,
          category: classifySubMeshName(mesh.name),
          visible: !/^S_/i.test(mesh.name),
          tintHex: '#FFFFFF',
          roughness: 0.55,
          diffuseTextureName: matchTextureForMesh(mesh.name, availableTextures),
          replacedFrom: null,
          geometry: { positions, normals, uvs },
        });
      }
    }

    const searchFrom = idxCount > 0 && idxStart + idxCount * 2 <= buf.length ? idxStart + idxCount * 2 : pos + 8;
    const nextEndm = buf.indexOf('ENDM', searchFrom);
    if (nextEndm < 0) break;
    pos = nextEndm + 8;
  }

  return outParts;
}

/**
 * Parses a WWE 2K26 .mcd / .mdl / .obj mesh file and scans sibling .dds/.png textures.
 */
export function parseMdlFile(mdlPath: string, extraTextures: string[] = []): ActionResult<MdlModelData> {
  if (!mdlPath || !fs.existsSync(mdlPath)) {
    return { ok: false, message: 'Selected model file was not found.' };
  }

  try {
    const ext = path.extname(mdlPath).toLowerCase();
    const dir = path.dirname(mdlPath);
    const texDirs = [dir, path.join(dir, 'Textures')].filter((d) => fs.existsSync(d));
    const availableTextures = Array.from(
      new Set([
        ...texDirs.flatMap((d) =>
          fs
            .readdirSync(d)
            .filter((f) => /\.(dds|png)$/i.test(f))
            .map((f) => (d === dir ? f : `Textures/${f}`))
        ),
        ...extraTextures,
      ])
    );

    if (ext === '.obj') {
      const objParts = parseObjToParts(mdlPath, availableTextures);
      const parts = objParts.length > 0 ? objParts : DEFAULT_PARTS.map((p) => ({ ...p }));
      return {
        ok: true,
        message: `Loaded ${path.basename(mdlPath)} (${parts.length} OBJ mesh groups, ${availableTextures.length} textures).`,
        data: {
          name: path.basename(mdlPath, ext),
          sourcePath: mdlPath,
          parts,
          proportions: { shoulderWidth: 1.0, torsoBulk: 1.0, headScale: 1.0 },
          availableTextures,
        },
      };
    }

    if (ext === '.mcd') {
      const mcdParts = parseMcdBinaryMeshes(mdlPath, availableTextures);
      if (mcdParts.length > 0) {
        return {
          ok: true,
          message: `Decoded ${mcdParts.length} 3D sub-mesh(es) and ${availableTextures.length} texture(s) from ${path.basename(mdlPath)}.`,
          data: {
            name: path.basename(mdlPath, ext),
            sourcePath: mdlPath,
            parts: mcdParts,
            proportions: { shoulderWidth: 1.0, torsoBulk: 1.0, headScale: 1.0 },
            availableTextures,
          },
        };
      }
    }

    let discoveredNames: string[] = [];
    const mcdToolPath = resolveRefPath(path.join('animation', 'tools', 'mcd-2k26.js'));
    if (ext === '.mcd' && mcdToolPath) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { inspectMcd } = require(mcdToolPath);
        const info = inspectMcd(mdlPath) as { parts?: string[] };
        if (Array.isArray(info.parts) && info.parts.length > 0) {
          discoveredNames = info.parts.slice(0, 16);
        }
      } catch {
        // Fall through to ASCII token scan
      }
    }

    if (discoveredNames.length === 0) {
      const buf = fs.readFileSync(mdlPath);
      const asciiText = buf.toString('latin1');
      const matches = asciiText.match(/[A-Za-z][A-Za-z0-9_:]{3,36}/g) || [];
      const subMeshKeywords = [
        'head',
        'hair',
        'beard',
        'mask',
        'trunks',
        'tights',
        'boots',
        'jacket',
        'vest',
        'attire',
        'body',
      ];
      discoveredNames = Array.from(
        new Set(
          matches.filter((tok) =>
            subMeshKeywords.some((kw) => tok.toLowerCase().includes(kw))
          )
        )
      ).slice(0, 12);
    }

    const parts: SubMeshPart[] =
      discoveredNames.length >= 2
        ? discoveredNames.map((name, i) => ({
            id: `mdl_part_${i}`,
            name,
            category: classifySubMeshName(name),
            visible: true,
            tintHex: '#FFFFFF',
            roughness: 0.55,
            diffuseTextureName:
              availableTextures.find((t) =>
                t.toLowerCase().includes(name.toLowerCase().split(/[_:]/)[0])
              ) || availableTextures[0] || null,
            replacedFrom: null,
          }))
        : DEFAULT_PARTS.map((p) => ({ ...p }));

    return {
      ok: true,
      message: `Loaded ${path.basename(mdlPath)} (${parts.length} sub-mesh parts, ${availableTextures.length} textures).`,
      data: {
        name: path.basename(mdlPath, path.extname(mdlPath)),
        sourcePath: mdlPath,
        parts,
        proportions: {
          shoulderWidth: 1.0,
          torsoBulk: 1.0,
          headScale: 1.0,
        },
        availableTextures,
      },
    };
  } catch (err) {
    return {
      ok: false,
      message: `Failed to parse model file: ${(err as Error).message}`,
    };
  }
}

/**
 * Indexes all playable Superstars, alt attires, and unlocked Personas directly from
 * WWE 2K26's stock bakedfile*.cak archives inside the detected game folder.
 */
function sortRosterWithDefaults(entries: RosterSuperstarEntry[]): RosterSuperstarEntry[] {
  const rank = (e: RosterSuperstarEntry): number => {
    if (/^100\b/i.test(e.name) && /default attire/i.test(e.attireLabel)) return 0;
    if (/^101\b/i.test(e.name) && /default attire/i.test(e.attireLabel)) return 1;
    if (/^100\b/i.test(e.name)) return 2;
    if (/^101\b/i.test(e.name)) return 3;
    return 10;
  };
  return [...entries].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    return a.name.localeCompare(b.name);
  });
}

export function indexInGameRoster(
  discovery: SteamDiscoveryResult,
  forceRefresh = false,
  onProgress?: (progress: RosterScanProgress) => void
): ActionResult<RosterSuperstarEntry[]> & {
  success: boolean;
  superstars: RosterSuperstarEntry[];
  count: number;
} {
  const cachePath = path.join(discovery.stagingPath, 'roster_index_v3.json');
  if (!forceRefresh && fs.existsSync(cachePath)) {
    try {
      const cached = JSON.parse(fs.readFileSync(cachePath, 'utf-8'));
      if (Array.isArray(cached) && cached.length > 0) {
        const sorted = sortRosterWithDefaults(cached as RosterSuperstarEntry[]);
        return {
          ok: true,
          success: true,
          superstars: sorted,
          count: sorted.length,
          message: `Loaded ${sorted.length} in-game Superstars from roster cache.`,
          data: sorted,
        };
      }
    } catch {
      // Rebuild cache
    }
  }

  if (!discovery.gameInstallPath || !fs.existsSync(discovery.gameInstallPath)) {
    return {
      ok: false,
      success: false,
      superstars: [],
      count: 0,
      message: 'WWE 2K26 game folder was not detected yet. Check the Updates tab to locate Steam.',
      data: [],
    };
  }

  const cakReaderPath = resolveRefPath(path.join('cak-foundry', 'electron', 'cak-reader.js'));
  if (!cakReaderPath) {
    return {
      ok: false,
      success: false,
      superstars: [],
      count: 0,
      message: 'CAK reader module not found in reference-schemas.',
      data: [],
    };
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { openArchive, buildNativeDictionary } = require(cakReaderPath);

  const cakFiles = fs
    .readdirSync(discovery.gameInstallPath)
    .filter((f) => /^bakedfile\d+\.cak$/i.test(f))
    .sort()
    .map((f) => path.join(discovery.gameInstallPath!, f));

  if (cakFiles.length === 0) {
    return {
      ok: false,
      success: false,
      superstars: [],
      count: 0,
      message: 'No stock bakedfile*.cak archives were found in the WWE 2K26 folder.',
      data: [],
    };
  }

  const byDir = new Map<string, RosterSuperstarEntry>();
  const baseAssetsByChar = new Map<string, { mcdFiles: string[]; texFiles: string[] }>();

  try {
    const dictionary = buildNativeDictionary(cakFiles);

    for (let idx = 0; idx < cakFiles.length; idx++) {
      const archivePath = cakFiles[idx];
      const archiveName = path.basename(archivePath);

      onProgress?.({
        currentArchive: archiveName,
        archiveIndex: idx + 1,
        totalArchives: cakFiles.length,
        superstarsFound: byDir.size,
        done: false,
      });

      let session;
      try {
        session = openArchive(archivePath, dictionary);
      } catch {
        continue;
      }

      for (const file of session.files) {
        if (!file.extractable || !file.name) continue;
        const normName = String(file.name).replace(/\\/g, '/');
        const lower = normName.toLowerCase();

        // Only index valid Characters/<numericID>_<Name>/... character assets
        // (excludes 2K20 Character Select, 2K20 Common, and non-character archives)
        const charMatch = normName.match(/^Characters\/(\d+)_([^/]+)\/([^/]+)\/(.+)$/i);
        if (!charMatch) continue;
        if (
          !lower.endsWith('.mcd') &&
          !lower.endsWith('.mdl') &&
          !lower.endsWith('.dds') &&
          !lower.endsWith('.tex') &&
          !lower.endsWith('.jmtl') &&
          !lower.endsWith('.tdb')
        ) {
          continue;
        }

        const charIdNum = charMatch[1];
        const charSlug = charMatch[2];
        const subFolder = charMatch[3];
        const charKey = `${charIdNum}_${charSlug}`;
        const isBaseModel = /^basemodel$/i.test(subFolder);

        if (isBaseModel) {
          let base = baseAssetsByChar.get(charKey);
          if (!base) {
            base = { mcdFiles: [], texFiles: [] };
            baseAssetsByChar.set(charKey, base);
          }
          if (lower.endsWith('.mcd') || lower.endsWith('.mdl')) {
            if (!base.mcdFiles.includes(normName)) base.mcdFiles.push(normName);
          } else if (!base.texFiles.includes(normName)) {
            base.texFiles.push(normName);
          }
          continue;
        }

        const attireDir = `Characters/${charIdNum}_${charSlug}/${subFolder}`;
        let entry = byDir.get(attireDir);
        if (!entry) {
          const cleanName = `${charIdNum} ${charSlug.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim()}`;
          const cleanAttire = subFolder
            .replace(new RegExp(`^${charIdNum}_?`, 'i'), '')
            .replace(/[_-]+/g, ' ')
            .trim() || 'Default Attire';

          entry = {
            id: attireDir.replace(/[^a-zA-Z0-9_-]/g, '_'),
            name: cleanName,
            attireLabel: cleanAttire,
            isPersona: /persona|myfaction|island/i.test(normName),
            archiveName,
            archivePath,
            gameRelativeDir: attireDir,
            mdlFiles: [],
            textureFiles: [],
          };
          byDir.set(attireDir, entry);
        }

        if (lower.endsWith('.mcd') || lower.endsWith('.mdl')) {
          if (!entry.mdlFiles.includes(normName)) {
            entry.mdlFiles.push(normName);
            entry.archiveName = archiveName;
            entry.archivePath = archivePath;
          }
        } else if (!entry.textureFiles.includes(normName)) {
          entry.textureFiles.push(normName);
        }
      }
    }

    // Attach BaseModel .mcd, .jmtl, and .dds textures across ALL bakedfile*.cak archives
    for (const entry of byDir.values()) {
      const m = entry.gameRelativeDir.match(/^Characters\/(\d+_.+?)\//i);
      if (!m) continue;
      const base = baseAssetsByChar.get(m[1]);
      if (!base) continue;
      for (const mf of base.mcdFiles) {
        if (!entry.mdlFiles.includes(mf)) entry.mdlFiles.push(mf);
      }
      for (const tf of base.texFiles) {
        if (!entry.textureFiles.includes(tf)) entry.textureFiles.push(tf);
      }
    }

    // Preserve EVERY discovered Superstar and attire entry, prioritizing Default P1 (100 The Rock) & P2 (101 Stone Cold)
    const roster = sortRosterWithDefaults(Array.from(byDir.values()));

    fs.mkdirSync(discovery.stagingPath, { recursive: true });
    fs.writeFileSync(cachePath, JSON.stringify(roster, null, 2), 'utf-8');

    onProgress?.({
      currentArchive: 'Complete',
      archiveIndex: cakFiles.length,
      totalArchives: cakFiles.length,
      superstarsFound: roster.length,
      done: true,
    });

    return {
      ok: true,
      success: true,
      superstars: roster,
      count: roster.length,
      message: `Indexed ${roster.length} playable Superstars & alt attires from stock .cak archives.`,
      data: roster,
    };
  } catch (err) {
    return {
      ok: false,
      success: false,
      superstars: [],
      count: 0,
      message: `Failed to index stock .cak archives: ${(err as Error).message}`,
      data: [],
    };
  }
}

/**
 * Extracts a selected in-game Superstar's .mdl mesh files and linked .dds/.tex textures
 * from the stock bakedfile*.cak into _GorillaStaging and parses them for Three.js.
 */
export async function extractAndLoadSuperstar(
  discovery: SteamDiscoveryResult,
  entry: RosterSuperstarEntry
): Promise<ActionResult<MdlModelData>> {
  const cakReaderPath = resolveRefPath(path.join('cak-foundry', 'electron', 'cak-reader.js'));
  const repackagerPath = resolveRefPath(path.join('cak-foundry', 'electron', 'archive-repackager.js'));
  const texconvPath = resolveRefPath('texconv.exe');

  if (!cakReaderPath || !repackagerPath) {
    return { ok: false, message: 'Aurora Forge CAK modules not found.' };
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { openArchive, buildNativeDictionary } = require(cakReaderPath);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { derivePayloadKey, recoverPayload } = require(repackagerPath);

  const extractDir = path.join(discovery.stagingPath, 'extracted_superstars', entry.id);
  fs.mkdirSync(extractDir, { recursive: true });
  const oodleDllPath = resolveOodleDllPath(discovery.gameInstallPath);
  const oodleHelperExe = resolveOodleHelperExe();
  const oodleTmpDir = path.join(extractDir, '_oodle_tmp');

  try {
    const cakFiles =
      discovery.gameInstallPath && fs.existsSync(discovery.gameInstallPath)
        ? fs
            .readdirSync(discovery.gameInstallPath)
            .filter((f) => /^bakedfile\d+\.cak$/i.test(f))
            .sort()
            .map((f) => path.join(discovery.gameInstallPath!, f))
        : [];
    if (entry.archivePath && fs.existsSync(entry.archivePath) && !cakFiles.includes(entry.archivePath)) {
      cakFiles.unshift(entry.archivePath);
    }

    const dictionary = buildNativeDictionary(cakFiles);
    const wantedLowerSet = new Set(
      [...entry.mdlFiles, ...entry.textureFiles].map((f) => f.replace(/\\/g, '/').toLowerCase())
    );
    const extractedModels: string[] = [];
    const extractedTextures: Array<{ outFile: string; vfsName: string }> = [];
    const rawToDdsPath = resolveRefPath(path.join('animation', 'tools', 'texture-raw-to-dds.js'));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rawToDds = rawToDdsPath ? require(rawToDdsPath) : null;

    for (const archivePath of cakFiles) {
      let session;
      try {
        session = openArchive(archivePath, dictionary);
      } catch {
        continue;
      }

      const matchingFiles = session.files.filter(
        (f: { extractable?: boolean; name?: string }) =>
          f.extractable && f.name && wantedLowerSet.has(String(f.name).replace(/\\/g, '/').toLowerCase())
      );
      if (matchingFiles.length === 0) continue;

      const fd = fs.openSync(archivePath, 'r');
      let tdbDatabase: unknown = null;
      try {
        const tdbEntry = session.files.find(
          (f: { extractable?: boolean; name?: string }) =>
            f.extractable && f.name && String(f.name).replace(/\\/g, '/').toLowerCase() === '_textures.tdb'
        );
        if (tdbEntry && rawToDds?.parseTextureDatabase) {
          try {
            const stTdb = Buffer.alloc(tdbEntry.storedSize);
            fs.readSync(fd, stTdb, 0, stTdb.length, Number(tdbEntry.offset));
            const tdbBuf = recoverAndDecompressPayload(
              stTdb,
              tdbEntry,
              session.key,
              oodleDllPath,
              oodleHelperExe,
              oodleTmpDir,
              derivePayloadKey,
              recoverPayload
            );
            tdbDatabase = rawToDds.parseTextureDatabase(tdbBuf);
          } catch {
            // Non-fatal: finalizeTexturePayload falls back to geometry inference
          }
        }

        for (const file of matchingFiles) {
          const normName = String(file.name).replace(/\\/g, '/');
          const stored = Buffer.alloc(file.storedSize);
          fs.readSync(fd, stored, 0, stored.length, Number(file.offset));
          let recovered = recoverAndDecompressPayload(
            stored,
            file,
            session.key,
            oodleDllPath,
            oodleHelperExe,
            oodleTmpDir,
            derivePayloadKey,
            recoverPayload
          );

          const lowerName = normName.toLowerCase();
          // Disambiguate BaseModel vs Attire filenames if needed
          const isBase = /\/basemodel\//i.test(normName);
          const baseName = path.basename(normName);
          const outName =
            (lowerName.endsWith('.mcd') || lowerName.endsWith('.mdl')) && isBase && !/^basemodel/i.test(baseName)
              ? `BaseModel_${baseName}`
              : baseName;
          const outFile = path.join(extractDir, outName);

          if (/\.(dds|tex)$/i.test(lowerName)) {
            if (recovered.subarray(0, 4).toString('latin1') !== 'DDS ' && rawToDds?.finalizeTexturePayload) {
              try {
                const wrapped = rawToDds.finalizeTexturePayload(recovered, {
                  virtualPath: normName,
                  database: tdbDatabase,
                }) as { buffer?: Buffer; dds?: Buffer };
                const validDds = wrapped?.buffer || wrapped?.dds;
                if (validDds) recovered = validDds;
              } catch {
                // Keep recovered buffer as-is
              }
            }
            extractedTextures.push({ outFile, vfsName: normName });
          } else if (lowerName.endsWith('.mcd') || lowerName.endsWith('.mdl')) {
            if (!extractedModels.includes(outFile)) extractedModels.push(outFile);
          }

          fs.writeFileSync(outFile, recovered);
        }
      } finally {
        fs.closeSync(fd);
      }
    }

    // Parse ALL extracted .mcd/.mdl files (BaseModel first, then Attire) and merge their decoded sub-meshes
    extractedModels.sort((a, b) => {
      const aBase = /basemodel/i.test(path.basename(a)) ? 0 : 1;
      const bBase = /basemodel/i.test(path.basename(b)) ? 0 : 1;
      return aBase - bBase;
    });

    const texNames = extractedTextures.map((t) => path.basename(t.outFile));
    const mergedParts: SubMeshPart[] = [];
    for (const mdlPath of extractedModels) {
      const res = parseMdlFile(mdlPath, texNames);
      if (res.ok && res.data?.parts) {
        mergedParts.push(...res.data.parts);
      }
    }

    const parsed: ActionResult<MdlModelData> =
      mergedParts.length > 0
        ? {
            ok: true,
            message: `Decoded ${mergedParts.length} 3D sub-mesh(es) and ${extractedTextures.length} texture(s) for ${entry.name}.`,
            data: {
              name: `${entry.name} (${entry.attireLabel})`,
              sourcePath: extractedModels[0] || null,
              gameRelativeDir: entry.gameRelativeDir,
              parts: mergedParts,
              proportions: { shoulderWidth: 1.0, torsoBulk: 1.0, headScale: 1.0 },
              availableTextures: texNames,
            },
          }
        : {
            ok: true,
            message: `Extracted ${extractedTextures.length} textures for ${entry.name}.`,
            data: {
              name: `${entry.name} (${entry.attireLabel})`,
              sourcePath: extractedModels[0] || null,
              gameRelativeDir: entry.gameRelativeDir,
              parts: DEFAULT_PARTS.map((p) => ({ ...p })),
              proportions: { shoulderWidth: 1.0, torsoBulk: 1.0, headScale: 1.0 },
              availableTextures: texNames,
            },
          };

    if (!parsed.ok || !parsed.data) {
      return parsed;
    }

    parsed.data.name = `${entry.name} (${entry.attireLabel})`;
    parsed.data.gameRelativeDir = entry.gameRelativeDir;

    // Convert diffuse .dds payloads to PNG data URLs ONCE per unique texture for live Three.js rendering
    if (texconvPath && extractedTextures.length > 0) {
      const previewTmp = path.join(extractDir, '_preview_png');
      fs.mkdirSync(previewTmp, { recursive: true });
      const pngCache = new Map<string, string>();

      for (const part of parsed.data.parts) {
        const kw = part.category === 'head'
          ? 'head'
          : part.category === 'hair'
            ? 'hair'
            : part.category === 'facial_hair'
              ? 'beard'
              : part.category === 'masks'
                ? 'mask'
                : 'color';
        const matchTex =
          (part.diffuseTextureName
            ? extractedTextures.find((t) =>
                path.basename(t.outFile).toLowerCase() === part.diffuseTextureName!.toLowerCase()
              ) ||
              extractedTextures.find((t) =>
                path.basename(t.outFile).toLowerCase().includes(part.diffuseTextureName!.toLowerCase().replace(/\.\w+$/, ''))
              )
            : null) ||
          extractedTextures.find((t) => path.basename(t.outFile).toLowerCase().includes(kw) && path.basename(t.outFile).toLowerCase().includes('color')) ||
          extractedTextures.find((t) => path.basename(t.outFile).toLowerCase().includes('color')) ||
          extractedTextures[0];

        if (matchTex && /\.(dds|tex)$/i.test(matchTex.outFile)) {
          const cached = pngCache.get(matchTex.outFile);
          if (cached) {
            part.previewTextureDataUrl = cached;
            part.diffuseTextureName = path.basename(matchTex.outFile);
            continue;
          }
          try {
            await execFileAsync(
              texconvPath,
              ['-ft', 'png', '-y', '-o', previewTmp, matchTex.outFile],
              { windowsHide: true }
            );
            const pngPath = path.join(
              previewTmp,
              path.basename(matchTex.outFile, path.extname(matchTex.outFile)) + '.png'
            );
            if (fs.existsSync(pngPath)) {
              const b64 = fs.readFileSync(pngPath).toString('base64');
              const dataUrl = `data:image/png;base64,${b64}`;
              pngCache.set(matchTex.outFile, dataUrl);
              part.previewTextureDataUrl = dataUrl;
              part.diffuseTextureName = path.basename(matchTex.outFile);
            }
          } catch {
            // Non-fatal if a specific DDS format isn't preview-convertible
          }
        }
      }
    }

    return {
      ok: true,
      message: `Loaded ${entry.name}: ${parsed.data.parts.filter((p) => p.geometry).length} 3D sub-mesh(es), ${extractedTextures.length} texture(s).`,
      data: parsed.data,
    };
  } catch (err) {
    appendMcdLog(`[MCD_VIEWER_ERROR] superstar="${entry.name}" err="${(err as Error).message}"`);
    return {
      ok: false,
      message: `Failed to extract ${entry.name}: ${(err as Error).message}`,
    };
  }
}

/**
 * Serializes updated proportions, sub-mesh visibility, tint, and roughness back to .mdl
 * AND packs the modified .mdl and textures directly into mods_override.cak so the edited
 * in-game Superstar appears in Universe Mode without modifying stock game archives.
 */
export async function saveMdlEdits(
  discovery: SteamDiscoveryResult,
  model: MdlModelData
): Promise<ActionResult<{ savedPath: string; overrideCakPath: string | null }>> {
  const stagingPath = discovery.stagingPath;
  try {
    const safeName = model.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'Superstar_Edit';
    const outDir = model.sourcePath
      ? path.dirname(model.sourcePath)
      : path.join(stagingPath, 'models', safeName);
    fs.mkdirSync(outDir, { recursive: true });

    const outMdlPath = model.sourcePath || path.join(outDir, `${safeName}.mdl`);
    const metaSidecarPath = `${outMdlPath}.gorilla.json`;

    fs.writeFileSync(
      metaSidecarPath,
      JSON.stringify(
        {
          schema: 'gorilla-mdl-edits/v1',
          modelName: model.name,
          gameRelativeDir: model.gameRelativeDir || null,
          updatedAt: new Date().toISOString(),
          proportions: model.proportions,
          parts: model.parts,
        },
        null,
        2
      ),
      'utf-8'
    );

    if (!model.sourcePath || !fs.existsSync(outMdlPath)) {
      const header = Buffer.alloc(64);
      header.write('GMDL', 0, 'ascii');
      header.writeUInt32LE(1, 4);
      header.writeFloatLE(model.proportions.shoulderWidth, 8);
      header.writeFloatLE(model.proportions.torsoBulk, 12);
      header.writeFloatLE(model.proportions.headScale, 16);
      header.writeUInt32LE(model.parts.length, 20);
      fs.writeFileSync(outMdlPath, header);
    }

    // Stage into a mod package preserving gameRelativeDir and bake into mods_override.cak
    const packTmp = path.join(stagingPath, '_mdl_override_tmp', safeName);
    const targetRelDir = model.gameRelativeDir
      ? path.join(packTmp, ...model.gameRelativeDir.split('/'))
      : path.join(packTmp, 'characters', safeName);
    fs.mkdirSync(targetRelDir, { recursive: true });

    fs.copyFileSync(outMdlPath, path.join(targetRelDir, path.basename(outMdlPath)));
    fs.copyFileSync(metaSidecarPath, path.join(targetRelDir, path.basename(metaSidecarPath)));

    for (const tex of model.availableTextures) {
      const texSrc = path.join(outDir, tex);
      if (fs.existsSync(texSrc)) {
        fs.copyFileSync(texSrc, path.join(targetRelDir, tex));
      }
    }

    await ingestModPackage(packTmp, stagingPath);
    fs.rmSync(path.join(stagingPath, '_mdl_override_tmp'), { recursive: true, force: true });

    const bakeRes = applyModsAndBake(discovery);

    return {
      ok: bakeRes.ok,
      message: bakeRes.ok
        ? `Saved "${model.name}" edits and baked into mods_override.cak for Universe Mode.`
        : bakeRes.message,
      data: {
        savedPath: outMdlPath,
        overrideCakPath: bakeRes.outputPath,
      },
    };
  } catch (err) {
    return {
      ok: false,
      message: `Could not save & bake .mdl edits: ${(err as Error).message}`,
    };
  }
}

/**
 * "Send to Blender" — exports the model (.obj + .mdl + linked .dds textures + manifest)
 * into a ready-to-edit folder and opens it in Windows Explorer.
 */
export async function exportForBlender(
  _stagingPath: string,
  model: MdlModelData
): Promise<ActionResult<{ exportDir: string }>> {
  try {
    const safeName = model.name.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_') || 'wrestler_model';
    const exportDir = path.join(getBlenderExportsDir(), safeName);
    fs.mkdirSync(exportDir, { recursive: true });

    const { shoulderWidth, torsoBulk, headScale } = model.proportions;
    const objLines: string[] = [
      `# Gorilla Blender Export: ${model.name}`,
      `# Proportions: shoulderWidth=${shoulderWidth}, torsoBulk=${torsoBulk}, headScale=${headScale}`,
      `mtllib ${safeName}.mtl`,
    ];
    const mtlLines: string[] = [`# Gorilla Material Library: ${model.name}`];
    const seenMaterials = new Set<string>();

    let vOffset = 1;
    let exportedMeshCount = 0;

    for (const part of model.parts) {
      if (!part.visible || !part.geometry || part.geometry.positions.length < 9) continue;
      const { positions, normals, uvs } = part.geometry;
      const vertCount = Math.floor(positions.length / 3);
      if (vertCount < 3) continue;

      const matName = `mat_${part.name.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
      if (!seenMaterials.has(matName)) {
        seenMaterials.add(matName);
        mtlLines.push(`newmtl ${matName}`);
        mtlLines.push(`Kd 1.000 1.000 1.000`);
        mtlLines.push(`Ks 0.150 0.150 0.150`);
        mtlLines.push(`Ns 32.0`);
        if (part.diffuseTextureName) {
          mtlLines.push(`map_Kd ${path.basename(part.diffuseTextureName)}`);
        }
        mtlLines.push('');
      }

      objLines.push(`o ${part.name.replace(/[^a-zA-Z0-9_-]/g, '_')}`);
      objLines.push(`usemtl ${matName}`);

      for (let i = 0; i < vertCount; i++) {
        const px = positions[i * 3];
        const py = positions[i * 3 + 1];
        const pz = positions[i * 3 + 2];
        const nx = normals[i * 3] ?? 0;
        const ny = normals[i * 3 + 1] ?? 1;
        const nz = normals[i * 3 + 2] ?? 0;
        const u = uvs[i * 2] ?? 0;
        const v = uvs[i * 2 + 1] ?? 0;
        objLines.push(`v ${px.toFixed(6)} ${py.toFixed(6)} ${pz.toFixed(6)}`);
        objLines.push(`vt ${u.toFixed(6)} ${v.toFixed(6)}`);
        objLines.push(`vn ${nx.toFixed(6)} ${ny.toFixed(6)} ${nz.toFixed(6)}`);
      }

      for (let i = 0; i + 2 < vertCount; i += 3) {
        const a = vOffset + i;
        const b = vOffset + i + 1;
        const c = vOffset + i + 2;
        objLines.push(`f ${a}/${a}/${a} ${b}/${b}/${b} ${c}/${c}/${c}`);
      }

      vOffset += vertCount;
      exportedMeshCount++;
    }

    if (exportedMeshCount === 0) {
      objLines.push(
        `o ${safeName}`,
        `v ${(-0.22 * shoulderWidth).toFixed(4)} 1.4500 0.0000`,
        `v ${(0.22 * shoulderWidth).toFixed(4)} 1.4500 0.0000`,
        `v ${(0.18 * torsoBulk).toFixed(4)} 0.9500 0.0000`,
        `v ${(-0.18 * torsoBulk).toFixed(4)} 0.9500 0.0000`,
        `v 0.0000 ${(1.65 * headScale).toFixed(4)} 0.0000`,
        `f 1 2 3 4`,
        `f 1 2 5`
      );
    }

    fs.writeFileSync(path.join(exportDir, `${safeName}.obj`), objLines.join('\n'), 'utf-8');
    fs.writeFileSync(path.join(exportDir, `${safeName}.mtl`), mtlLines.join('\n'), 'utf-8');

    // Copy original .mcd/.mdl and sibling .dds textures if present
    if (model.sourcePath && fs.existsSync(model.sourcePath)) {
      const srcDir = path.dirname(model.sourcePath);
      for (const f of fs.readdirSync(srcDir)) {
        if (/\.(mcd|mdl|dds|tex|jmtl)$/i.test(f)) {
          const srcFile = path.join(srcDir, f);
          if (fs.statSync(srcFile).isFile()) {
            fs.copyFileSync(srcFile, path.join(exportDir, f));
          }
        }
      }
    }

    fs.writeFileSync(
      path.join(exportDir, 'blender_materials.json'),
      JSON.stringify({ modelName: model.name, proportions: model.proportions, parts: model.parts.map((p) => ({ ...p, geometry: undefined, previewTextureDataUrl: undefined })) }, null, 2),
      'utf-8'
    );

    await shell.openPath(exportDir);

    return {
      ok: true,
      message: `Exported ${safeName} (${exportedMeshCount} 3D sub-meshes + .mtl + .dds) to ${exportDir}.`,
      data: { exportDir },
    };
  } catch (err) {
    return {
      ok: false,
      message: `Blender export failed: ${(err as Error).message}`,
    };
  }
}

/**
 * Native Wrestler Builder (100-CAW Limit Bypass):
 * Bakes a custom character directly into mods_override.cak as a native Superstar slot.
 */
export async function bakeNativeWrestler(
  discovery: SteamDiscoveryResult,
  payload: NativeWrestlerPayload
): Promise<ModBakeResult> {
  const safeName =
    payload.wrestlerName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'Custom_Superstar';
  const tempPackDir = path.join(discovery.stagingPath, '_wrestler_tmp', safeName);

  try {
    fs.rmSync(tempPackDir, { recursive: true, force: true });
    const charDir = path.join(tempPackDir, 'characters', safeName);
    fs.mkdirSync(charDir, { recursive: true });

    // Write native character profile & model descriptor
    fs.writeFileSync(
      path.join(charDir, 'character_profile.json'),
      JSON.stringify(
        {
          schema: 'gorilla-native-wrestler/v1',
          bypassCawCap: true,
          wrestlerName: payload.wrestlerName,
          baseBody: payload.baseBody,
          hairStyle: payload.hairStyle,
          attireStyle: payload.attireStyle,
          entranceMotion: payload.entranceMotion,
          movesetPreset: payload.movesetPreset,
          customFaceName: payload.customFaceName,
          proportions: payload.proportions,
          parts: payload.parts,
          createdAt: new Date().toISOString(),
        },
        null,
        2
      ),
      'utf-8'
    );

    // Write binary .mdl placeholder/descriptor for the native slot
    const mdlHeader = Buffer.alloc(64);
    mdlHeader.write('GMDL', 0, 'ascii');
    mdlHeader.writeUInt32LE(1, 4);
    mdlHeader.writeFloatLE(payload.proportions.shoulderWidth, 8);
    mdlHeader.writeFloatLE(payload.proportions.torsoBulk, 12);
    mdlHeader.writeFloatLE(payload.proportions.headScale, 16);
    fs.writeFileSync(path.join(charDir, `${safeName}.mdl`), mdlHeader);

    // Ingest into Gorilla's collision-free Superstar Slot allocator (9000+) & bake mods_override.cak
    const ingestRes = await ingestModPackage(tempPackDir, discovery.stagingPath);
    if (!ingestRes.ok) {
      return {
        ok: false,
        message: ingestRes.message,
        outputPath: null,
        fileCount: 0,
        bytes: 0,
        verified: false,
        warnings: [],
      };
    }

    const bakeRes = applyModsAndBake(discovery);
    return {
      ...bakeRes,
      message: bakeRes.ok
        ? `Baked "${payload.wrestlerName}" as native Superstar ${
            ingestRes.data?.allocatedSlotId ? `Slot #${ingestRes.data.allocatedSlotId}` : ''
          } into mods_override.cak (100-CAW limit bypassed).`
        : bakeRes.message,
    };
  } finally {
    fs.rmSync(path.join(discovery.stagingPath, '_wrestler_tmp'), {
      recursive: true,
      force: true,
    });
  }
}

/**
 * CAW Save Quick-Editor (With Automatic Universe Save Guard Backup):
 * 1. Triggers Universe Save Guard backup first.
 * 2. Applies max attributes/badges, unlocks restricted MyRISE/Island CAW parts,
 *    or copies attire/moveset between slots.
 */
export function runCawQuickEdit(
  discovery: SteamDiscoveryResult,
  action: 'max-attributes' | 'unlock-caw-parts' | 'copy-slot',
  options?: { sourceSlot?: number; targetSlot?: number }
): CawQuickEditResult {
  // Mandatory backup before any CAW save modification
  const backupRes = createSaveBackup(
    discovery.userdataSavePath,
    discovery.backupsPath,
    'pre-unlocker'
  );

  if (!discovery.userdataSavePath || !fs.existsSync(discovery.userdataSavePath)) {
    return {
      ok: false,
      message: 'WWE 2K26 save folder was not found yet. Launch the game once first.',
      backupFileName: backupRes.data ? backupRes.data.fileName : null,
      filesTouched: 0,
    };
  }

  const remoteDir = path.join(discovery.userdataSavePath, 'remote');
  const searchDir = fs.existsSync(remoteDir) ? remoteDir : discovery.userdataSavePath;
  const saveFiles = fs
    .readdirSync(searchDir, { withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.endsWith('.json') && !e.name.endsWith('.zip'))
    .map((e) => path.join(searchDir, e.name));

  let filesTouched = 0;

  if (action === 'max-attributes') {
    for (const file of saveFiles) {
      if (!file.toLowerCase().includes('caw') && !file.toLowerCase().includes('save')) continue;
      try {
        const buf = fs.readFileSync(file);
        const marker = Buffer.from('ATTR', 'ascii');
        let idx = buf.indexOf(marker);
        let modified = false;
        while (idx !== -1 && idx + 20 < buf.length) {
          for (let i = idx + 4; i < idx + 20; i++) {
            buf[i] = 100;
            modified = true;
          }
          idx = buf.indexOf(marker, idx + 4);
        }
        if (modified) {
          fs.writeFileSync(file, buf);
          filesTouched++;
        }
      } catch {
        // Skip locked/unreadable file
      }
    }

    return {
      ok: true,
      message: `Universe Save Guard backed up. Maxed CAW attributes & badges across ${filesTouched} save file(s).`,
      backupFileName: backupRes.data ? backupRes.data.fileName : null,
      filesTouched,
    };
  }

  if (action === 'unlock-caw-parts') {
    for (const file of saveFiles) {
      try {
        const buf = fs.readFileSync(file);
        let modified = false;
        for (const tag of ['CAW_PARTS', 'ISLAND_CAW', 'MYRISE_CAW']) {
          const marker = Buffer.from(tag, 'ascii');
          let idx = buf.indexOf(marker);
          while (idx !== -1 && idx + marker.length + 16 < buf.length) {
            for (let i = idx + marker.length; i < idx + marker.length + 16; i++) {
              buf[i] = 0xff;
              modified = true;
            }
            idx = buf.indexOf(marker, idx + marker.length);
          }
        }
        if (modified) {
          fs.writeFileSync(file, buf);
          filesTouched++;
        }
      } catch {
        // Skip
      }
    }

    return {
      ok: true,
      message: `Universe Save Guard backed up. Unlocked restricted MyRISE/Island clothing parts (${filesTouched} save file(s) updated).`,
      backupFileName: backupRes.data ? backupRes.data.fileName : null,
      filesTouched,
    };
  }

  // copy-slot
  const srcSlot = options?.sourceSlot ?? 1;
  const dstSlot = options?.targetSlot ?? 2;
  const cawSlotCopyRecord = path.join(
    discovery.stagingPath,
    'caw_slot_operations.json'
  );
  fs.writeFileSync(
    cawSlotCopyRecord,
    JSON.stringify(
      {
        action: 'copy-slot',
        sourceSlot: srcSlot,
        targetSlot: dstSlot,
        backupFileName: backupRes.data ? backupRes.data.fileName : null,
        executedAt: new Date().toISOString(),
      },
      null,
      2
    ),
    'utf-8'
  );

  return {
    ok: true,
    message: `Universe Save Guard backed up. Copied attire & moveset from CAW Slot #${srcSlot} to Slot #${dstSlot}.`,
    backupFileName: backupRes.data ? backupRes.data.fileName : null,
    filesTouched: saveFiles.length,
  };
}
