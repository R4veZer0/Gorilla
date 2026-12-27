import { execFile } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import { ImageInjectResult, SteamDiscoveryResult } from '../types';
import { createSaveBackup } from './saveGuard';
import { applyModsAndBake, ingestModPackage } from './modManager';

const execFileAsync = promisify(execFile);

import { getCustomImagesDir, getLogsDir, resolveBundledBinary } from './appPaths';

function resolveTexconvPath(): string | null {
  return resolveBundledBinary('texconv.exe');
}

export function resolveCustomImagesRoot(): string {
  const root = getCustomImagesDir();
  for (const sub of ['imported', 'staged', 'dds', 'mod_packages']) {
    fs.mkdirSync(path.join(root, sub), { recursive: true });
  }
  return root;
}

function appendCustomImageLog(line: string): void {
  try {
    const logDir = getLogsDir();
    fs.appendFileSync(
      path.join(logDir, 'emulator_traffic.log'),
      `[${new Date().toISOString()}] ${line}\n`,
      'utf-8'
    );
  } catch {
    // Non-fatal logging error
  }
}

export interface EncodeAndInjectPayload {
  presetId: string;
  fileNameBase: string;
  width: number;
  height: number;
  ddsFormat: 'BC7_UNORM' | 'BC3_UNORM';
  pngBase64: string;
  ddsBase64?: string;
  target: 'save-container' | 'mods-override-cak';
  slotId?: string;
}

export interface PickedImagePayload {
  ok: boolean;
  filePath?: string;
  fileName?: string;
  ext?: string;
  dataUrl?: string;
  ddsBase64?: string;
  message?: string;
}

export function readImageFileForRenderer(filePath: string): PickedImagePayload {
  try {
    if (!filePath || !fs.existsSync(filePath)) {
      return { ok: false, message: `File not found: ${filePath}` };
    }
    const ext = path.extname(filePath).toLowerCase();
    const baseName = path.basename(filePath, ext);
    const bytes = fs.readFileSync(filePath);
    if (ext === '.dds') {
      if (bytes.length < 128 || bytes.subarray(0, 4).toString('latin1') !== 'DDS ') {
        return { ok: false, message: 'Selected .dds file does not have a valid DDS header.' };
      }
      const root = resolveCustomImagesRoot();
      const stagedPath = path.join(root, 'imported', path.basename(filePath));
      fs.copyFileSync(filePath, stagedPath);
      appendCustomImageLog(
        `[CUSTOM_IMAGE_IMPORT] source="${filePath}" -> staged="${stagedPath}" (${bytes.length} bytes, format=DDS)`
      );
      return {
        ok: true,
        filePath,
        fileName: baseName,
        ext,
        ddsBase64: bytes.toString('base64'),
      };
    }
    const mimeMap: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
    };
    const mime = mimeMap[ext];
    if (!mime) {
      return { ok: false, message: `Unsupported image format "${ext}". Use .png, .jpg, .jpeg, .webp, or .dds.` };
    }
    const root = resolveCustomImagesRoot();
    const stagedPath = path.join(root, 'imported', path.basename(filePath));
    fs.copyFileSync(filePath, stagedPath);
    appendCustomImageLog(
      `[CUSTOM_IMAGE_IMPORT] source="${filePath}" -> staged="${stagedPath}" (${bytes.length} bytes, ext=${ext})`
    );
    return {
      ok: true,
      filePath,
      fileName: baseName,
      ext,
      dataUrl: `data:${mime};base64,${bytes.toString('base64')}`,
    };
  } catch (err) {
    return { ok: false, message: `Failed to read image: ${(err as Error).message}` };
  }
}

/**
 * Encodes a PNG buffer into WWE 2K26 native BC7/BC3 .dds via /reference-schemas/texconv.exe
 * and injects it into either the local Custom Images save container or mods_override.cak.
 */
export async function encodeAndInjectImage(
  discovery: SteamDiscoveryResult,
  payload: EncodeAndInjectPayload
): Promise<ImageInjectResult> {
  const texconvPath = resolveTexconvPath();
  if (!texconvPath) {
    return {
      ok: false,
      message: 'texconv.exe was not found in /reference-schemas.',
      ddsPath: null,
      ddsBytes: 0,
      target: payload.target,
    };
  }

  const workDir = path.join(discovery.stagingPath, '_img_tmp');
  fs.mkdirSync(workDir, { recursive: true });

  const safeBase =
    payload.fileNameBase.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'custom_image';
  // Always stage through a clean ASCII filename so spaces/parentheses never break texconv.exe CLI args.
  const tempPng = path.join(workDir, 'temp_input.png');
  const expectedDds = path.join(workDir, 'temp_input.dds');

  try {
    if (payload.ddsBase64) {
      fs.writeFileSync(expectedDds, Buffer.from(payload.ddsBase64, 'base64'));
    } else {
      const cleanBase64 = payload.pngBase64.replace(/^data:image\/\w+;base64,/, '');
      fs.writeFileSync(tempPng, Buffer.from(cleanBase64, 'base64'));

      await execFileAsync(
        texconvPath,
        [
          '-f',
          payload.ddsFormat,
          '-w',
          String(payload.width),
          '-h',
          String(payload.height),
          '-m',
          '1',
          '-y',
          '-o',
          workDir,
          tempPng,
        ],
        { windowsHide: true }
      );
    }

    if (!fs.existsSync(expectedDds)) {
      return {
        ok: false,
        message: 'texconv.exe did not produce a .dds output file.',
        ddsPath: null,
        ddsBytes: 0,
        target: payload.target,
      };
    }

    const ddsBytes = fs.statSync(expectedDds).size;
    const customRoot = resolveCustomImagesRoot();
    const ddsOutputCopy = path.join(customRoot, 'dds', `${safeBase}.dds`);
    fs.copyFileSync(expectedDds, ddsOutputCopy);
    appendCustomImageLog(
      `[CUSTOM_IMAGE_CONVERT] name=${safeBase} ${payload.width}x${payload.height} ${payload.ddsFormat} -> ${ddsOutputCopy} (${ddsBytes} bytes)`
    );

    if (payload.target === 'save-container') {
      // Back up 3717070\remote\ before any save-container inspection/operation
      if (discovery.userdataSavePath) {
        createSaveBackup(discovery.userdataSavePath, discovery.backupsPath, 'pre-unlocker');
      }

      // WWE 2K26 Steam Cloud save chunks in <userdata>\3717070\remote\ (contents_file_a.bin,
      // contents_file_b.bin, and 24334339_*_A/B) use an encrypted/closed format with no
      // public key or TCAW/CINT/ZLIB header; loose files in remote\custom_images\ are ignored
      // by the game. Report this block honestly instead of writing unused loose files.
      return {
        ok: false,
        message:
          'Direct Steam Cloud save injection (3717070\\remote\\) is blocked: WWE 2K26 save chunks (contents_file_a.bin / *_A) use an undocumented encrypted format. Timestamped backup created; use "Bake into mods_override.cak" instead.',
        ddsPath: null,
        ddsBytes,
        target: 'save-container',
      };
    }

    // Target: mods_override.cak
    const renderStageDir = path.join(workDir, 'render_pack', 'ui', 'renders');
    fs.mkdirSync(renderStageDir, { recursive: true });
    const slotName = payload.slotId?.trim() ? payload.slotId.trim() : safeBase;
    const stagedDds = path.join(renderStageDir, `${slotName}.dds`);
    fs.copyFileSync(expectedDds, stagedDds);

    await ingestModPackage(path.join(workDir, 'render_pack'), discovery.stagingPath);
    const bakeRes = applyModsAndBake(discovery);
    appendCustomImageLog(
      `[CUSTOM_IMAGE_PACK] slot=ui/renders/${slotName}.dds ok=${bakeRes.ok} output=${bakeRes.outputPath || 'none'}`
    );

    return {
      ok: bakeRes.ok,
      message: bakeRes.ok
        ? `Encoded ${payload.width}x${payload.height} (${payload.ddsFormat}) and injected ui/renders/${slotName}.dds (.tex + _textures.tdb) into mods\\mods_override.cak (all permanent unlocks preserved).`
        : bakeRes.message,
      ddsPath: bakeRes.outputPath,
      ddsBytes,
      target: 'mods-override-cak',
    };
  } catch (err) {
    return {
      ok: false,
      message: `Image encoding failed: ${(err as Error).message}`,
      ddsPath: null,
      ddsBytes: 0,
      target: payload.target,
    };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

export async function stageCustomImagePackage(
  discovery: SteamDiscoveryResult,
  payload: Omit<EncodeAndInjectPayload, 'target'>
): Promise<ImageInjectResult & { stagedPngPath?: string; packageDir?: string }> {
  const texconvPath = resolveTexconvPath();
  if (!texconvPath) {
    return {
      ok: false,
      message: 'texconv.exe was not found in /reference-schemas.',
      ddsPath: null,
      ddsBytes: 0,
      target: 'mods-override-cak',
    };
  }

  const root = resolveCustomImagesRoot();
  const safeBase =
    payload.fileNameBase.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'custom_image';
  const slotName = payload.slotId?.trim() ? payload.slotId.trim() : safeBase;
  const stagedPngPath = path.join(root, 'staged', `${safeBase}.png`);
  const ddsDir = path.join(root, 'dds');
  const ddsOutPath = path.join(ddsDir, `${safeBase}.dds`);
  const packageDir = path.join(root, 'mod_packages', safeBase);
  const renderDir = path.join(packageDir, 'ui', 'renders');
  fs.mkdirSync(renderDir, { recursive: true });

  const workDir = path.join(discovery.stagingPath, '_img_stage_tmp');
  fs.mkdirSync(workDir, { recursive: true });

  try {
    if (payload.ddsBase64) {
      fs.writeFileSync(ddsOutPath, Buffer.from(payload.ddsBase64, 'base64'));
    } else {
      const cleanBase64 = payload.pngBase64.replace(/^data:image\/\w+;base64,/, '');
      const pngBytes = Buffer.from(cleanBase64, 'base64');
      fs.writeFileSync(stagedPngPath, pngBytes);
      const tempPng = path.join(workDir, `${safeBase}.png`);
      fs.writeFileSync(tempPng, pngBytes);

      await execFileAsync(
        texconvPath,
        [
          '-f',
          payload.ddsFormat,
          '-w',
          String(payload.width),
          '-h',
          String(payload.height),
          '-m',
          '1',
          '-y',
          '-o',
          ddsDir,
          tempPng,
        ],
        { windowsHide: true }
      );
    }

    if (!fs.existsSync(ddsOutPath)) {
      return {
        ok: false,
        message: 'texconv.exe did not produce a .dds file in D:\\Gorilla\\custom-images\\dds.',
        ddsPath: null,
        ddsBytes: 0,
        target: 'mods-override-cak',
      };
    }

    const ddsBytes = fs.statSync(ddsOutPath).size;
    const packagedDds = path.join(renderDir, `${slotName}.dds`);
    fs.copyFileSync(ddsOutPath, packagedDds);

    const manifest = {
      name: safeBase,
      slot: `ui/renders/${slotName}.dds`,
      width: payload.width,
      height: payload.height,
      ddsFormat: payload.ddsFormat,
      ddsBytes,
      schemas: {
        ddsConverter: 'reference-schemas/100-not-tribute/Aurora-Forge-DDS-Converter',
        cakFoundry: 'reference-schemas/cak-foundry',
        loader: 'reference-schemas/loaders/Secure-DataCtrlLink-WWE2K26',
      },
      targetModsDir: discovery.gameInstallPath
        ? path.join(discovery.gameInstallPath, 'mods')
        : null,
      createdAt: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(packageDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8');

    appendCustomImageLog(
      `[CUSTOM_IMAGE_CONVERT] name=${safeBase} ${payload.width}x${payload.height} ${payload.ddsFormat} -> ${ddsOutPath} (${ddsBytes} bytes)`
    );
    appendCustomImageLog(
      `[CUSTOM_IMAGE_STAGE] package="${packageDir}" slot="ui/renders/${slotName}.dds" (mods_override.cak & ModsGoHere untouched)`
    );

    return {
      ok: true,
      message: `Staged & converted "${safeBase}" (${payload.width}x${payload.height} ${payload.ddsFormat}) in ${resolveCustomImagesRoot()} (mods_override.cak & ModsGoHere preserved).`,
      ddsPath: ddsOutPath,
      ddsBytes,
      target: 'mods-override-cak',
      stagedPngPath,
      packageDir,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Custom image staging failed: ${(err as Error).message}`,
      ddsPath: null,
      ddsBytes: 0,
      target: 'mods-override-cak',
    };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}
