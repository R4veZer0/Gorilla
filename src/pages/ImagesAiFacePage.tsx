import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Cpu,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Layers,
  Loader2,
  Power,
  RotateCcw,
  Save,
  Server,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import { HeadPreview3D } from '../components/HeadPreview3D';
import { EmulatorStatus } from '../types/gorilla';

export interface ImagePreset {
  id: string;
  label: string;
  dimensions: string;
  width: number;
  height: number;
  badgeColor: string;
  dotColor: string;
  ddsFormat: 'BC7_UNORM' | 'BC3_UNORM';
  group: string;
}

const WWE_2K_PRESETS: ImagePreset[] = [
  {
    id: 'face_photo',
    label: 'FACE PHOTO',
    dimensions: '512x512',
    width: 512,
    height: 512,
    badgeColor: 'bg-purple-500/20 text-purple-300 border-purple-500/40',
    dotColor: 'bg-purple-400',
    ddsFormat: 'BC7_UNORM',
    group: 'Face & Portrait',
  },
  {
    id: 'custom_portrait',
    label: 'CUSTOM PORTRAIT',
    dimensions: '1024x1024',
    width: 1024,
    height: 1024,
    badgeColor: 'bg-blue-600/20 text-blue-300 border-blue-500/40',
    dotColor: 'bg-blue-500',
    ddsFormat: 'BC7_UNORM',
    group: 'Face & Portrait',
  },
  {
    id: 'logo_1024',
    label: 'Standard Logo 1024',
    dimensions: '1024x1024',
    width: 1024,
    height: 1024,
    badgeColor: 'bg-white/15 text-white border-white/35',
    dotColor: 'bg-white',
    ddsFormat: 'BC7_UNORM',
    group: 'Standard Logos',
  },
  {
    id: 'logo_512',
    label: 'Standard Logo 512',
    dimensions: '512x512',
    width: 512,
    height: 512,
    badgeColor: 'bg-sky-500/20 text-sky-300 border-sky-400/40',
    dotColor: 'bg-sky-400',
    ddsFormat: 'BC7_UNORM',
    group: 'Standard Logos',
  },
  {
    id: 'logo_256',
    label: 'Standard Logo 256',
    dimensions: '256x256',
    width: 256,
    height: 256,
    badgeColor: 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40',
    dotColor: 'bg-cyan-400',
    ddsFormat: 'BC3_UNORM',
    group: 'Standard Logos',
  },
  {
    id: 'logo_128',
    label: 'Standard Logo 128',
    dimensions: '128x128',
    width: 128,
    height: 128,
    badgeColor: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40',
    dotColor: 'bg-emerald-400',
    ddsFormat: 'BC3_UNORM',
    group: 'Standard Logos',
  },
  {
    id: 'banner_1024x512',
    label: 'Banner / Apron',
    dimensions: '1024x512',
    width: 1024,
    height: 512,
    badgeColor: 'bg-yellow-400/20 text-yellow-300 border-yellow-400/40',
    dotColor: 'bg-yellow-400',
    ddsFormat: 'BC7_UNORM',
    group: 'Banners / Aprons / Trons',
  },
  {
    id: 'banner_1024x256',
    label: 'Banner / Tron',
    dimensions: '1024x256',
    width: 1024,
    height: 256,
    badgeColor: 'bg-red-500/20 text-red-300 border-red-500/40',
    dotColor: 'bg-red-500',
    ddsFormat: 'BC7_UNORM',
    group: 'Banners / Aprons / Trons',
  },
  {
    id: 'banner_1024x128',
    label: 'Banner / Ribbon',
    dimensions: '1024x128',
    width: 1024,
    height: 128,
    badgeColor: 'bg-orange-500/20 text-orange-300 border-orange-500/40',
    dotColor: 'bg-orange-500',
    ddsFormat: 'BC7_UNORM',
    group: 'Banners / Aprons / Trons',
  },
  {
    id: 'crowd_sign',
    label: 'CROWD SIGN',
    dimensions: '128x128',
    width: 128,
    height: 128,
    badgeColor: 'bg-green-800/40 text-green-300 border-green-600/50',
    dotColor: 'bg-green-700',
    ddsFormat: 'BC3_UNORM',
    group: 'Crowd',
  },
];

interface ImagesAiFacePageProps {
  isBusy: boolean;
  onNotify?: (type: 'success' | 'error', message: string) => void;
  onEncodeAndInject: (payload: {
    presetId: string;
    fileNameBase: string;
    width: number;
    height: number;
    ddsFormat: 'BC7_UNORM' | 'BC3_UNORM';
    pngBase64: string;
    ddsBase64?: string;
    target: 'save-container' | 'mods-override-cak';
    slotId?: string;
  }) => Promise<boolean>;
}

export const ImagesAiFacePage: React.FC<ImagesAiFacePageProps> = ({
  isBusy,
  onNotify,
  onEncodeAndInject,
}) => {
  const [mode, setMode] = useState<'uploader' | 'ai-face' | 'backup-dds'>('uploader');

  // Save Backups (D:\Gorilla\Backup Saves) & Batch DDS Converter state
  const [backupData, setBackupData] = useState<{
    remotePath: string | null;
    steamId: string;
    backupsRoot: string;
    gameRunning: boolean;
    backups: Array<{
      folderName: string;
      folderPath: string;
      timestamp: string;
      reason: string;
      steamId: string;
      fileCount: number;
      remotePath: string;
    }>;
  } | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [batchItems, setBatchItems] = useState<
    Array<{
      filePath: string;
      fileName: string;
      dataUrl?: string;
      categoryId: 'logo_512' | 'logo_1024' | 'banner_1024x512' | 'logo_256' | 'face_512';
    }>
  >([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchOutputDir, setBatchOutputDir] = useState<string>('custom-images/dds');
  const [logoTarget, setLogoTarget] = useState<'wwe-designs' | 'superstar-logos' | 'arena-logos'>('wwe-designs');
  const [logoSize, setLogoSize] = useState<512 | 1024>(512);
  const [logoLabel, setLogoLabel] = useState('');
  const [logoSourcePath, setLogoSourcePath] = useState('');
  const [logoSourceName, setLogoSourceName] = useState('');
  const [logoBusy, setLogoBusy] = useState(false);
  const [injectedLogos, setInjectedLogos] = useState<
    Array<{
      id: string;
      target: 'wwe-designs' | 'superstar-logos' | 'arena-logos';
      tableRel: string;
      logoId: number;
      label: string;
      vfsFolder: string;
      width: number;
      height: number;
    }>
  >([]);

  const refreshFolderBackups = useCallback(async () => {
    try {
      const [res, logos] = await Promise.all([
        window.gorilla.getFolderSaveBackups(),
        window.gorilla.listCreationLogos(),
      ]);
      setBackupData(res);
      setInjectedLogos(logos);
    } catch {
      // Ignore refresh error
    }
  }, []);

  useEffect(() => {
    if (mode === 'backup-dds') {
      refreshFolderBackups();
    }
  }, [mode, refreshFolderBackups]);

  // Part A: 10-Preset Uploader state
  const [selectedPreset, setSelectedPreset] = useState<ImagePreset>(WWE_2K_PRESETS[0]);
  const [cropMode, setCropMode] = useState<'cover' | 'contain'>('cover');
  const [ddsFormat, setDdsFormat] = useState<'BC7_UNORM' | 'BC3_UNORM'>('BC7_UNORM');
  const [slotId, setSlotId] = useState('');
  const [uploaderFileName, setUploaderFileName] = useState('custom_image');
  const [uploaderImage, setUploaderImage] = useState<HTMLImageElement | null>(null);
  const [uploaderDdsBase64, setUploaderDdsBase64] = useState<string | null>(null);
  const [imageStatus, setImageStatus] = useState<string | null>(null);
  const [emulatorStatus, setEmulatorStatus] = useState<EmulatorStatus | null>(null);
  const [emulatorBusy, setEmulatorBusy] = useState(false);
  const uploaderCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const uploaderFileInputRef = useRef<HTMLInputElement | null>(null);

  // Part B: AI Selfie-to-Wrestler Face state
  const [selfieImage, setSelfieImage] = useState<HTMLImageElement | null>(null);
  const [selfieFileName, setSelfieFileName] = useState('my_wrestler');
  const [skinWarmth, setSkinWarmth] = useState(0); // -30 to +30
  const [eyeOffsetY, setEyeOffsetY] = useState(0); // -30 to +30
  const [mouthOffsetY, setMouthOffsetY] = useState(0); // -30 to +30
  const [lightingSmooth, setLightingSmooth] = useState(45); // 0 to 100
  const [previewRev, setPreviewRev] = useState(0);
  const faceUvCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const portraitCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const selfieFileInputRef = useRef<HTMLInputElement | null>(null);

  const refreshEmulatorStatus = useCallback(async () => {
    try {
      const s = await window.gorilla.getEmulatorStatus();
      setEmulatorStatus(s);
    } catch {
      // Ignore if not ready
    }
  }, []);

  useEffect(() => {
    void refreshEmulatorStatus();
  }, [refreshEmulatorStatus]);

  useEffect(() => {
    if (!emulatorStatus?.running) return;
    const timer = setInterval(() => {
      void refreshEmulatorStatus();
    }, 2000);
    return () => clearInterval(timer);
  }, [emulatorStatus?.running, refreshEmulatorStatus]);

  const handleToggleEmulator = async () => {
    try {
      setEmulatorBusy(true);
      const res = emulatorStatus?.running
        ? await window.gorilla.stopLocalEmulator()
        : await window.gorilla.startLocalEmulator();
      setEmulatorStatus(res);
      setImageStatus(res.message);
      onNotify?.(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      const msg = `Emulator toggle failed: ${(err as Error).message}`;
      setImageStatus(msg);
      onNotify?.('error', msg);
    } finally {
      setEmulatorBusy(false);
    }
  };

  const handleStartLiveCapture = async () => {
    try {
      setEmulatorBusy(true);
      const res = await window.gorilla.startLiveCapture();
      setEmulatorStatus(res);
      setImageStatus(res.message);
      onNotify?.(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      const msg = `Live Capture failed: ${(err as Error).message}`;
      setImageStatus(msg);
      onNotify?.('error', msg);
    } finally {
      setEmulatorBusy(false);
    }
  };

  const handleSwitchCaptureToOffline = async () => {
    try {
      setEmulatorBusy(true);
      const res = await window.gorilla.switchCaptureToOffline();
      setEmulatorStatus(res);
      setImageStatus(res.message);
      onNotify?.(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      const msg = `Switch to Offline Replay failed: ${(err as Error).message}`;
      setImageStatus(msg);
      onNotify?.('error', msg);
    } finally {
      setEmulatorBusy(false);
    }
  };

  const handleStartOfflineUniverseMode = async () => {
    try {
      setEmulatorBusy(true);
      const res = await window.gorilla.startOfflineUniverseMode();
      setEmulatorStatus(res);
      setImageStatus(res.message);
      onNotify?.(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      const msg = `Offline Universe Mode failed: ${(err as Error).message}`;
      setImageStatus(msg);
      onNotify?.('error', msg);
    } finally {
      setEmulatorBusy(false);
    }
  };

  const handleLaunchWithEmulator = async () => {
    try {
      setEmulatorBusy(true);
      const res = await window.gorilla.launchGameWithEmulator();
      setImageStatus(res.message);
      onNotify?.(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      const msg = `Launch failed: ${(err as Error).message}`;
      setImageStatus(msg);
      onNotify?.('error', msg);
    } finally {
      setEmulatorBusy(false);
    }
  };

  const handleSendToEmulatorQueue = async () => {
    if (!uploaderCanvasRef.current || !uploaderImage) return;
    try {
      setEmulatorBusy(true);
      const pngBase64 = uploaderCanvasRef.current.toDataURL('image/png');
      const res = await window.gorilla.queueEmulatorImage({
        name: uploaderFileName || 'custom_image',
        width: selectedPreset.width,
        height: selectedPreset.height,
        ddsFormat,
        pngBase64,
      });
      setImageStatus(res.message);
      onNotify?.(res.ok ? 'success' : 'error', res.message);
      await refreshEmulatorStatus();
    } catch (err) {
      const msg = `Failed to queue image: ${(err as Error).message}`;
      setImageStatus(msg);
      onNotify?.('error', msg);
    } finally {
      setEmulatorBusy(false);
    }
  };

  const handleRemoveQueuedImage = async (id: string) => {
    try {
      setEmulatorBusy(true);
      const res = await window.gorilla.removeEmulatorImage(id);
      setImageStatus(res.message);
      await refreshEmulatorStatus();
    } finally {
      setEmulatorBusy(false);
    }
  };

  // Render Part A cropped/padded preview
  useEffect(() => {
    const canvas = uploaderCanvasRef.current;
    if (!canvas || !uploaderImage) return;

    canvas.width = selectedPreset.width;
    canvas.height = selectedPreset.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const imgAspect = uploaderImage.width / uploaderImage.height;
    const targetAspect = canvas.width / canvas.height;

    let drawW = canvas.width;
    let drawH = canvas.height;
    let offsetX = 0;
    let offsetY = 0;

    if (cropMode === 'cover') {
      if (imgAspect > targetAspect) {
        drawH = canvas.height;
        drawW = drawH * imgAspect;
        offsetX = (canvas.width - drawW) / 2;
      } else {
        drawW = canvas.width;
        drawH = drawW / imgAspect;
        offsetY = (canvas.height - drawH) / 2;
      }
    } else {
      if (imgAspect > targetAspect) {
        drawW = canvas.width;
        drawH = drawW / imgAspect;
        offsetY = (canvas.height - drawH) / 2;
      } else {
        drawH = canvas.height;
        drawW = drawH * imgAspect;
        offsetX = (canvas.width - drawW) / 2;
      }
    }

    ctx.drawImage(uploaderImage, offsetX, offsetY, drawW, drawH);
  }, [uploaderImage, selectedPreset, cropMode]);

  // Process Part B AI Selfie-to-Wrestler Face (512x512 UV Face + 1024x1024 Portrait)
  const processSelfiePipeline = useCallback(() => {
    if (!selfieImage) return;

    // 1. 512x512 Face Photo UV Template
    const faceCanvas = faceUvCanvasRef.current;
    if (faceCanvas) {
      faceCanvas.width = 512;
      faceCanvas.height = 512;
      const ctx = faceCanvas.getContext('2d');
      if (ctx) {
        // Neutral skin-tone base fill so edges blend seamlessly on the 3D head
        ctx.fillStyle = '#c89b7b';
        ctx.fillRect(0, 0, 512, 512);

        // Aspect-fit center crop around facial region with eye/mouth alignment
        const scale = Math.max(420 / selfieImage.width, 420 / selfieImage.height);
        const drawW = selfieImage.width * scale;
        const drawH = selfieImage.height * scale;
        const dx = (512 - drawW) / 2;
        const dy = (512 - drawH) / 2 + eyeOffsetY * 0.6 + mouthOffsetY * 0.4;

        ctx.save();
        // Oval symmetrical UV mask to remove stray background & forehead hair overlap
        ctx.beginPath();
        ctx.ellipse(256, 260, 178, 224, 0, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(selfieImage, dx, dy, drawW, drawH);
        ctx.restore();

        // Neutralize harsh directional shadows + apply skin tone warmth & lighting smoothness
        const imgData = ctx.getImageData(0, 0, 512, 512);
        const data = imgData.data;

        // Compute left-half vs right-half average luminance to balance directional shadows
        let leftLum = 0;
        let rightLum = 0;
        let leftCount = 0;
        let rightCount = 0;
        for (let y = 120; y < 380; y += 2) {
          for (let x = 110; x < 400; x += 2) {
            const idx = (y * 512 + x) * 4;
            const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
            if (x < 256) {
              leftLum += lum;
              leftCount++;
            } else {
              rightLum += lum;
              rightCount++;
            }
          }
        }
        const avgL = leftCount ? leftLum / leftCount : 128;
        const avgR = rightCount ? rightLum / rightCount : 128;
        const targetLum = (avgL + avgR) / 2;
        const smoothFactor = lightingSmooth / 100;

        for (let y = 0; y < 512; y++) {
          for (let x = 0; x < 512; x++) {
            const idx = (y * 512 + x) * 4;
            const sideBias = x < 256 ? targetLum - avgL : targetLum - avgR;
            const blendWeight = Math.max(0, 1 - Math.abs(x - 256) / 256);
            const lumShift = sideBias * smoothFactor * (0.45 + 0.55 * blendWeight);

            let r = data[idx] + lumShift + skinWarmth * 0.9;
            let g = data[idx + 1] + lumShift + skinWarmth * 0.25;
            let b = data[idx + 2] + lumShift - skinWarmth * 0.7;

            // Soft forehead hair/edge feathering
            const nx = (x - 256) / 178;
            const ny = (y - 260) / 224;
            const dist = Math.sqrt(nx * nx + ny * ny);
            if (dist > 0.78 && dist < 1.0) {
              const t = (dist - 0.78) / 0.22;
              r = r * (1 - t) + 200 * t;
              g = g * (1 - t) + 155 * t;
              b = b * (1 - t) + 123 * t;
            }

            data[idx] = Math.max(0, Math.min(255, r));
            data[idx + 1] = Math.max(0, Math.min(255, g));
            data[idx + 2] = Math.max(0, Math.min(255, b));
          }
        }
        ctx.putImageData(imgData, 0, 0);

        // Draw subtle alignment guide crosshairs for eye/nose/mouth markers (visual overlay only in UI? No, keep texture clean!)
        setPreviewRev((r) => r + 1);
      }
    }

    // 2. 1024x1024 Background-Removed Custom Portrait
    const portraitCanvas = portraitCanvasRef.current;
    if (portraitCanvas) {
      portraitCanvas.width = 1024;
      portraitCanvas.height = 1024;
      const pctx = portraitCanvas.getContext('2d');
      if (pctx) {
        pctx.clearRect(0, 0, 1024, 1024);

        const scale = Math.max(1024 / selfieImage.width, 1024 / selfieImage.height);
        const drawW = selfieImage.width * scale;
        const drawH = selfieImage.height * scale;
        const dx = (1024 - drawW) / 2;
        const dy = (1024 - drawH) / 2;

        pctx.save();
        // Subject portrait silhouette mask (head + shoulders) with clean transparent background
        pctx.beginPath();
        pctx.moveTo(140, 1024);
        pctx.quadraticCurveTo(180, 700, 360, 620);
        pctx.quadraticCurveTo(280, 460, 310, 290);
        pctx.quadraticCurveTo(350, 90, 512, 90);
        pctx.quadraticCurveTo(674, 90, 714, 290);
        pctx.quadraticCurveTo(744, 460, 664, 620);
        pctx.quadraticCurveTo(844, 700, 884, 1024);
        pctx.closePath();
        pctx.clip();
        pctx.drawImage(selfieImage, dx, dy, drawW, drawH);
        pctx.restore();
      }
    }
  }, [selfieImage, skinWarmth, eyeOffsetY, mouthOffsetY, lightingSmooth]);

  useEffect(() => {
    processSelfiePipeline();
  }, [processSelfiePipeline]);

  const applyPickedImage = (
    res: {
      ok: boolean;
      fileName?: string;
      ext?: string;
      dataUrl?: string;
      ddsBase64?: string;
      message?: string;
    },
    target: 'uploader' | 'selfie'
  ) => {
    if (!res.ok) {
      if (res.message && res.message !== 'Cancelled.') {
        setImageStatus(res.message);
        onNotify?.('error', res.message);
      }
      return;
    }

    const cleanName = res.fileName || 'custom_image';
    if (res.ddsBase64) {
      if (target === 'selfie') {
        const msg = 'AI Selfie pipeline requires .png, .jpg, or .webp (use the 10-Preset Uploader for direct .dds files).';
        setImageStatus(msg);
        onNotify?.('error', msg);
        return;
      }
      setUploaderImage(null);
      setUploaderDdsBase64(res.ddsBase64);
      setUploaderFileName(cleanName);
      setImageStatus(`Loaded pre-encoded DDS: ${cleanName}.dds`);
      return;
    }

    if (!res.dataUrl) return;
    const img = new Image();
    img.onload = () => {
      if (target === 'uploader') {
        setUploaderDdsBase64(null);
        setUploaderImage(img);
        setUploaderFileName(cleanName);
        if (img.width / Math.max(1, img.height) >= 1.5) {
          const widePreset = WWE_2K_PRESETS.find((p) => p.id === 'banner_1024x512');
          if (widePreset) {
            setSelectedPreset(widePreset);
            setDdsFormat(widePreset.ddsFormat);
          }
        }
        setImageStatus(`Loaded ${cleanName}${res.ext || ''} (${img.width}x${img.height})`);
      } else {
        setSelfieImage(img);
        setSelfieFileName(cleanName);
        setImageStatus(`Loaded selfie ${cleanName}${res.ext || ''} (${img.width}x${img.height})`);
      }
    };
    img.onerror = () => {
      const msg = `Failed to decode image "${cleanName}${res.ext || ''}".`;
      setImageStatus(msg);
      onNotify?.('error', msg);
    };
    img.src = res.dataUrl;
  };

  const handleBrowseNativeImage = async (target: 'uploader' | 'selfie') => {
    try {
      const res = await window.gorilla.pickImageFile();
      applyPickedImage(res, target);
    } catch (err) {
      const msg = `Image picker failed: ${(err as Error).message}`;
      setImageStatus(msg);
      onNotify?.('error', msg);
    }
  };

  const loadImageFile = async (file: File, target: 'uploader' | 'selfie') => {
    try {
      const droppedPath = window.gorilla.getPathForDroppedFile(file);
      if (droppedPath) {
        const res = await window.gorilla.readImageFile(droppedPath);
        applyPickedImage(res, target);
        return;
      }
    } catch {
      // Fallback to browser FileReader/ObjectURL below
    }

    if (file.name.toLowerCase().endsWith('.dds')) {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      applyPickedImage(
        { ok: true, fileName: file.name.replace(/\.[^.]+$/, ''), ext: '.dds', ddsBase64: btoa(bin) },
        target
      );
      return;
    }

    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const cleanName = file.name.replace(/\.[^.]+$/, '');
      if (target === 'uploader') {
        setUploaderDdsBase64(null);
        setUploaderImage(img);
        setUploaderFileName(cleanName);
        if (img.width / Math.max(1, img.height) >= 1.5) {
          const widePreset = WWE_2K_PRESETS.find((p) => p.id === 'banner_1024x512');
          if (widePreset) {
            setSelectedPreset(widePreset);
            setDdsFormat(widePreset.ddsFormat);
          }
        }
      } else {
        setSelfieImage(img);
        setSelfieFileName(cleanName);
      }
      setImageStatus(`Loaded ${file.name} (${img.width}x${img.height})`);
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      const msg = `Could not load image "${file.name}". Use .png, .jpg, .jpeg, .webp, or .dds.`;
      setImageStatus(msg);
      onNotify?.('error', msg);
    };
    img.src = url;
  };

  const handleInjectUploader = async (target: 'save-container' | 'mods-override-cak') => {
    if (uploaderDdsBase64) {
      await onEncodeAndInject({
        presetId: selectedPreset.id,
        fileNameBase: uploaderFileName,
        width: selectedPreset.width,
        height: selectedPreset.height,
        ddsFormat,
        pngBase64: '',
        ddsBase64: uploaderDdsBase64,
        target,
        slotId: slotId.trim() || undefined,
      });
      return;
    }
    if (!uploaderCanvasRef.current || !uploaderImage) return;
    const pngBase64 = uploaderCanvasRef.current.toDataURL('image/png');
    await onEncodeAndInject({
      presetId: selectedPreset.id,
      fileNameBase: uploaderFileName,
      width: selectedPreset.width,
      height: selectedPreset.height,
      ddsFormat,
      pngBase64,
      target,
      slotId: slotId.trim() || undefined,
    });
  };

  const handleStageCustomImagePackage = async () => {
    try {
      setEmulatorBusy(true);
      const pngBase64 = uploaderDdsBase64
        ? ''
        : uploaderCanvasRef.current?.toDataURL('image/png') || '';
      const res = await window.gorilla.stageCustomImagePackage({
        presetId: selectedPreset.id,
        fileNameBase: uploaderFileName || 'custom_image',
        width: selectedPreset.width,
        height: selectedPreset.height,
        ddsFormat,
        pngBase64,
        ddsBase64: uploaderDdsBase64 || undefined,
        slotId: slotId.trim() || undefined,
      });
      setImageStatus(res.message);
      onNotify?.(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      const msg = `Stage custom image failed: ${(err as Error).message}`;
      setImageStatus(msg);
      onNotify?.('error', msg);
    } finally {
      setEmulatorBusy(false);
    }
  };

  const handleSendAiFaceToGame = async () => {
    if (!faceUvCanvasRef.current || !portraitCanvasRef.current || !selfieImage) return;

    const facePng = faceUvCanvasRef.current.toDataURL('image/png');
    const okFace = await onEncodeAndInject({
      presetId: 'face_photo',
      fileNameBase: `${selfieFileName}_face`,
      width: 512,
      height: 512,
      ddsFormat: 'BC7_UNORM',
      pngBase64: facePng,
      target: 'save-container',
    });

    if (okFace) {
      const portraitPng = portraitCanvasRef.current.toDataURL('image/png');
      await onEncodeAndInject({
        presetId: 'custom_portrait',
        fileNameBase: `${selfieFileName}_portrait`,
        width: 1024,
        height: 1024,
        ddsFormat: 'BC7_UNORM',
        pngBase64: portraitPng,
        target: 'save-container',
      });
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-8">
      {/* Header + Mode Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-white">Images & AI Face Studio</h1>
          <p className="text-xs text-white/60 mt-1">
            Offline 10-preset DDS encoder (<code className="text-white/85">texconv.exe</code>) and local AI Selfie-to-Wrestler Face generator.
          </p>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-[#272727] border border-white/[0.08]">
          <button
            type="button"
            onClick={() => setMode('uploader')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
              mode === 'uploader'
                ? 'bg-[#60CDFF] text-[#111111]'
                : 'text-white/75 hover:text-white'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Image Uploader (10 Presets)</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('ai-face')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
              mode === 'ai-face'
                ? 'bg-[#60CDFF] text-[#111111]'
                : 'text-white/75 hover:text-white'
            }`}
          >
            <Wand2 className="w-3.5 h-3.5" />
            <span>AI Selfie-to-Wrestler Face</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('backup-dds')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
              mode === 'backup-dds'
                ? 'bg-[#60CDFF] text-[#111111]'
                : 'text-white/75 hover:text-white'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>Save Backups &amp; Batch DDS</span>
          </button>
        </div>
      </div>

      {/* PART A: OFFLINE WWE 2K IMAGE UPLOADER (10-PRESET SYSTEM) */}
      {mode === 'uploader' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* 10 Color-Coded Preset Slots */}
          <div className="lg:col-span-5 rounded-2xl bg-[#272727] border border-white/[0.08] p-4 shadow-fluent space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-white/55 px-1">
              WWE 2K26 Image Presets (10 Slots)
            </h2>
            <div className="space-y-1.5">
              {WWE_2K_PRESETS.map((preset) => {
                const isSelected = selectedPreset.id === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setSelectedPreset(preset);
                      setDdsFormat(preset.ddsFormat);
                    }}
                    className={`w-full px-3 py-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
                      isSelected
                        ? 'bg-white/[0.09] border-[#60CDFF]/60 shadow-sm'
                        : 'bg-white/[0.02] border-white/[0.06] hover:bg-white/[0.05]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${preset.dotColor}`} />
                      <span className="text-xs font-semibold text-white truncate">
                        {preset.label}
                      </span>
                    </div>
                    <span
                      className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border shrink-0 ${preset.badgeColor}`}
                    >
                      {preset.dimensions}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Crop/Pad Canvas & DDS Injection Controls */}
          <div className="lg:col-span-7 rounded-2xl bg-[#272727] border border-white/[0.08] p-6 shadow-fluent flex flex-col justify-between gap-5">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <span
                    className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${selectedPreset.badgeColor}`}
                  >
                    {selectedPreset.label} • {selectedPreset.dimensions}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCropMode(cropMode === 'cover' ? 'contain' : 'cover')}
                    className="px-2.5 py-1 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[11px] font-medium text-white/85"
                  >
                    Fit: {cropMode === 'cover' ? 'Auto-Crop' : 'Pad Transparent'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDdsFormat(ddsFormat === 'BC7_UNORM' ? 'BC3_UNORM' : 'BC7_UNORM')
                    }
                    className="px-2.5 py-1 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[11px] font-mono font-semibold text-[#60CDFF]"
                  >
                    {ddsFormat}
                  </button>
                </div>
              </div>

              {/* Dropzone & Canvas Preview */}
              <input
                ref={uploaderFileInputRef}
                type="file"
                accept=".png,.jpg,.jpeg,.webp,.dds,image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) loadImageFile(file, 'uploader');
                  e.target.value = '';
                }}
                className="hidden"
              />

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const file = e.dataTransfer.files?.[0];
                  if (file) loadImageFile(file, 'uploader');
                }}
                onClick={() => handleBrowseNativeImage('uploader')}
                className="rounded-xl border-2 border-dashed border-white/[0.15] hover:border-[#60CDFF]/60 bg-[#1B1B1B] p-4 flex flex-col items-center justify-center min-h-[260px] cursor-pointer transition-colors"
              >
                {uploaderImage ? (
                  <canvas
                    ref={uploaderCanvasRef}
                    className="max-h-56 max-w-full rounded-lg border border-white/[0.1] bg-[repeating-conic-gradient(#262626_0%_25%,#1e1e1e_0%_50%)] bg-[length:16px_16px]"
                  />
                ) : uploaderDdsBase64 ? (
                  <div className="text-center space-y-2">
                    <CheckCircle2 className="w-8 h-8 text-[#6CCB5F] mx-auto" />
                    <p className="text-xs font-semibold text-white">
                      Ready: {uploaderFileName}.dds
                    </p>
                    <p className="text-[11px] text-white/50">
                      Direct DDS texture loaded — ready to inject into Save Container or mods_override.cak
                    </p>
                  </div>
                ) : (
                  <div className="text-center space-y-2">
                    <Upload className="w-8 h-8 text-[#60CDFF] mx-auto" />
                    <p className="text-xs font-semibold text-white">
                      Click to Browse (.png, .jpg, .webp, .dds) or Drop Image Here
                    </p>
                    <p className="text-[11px] text-white/50">
                      Automatically cropped/padded to {selectedPreset.dimensions} and encoded via texconv.exe
                    </p>
                  </div>
                )}
              </div>

              {imageStatus && (
                <p className="text-[11px] text-[#60CDFF] font-medium">{imageStatus}</p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-white/60 mb-1">
                    Image Name
                  </label>
                  <input
                    type="text"
                    value={uploaderFileName}
                    onChange={(e) => setUploaderFileName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#1C1C1C] border border-white/[0.1] text-xs text-white focus:outline-none focus:border-[#60CDFF]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-white/60 mb-1">
                    Superstar / Arena Slot ID (for CAK bake)
                  </label>
                  <input
                    type="text"
                    value={slotId}
                    onChange={(e) => setSlotId(e.target.value)}
                    placeholder="e.g. 9000 (optional)"
                    className="w-full px-3 py-2 rounded-lg bg-[#1C1C1C] border border-white/[0.1] text-xs text-white font-mono focus:outline-none focus:border-[#60CDFF]"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="button"
                disabled={isBusy || emulatorBusy || !uploaderImage}
                onClick={handleSendToEmulatorQueue}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#6CCB5F] hover:bg-[#7AD66E] text-[#111111] text-xs font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {emulatorBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Server className="w-4 h-4" />}
                <span>Send to Local Image Manager (Offline Incoming Queue)</span>
              </button>

              <button
                type="button"
                disabled={isBusy || emulatorBusy || (!uploaderImage && !uploaderDdsBase64)}
                onClick={handleStageCustomImagePackage}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-purple-500/25 hover:bg-purple-500/35 border border-purple-400/40 text-purple-100 text-xs font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                title="Converts via reference-schemas/texconv.exe and stages DDS + mod package under D:\Gorilla\custom-images without modifying mods_override.cak or ModsGoHere"
              >
                {emulatorBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                <span>Stage DDS &amp; Mod Package (custom-images)</span>
              </button>

              <button
                type="button"
                disabled={isBusy || (!uploaderImage && !uploaderDdsBase64)}
                onClick={() => handleInjectUploader('mods-override-cak')}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#60CDFF] hover:bg-[#75D4FF] text-[#111111] text-xs font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Layers className="w-4 h-4" />}
                <span>Bake Superstar Menu Render into mods_override.cak</span>
              </button>

              <button
                type="button"
                disabled={isBusy || (!uploaderImage && !uploaderDdsBase64)}
                onClick={() => handleInjectUploader('save-container')}
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.12] text-white text-xs font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Save className="w-4 h-4 text-[#60CDFF]" />
                <span>Backup Save</span>
              </button>
            </div>
            <p className="text-[11px] text-white/55">
              <strong className="text-white/80">mods_override.cak</strong> injects <strong>Superstar Menu Renders</strong> (<code>ui/renders/&lt;superstar&gt;.dds</code>). WWE 2K26&apos;s encrypted Steam Cloud <strong>Custom Images</strong> save menu (<code>512x512</code> / <code>1024x512</code>) uses the <strong>Local Server Emulator</strong> below.
            </p>

            {/* Local Server Emulator (Record & Offline Replay) */}
            <div className="rounded-xl bg-[#1C1C1C] border border-white/[0.08] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <Server className="w-4 h-4 text-[#6CCB5F]" />
                    <span>Local Server Emulator (127.0.0.1:80 &amp; :443)</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        emulatorStatus?.mode === 'record'
                          ? 'bg-red-500/20 text-red-300'
                          : emulatorStatus?.running
                          ? 'bg-[#6CCB5F]/20 text-[#6CCB5F]'
                          : 'bg-white/10 text-white/60'
                      }`}
                    >
                      {emulatorStatus?.mode === 'record'
                        ? 'RECORDING LIVE'
                        : emulatorStatus?.running
                        ? 'OFFLINE REPLAY'
                        : 'STOPPED'}
                    </span>
                  </div>
                  <p className="text-[11px] text-white/50 mt-0.5">
                    Captured schemas: <strong>{emulatorStatus?.capturedCount ?? 0}</strong> &bull; Log:{' '}
                    <code>{emulatorStatus?.logPath || 'D:\\Gorilla\\logs\\emulator_traffic.log'}</code>
                  </p>
                  {emulatorStatus?.running && (
                    <p className="text-[11px] text-[#60CDFF] mt-1 font-mono">
                      Requests: {emulatorStatus.requestCount}
                      {emulatorStatus.lastEndpoint ? ` | Last: ${emulatorStatus.lastEndpoint}` : ''}
                      {emulatorStatus.vanillaBackupActive ? ' | Vanilla Capture Mode (Mods Backed Up)' : ''}
                      {emulatorStatus.lastTlsError ? ` | TLS Error: ${emulatorStatus.lastTlsError}` : ''}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {emulatorStatus?.mode === 'record' ? (
                    <button
                      type="button"
                      disabled={emulatorBusy}
                      onClick={handleSwitchCaptureToOffline}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-[#60CDFF] hover:bg-[#75D4FF] text-[#111111]"
                    >
                      {emulatorBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Power className="w-3.5 h-3.5" />}
                      <span>Stop Recording &amp; Switch to Offline Emulator</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={emulatorBusy}
                      onClick={handleStartLiveCapture}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-amber-400/20 hover:bg-amber-400/30 text-amber-200 border border-amber-400/40"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>Record Live Session (Vanilla)</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={emulatorBusy}
                    onClick={handleToggleEmulator}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors ${
                      emulatorStatus?.running
                        ? 'bg-red-500/20 hover:bg-red-500/30 text-red-300 border border-red-500/40'
                        : 'bg-[#6CCB5F] hover:bg-[#7AD66E] text-[#111111]'
                    }`}
                  >
                    {emulatorBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Power className="w-3.5 h-3.5" />}
                    <span>{emulatorStatus?.running ? 'Stop Emulator' : 'Start Offline Replay'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={emulatorBusy}
                    onClick={handleStartOfflineUniverseMode}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-purple-500/20 hover:bg-purple-500/30 text-purple-200 border border-purple-400/40"
                    title="Runs Offline Replay with dinput8.dll & mods_override.cak active and external 2K IPs blocked for Universe, Exhibition, and Image Manager"
                  >
                    <span>Offline Universe Mode (Mods Active)</span>
                  </button>

                  <button
                    type="button"
                    disabled={emulatorBusy || !emulatorStatus?.running}
                    onClick={handleLaunchWithEmulator}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-[#60CDFF] hover:bg-[#75D4FF] text-[#111111] disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <span>Launch WWE 2K26 (With Local Emulator)</span>
                  </button>
                </div>
              </div>
              <p className="text-[11px] text-white/45">
                Offline Universe Mode &amp; Offline Replay keep <strong>Universe Mode</strong>, <strong>Exhibition</strong>, and <strong>Image Manager</strong> running 100% offline with mods active (MyFaction, The Island, and Community Creations require live 2K servers).
              </p>

              {emulatorStatus && emulatorStatus.queuedImages.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
                  <div className="text-[11px] font-semibold text-white/60">
                    Incoming Queue ({emulatorStatus.queuedImages.length})
                  </div>
                  {emulatorStatus.queuedImages.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-[#252525] text-xs"
                    >
                      <span className="text-white truncate">
                        {item.name} ({item.width}x{item.height}, {item.ddsFormat})
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveQueuedImage(item.id)}
                        disabled={emulatorBusy}
                        className="p-1 rounded text-white/50 hover:text-red-400"
                        title="Remove from queue"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* PART B: AI SELFIE-TO-WRESTLER FACE GENERATOR */}
      {mode === 'ai-face' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Controls & Sliders */}
          <div className="lg:col-span-5 rounded-2xl bg-[#272727] border border-white/[0.08] p-5 shadow-fluent space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-[#60CDFF]" />
                <h2 className="text-sm font-semibold text-white">Local AI Face Pipeline</h2>
              </div>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#6CCB5F]/15 text-[#6CCB5F]">
                100% Offline
              </span>
            </div>

            <input
              ref={selfieFileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) loadImageFile(file, 'selfie');
                e.target.value = '';
              }}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => handleBrowseNativeImage('selfie')}
              className="w-full py-3 px-4 rounded-xl border border-dashed border-white/[0.2] hover:border-[#60CDFF] bg-[#1C1C1C] flex items-center justify-center gap-2 text-xs font-semibold text-white transition-colors"
            >
              <Camera className="w-4 h-4 text-[#60CDFF]" />
              <span>{selfieImage ? `Loaded: ${selfieFileName}` : 'Upload Selfie or Portrait Photo'}</span>
            </button>

            <div className="space-y-3 pt-1">
              <SliderControl
                label="Skin Tone Warmth"
                value={skinWarmth}
                min={-30}
                max={30}
                onChange={setSkinWarmth}
              />
              <SliderControl
                label="Eye Anchor Alignment"
                value={eyeOffsetY}
                min={-30}
                max={30}
                onChange={setEyeOffsetY}
              />
              <SliderControl
                label="Mouth Anchor Alignment"
                value={mouthOffsetY}
                min={-30}
                max={30}
                onChange={setMouthOffsetY}
              />
              <SliderControl
                label="Shadow & Lighting Smoothness"
                value={lightingSmooth}
                min={0}
                max={100}
                onChange={setLightingSmooth}
              />
            </div>

            <div className="pt-2">
              <button
                type="button"
                disabled={isBusy || !selfieImage}
                onClick={handleSendAiFaceToGame}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#60CDFF] hover:bg-[#75D4FF] text-[#111111] text-xs font-bold shadow-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {isBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                <span>Send to Game (512 Face + 1024 Portrait)</span>
              </button>
            </div>
          </div>

          {/* Interactive 3D Head Preview + Generated Textures */}
          <div className="lg:col-span-7 rounded-2xl bg-[#272727] border border-white/[0.08] p-5 shadow-fluent space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">
                Interactive 3D Head & UV Preview
              </h3>
              {selfieImage && (
                <span className="inline-flex items-center gap-1 text-[11px] text-[#6CCB5F]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>UV Aligned</span>
                </span>
              )}
            </div>

            <HeadPreview3D faceCanvas={faceUvCanvasRef.current} revision={previewRev} />

            <div className="grid grid-cols-2 gap-4">
              <div className="rounded-xl bg-[#1A1A1A] border border-white/[0.08] p-3 text-center space-y-2">
                <div className="text-[11px] font-semibold text-purple-300">
                  FACE PHOTO UV (512x512)
                </div>
                <canvas
                  ref={faceUvCanvasRef}
                  className="w-32 h-32 mx-auto rounded-lg border border-white/[0.1] bg-[#141414]"
                />
              </div>

              <div className="rounded-xl bg-[#1A1A1A] border border-white/[0.08] p-3 text-center space-y-2">
                <div className="text-[11px] font-semibold text-blue-300">
                  CUSTOM PORTRAIT (1024x1024)
                </div>
                <canvas
                  ref={portraitCanvasRef}
                  className="w-32 h-32 mx-auto rounded-lg border border-white/[0.1] bg-[repeating-conic-gradient(#262626_0%_25%,#1e1e1e_0%_50%)] bg-[length:12px_12px]"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PART C: SAVE BACKUP MANAGER (D:\Gorilla\Backup Saves) & BATCH DDS CONVERTER */}
      {mode === 'backup-dds' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Batch texconv.exe DDS Converter */}
          <div className="lg:col-span-6 rounded-2xl bg-[#272727] border border-white/[0.08] p-5 shadow-fluent space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-white">Offline Batch DDS Converter (texconv.exe)</h2>
                <p className="text-xs text-white/60 mt-0.5">
                  Converts .png, .jpg, .webp, and .dds images to WWE 2K26 DDS dimensions in {batchOutputDir}.
                </p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const res = await window.gorilla.pickMultiImageFiles();
                  if (!res.ok || !res.files.length) return;
                  const next = res.files
                    .filter((f) => f.ok && f.filePath)
                    .map((f) => ({
                      filePath: f.filePath!,
                      fileName: `${f.fileName || 'image'}${f.ext || ''}`,
                      dataUrl: f.dataUrl,
                      categoryId: 'logo_512' as const,
                    }));
                  setBatchItems((prev) => [...prev, ...next]);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#60CDFF] text-[#111111] text-xs font-semibold hover:bg-[#77d5ff] transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Add Images</span>
              </button>
            </div>

            {batchItems.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/15 bg-[#1D1D1D] p-6 text-center text-xs text-white/55">
                Click &ldquo;Add Images&rdquo; to queue .png, .jpg, or .dds files for batch DDS conversion (512x512, 1024x1024, 1024x512, 256x256).
              </div>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {batchItems.map((item, idx) => (
                  <div
                    key={`${item.filePath}_${idx}`}
                    className="flex items-center gap-3 p-2.5 rounded-xl bg-[#1D1D1D] border border-white/[0.08]"
                  >
                    {item.dataUrl ? (
                      <img src={item.dataUrl} alt={item.fileName} className="w-10 h-10 rounded object-cover bg-black/40" />
                    ) : (
                      <div className="w-10 h-10 rounded bg-white/5 flex items-center justify-center text-[10px] text-white/50">
                        DDS
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-medium text-white truncate">{item.fileName}</div>
                      <select
                        value={item.categoryId}
                        onChange={(e) => {
                          const val = e.target.value as typeof item.categoryId;
                          setBatchItems((prev) =>
                            prev.map((it, i) => (i === idx ? { ...it, categoryId: val } : it))
                          );
                        }}
                        className="mt-1 w-full rounded bg-[#272727] border border-white/10 text-[11px] text-white px-2 py-1"
                      >
                        <option value="logo_512">512x512 Logo (BC7)</option>
                        <option value="logo_1024">1024x1024 High-Res Logo (BC7)</option>
                        <option value="banner_1024x512">1024x512 Banner / Apron (BC7)</option>
                        <option value="logo_256">256x256 Small Logo (BC3)</option>
                        <option value="face_512">512x512 Face Photo (BC7)</option>
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => setBatchItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1.5 rounded-lg text-white/50 hover:text-red-400 hover:bg-white/5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              disabled={batchBusy || batchItems.length === 0}
              onClick={async () => {
                setBatchBusy(true);
                try {
                  const presetMap = {
                    logo_512: { category: '512x512 Logo', width: 512, height: 512, ddsFormat: 'BC7_UNORM' as const },
                    logo_1024: { category: '1024x1024 High-Res Logo', width: 1024, height: 1024, ddsFormat: 'BC7_UNORM' as const },
                    banner_1024x512: { category: '1024x512 Banner/Apron', width: 1024, height: 512, ddsFormat: 'BC7_UNORM' as const },
                    logo_256: { category: '256x256 Small Logo', width: 256, height: 256, ddsFormat: 'BC3_UNORM' as const },
                    face_512: { category: '512x512 Face Photo', width: 512, height: 512, ddsFormat: 'BC7_UNORM' as const },
                  };
                  const payload = batchItems.map((it) => ({
                    filePath: it.filePath,
                    ...presetMap[it.categoryId],
                  }));
                  const res = await window.gorilla.batchConvertDds(payload);
                  setBatchOutputDir(res.outputDir);
                  onNotify?.(res.ok ? 'success' : 'error', res.message);
                } finally {
                  setBatchBusy(false);
                }
              }}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#60CDFF] text-[#111111] text-xs font-semibold disabled:opacity-40 hover:bg-[#77d5ff] transition-colors"
            >
              {batchBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Layers className="w-4 h-4" />}
              <span>Batch Convert {batchItems.length} Image(s) to DDS</span>
            </button>
          </div>

          {/* Save Backup Manager (D:\Gorilla\Backup Saves) */}
          <div className="lg:col-span-6 rounded-2xl bg-[#272727] border border-white/[0.08] p-5 shadow-fluent space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-white">Save Backup &amp; Restore Manager</h2>
                <p className="text-xs text-white/60 mt-0.5 truncate" title={backupData?.remotePath || ''}>
                  Target: {backupData?.remotePath || 'Scanning Steam 3717070\\remote...'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => window.gorilla.openBackupSavesFolder()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 text-white text-xs font-medium hover:bg-white/15 transition-colors shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Open Backup Saves Folder</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={backupBusy}
                onClick={async () => {
                  setBackupBusy(true);
                  try {
                    const res = await window.gorilla.createFolderSaveBackup('Manual Backup');
                    setBackupData((prev) => (prev ? { ...prev, backups: res.backups } : prev));
                    onNotify?.(res.ok ? 'success' : 'error', res.message);
                  } finally {
                    setBackupBusy(false);
                  }
                }}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-xs font-semibold hover:bg-emerald-500/30 transition-colors"
              >
                {backupBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>Create Manual Backup Now</span>
              </button>
              <button
                type="button"
                onClick={refreshFolderBackups}
                className="px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white/75 hover:text-white"
              >
                Refresh
              </button>
            </div>

            {backupData?.gameRunning && (
              <div className="rounded-lg bg-amber-500/15 border border-amber-400/30 px-3 py-2 text-[11px] text-amber-200">
                WWE2K26_x64.exe is running — close the game before restoring a backup.
              </div>
            )}

            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {!backupData || backupData.backups.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/15 bg-[#1D1D1D] p-5 text-center text-xs text-white/55">
                  No snapshots in D:\Gorilla\Backup Saves yet. Click &ldquo;Create Manual Backup Now&rdquo;.
                </div>
              ) : (
                backupData.backups.map((b) => (
                  <div
                    key={b.folderName}
                    className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#1D1D1D] border border-white/[0.08]"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">{b.folderName}</div>
                      <div className="text-[11px] text-white/55">
                        {b.reason} &middot; {b.fileCount} files &middot; Steam {b.steamId}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={backupBusy}
                      onClick={async () => {
                        setBackupBusy(true);
                        try {
                          const res = await window.gorilla.restoreFolderSaveBackup(b.folderName);
                          setBackupData((prev) => (prev ? { ...prev, backups: res.backups } : prev));
                          onNotify?.(res.ok ? 'success' : 'error', res.message);
                        } finally {
                          setBackupBusy(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#60CDFF]/15 border border-[#60CDFF]/35 text-[#60CDFF] text-xs font-semibold hover:bg-[#60CDFF]/25 transition-colors shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Restore</span>
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Creation Suite Logos (Append-Only mods_override.cak Injector) */}
          <div className="lg:col-span-12 rounded-2xl bg-[#272727] border border-white/[0.08] p-5 shadow-fluent space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-white">Creation Suite Logos (Append-Only mods_override.cak)</h2>
                <p className="text-xs text-white/60 mt-0.5">
                  Adds brand-new custom .png/.jpg/.dds logos into WWE Designs, Superstar Logos, or Arena Logos without replacing stock logos or modifying 3717070\remote.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-white/65 mb-1">Target Tab</label>
                <select
                  value={logoTarget}
                  onChange={(e) => setLogoTarget(e.target.value as typeof logoTarget)}
                  className="w-full rounded-lg bg-[#1D1D1D] border border-white/10 text-xs text-white px-2.5 py-2"
                >
                  <option value="wwe-designs">WWE Designs (WWEDesigns.jsfb)</option>
                  <option value="superstar-logos">Superstar Logos (SuperstarLogos.jsfb)</option>
                  <option value="arena-logos">Arena Logos (ArenaLogos.jsfb)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-white/65 mb-1">DDS Resolution</label>
                <select
                  value={logoSize}
                  onChange={(e) => setLogoSize(Number(e.target.value) as 512 | 1024)}
                  className="w-full rounded-lg bg-[#1D1D1D] border border-white/10 text-xs text-white px-2.5 py-2"
                >
                  <option value={512}>512x512 (BC7)</option>
                  <option value={1024}>1024x1024 (BC7)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-white/65 mb-1">Custom Display Name</label>
                <input
                  type="text"
                  value={logoLabel}
                  onChange={(e) => setLogoLabel(e.target.value)}
                  placeholder="e.g. MY CUSTOM LOGO"
                  className="w-full rounded-lg bg-[#1D1D1D] border border-white/10 text-xs text-white px-2.5 py-2"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-white/65 mb-1">Source Image (.png/.jpg/.dds)</label>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await window.gorilla.pickImageFile();
                    if (res.ok && res.filePath) {
                      setLogoSourcePath(res.filePath);
                      setLogoSourceName(`${res.fileName || 'logo'}${res.ext || ''}`);
                      if (!logoLabel.trim() && res.fileName) {
                        setLogoLabel(res.fileName.toUpperCase());
                      }
                    }
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-white/10 border border-white/10 text-xs text-white px-3 py-2 hover:bg-white/15 truncate"
                >
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{logoSourceName || 'Choose Image...'}</span>
                </button>
              </div>
            </div>

            <button
              type="button"
              disabled={logoBusy || !logoSourcePath}
              onClick={async () => {
                setLogoBusy(true);
                try {
                  const res = await window.gorilla.injectCreationLogo({
                    sourcePath: logoSourcePath,
                    label: logoLabel,
                    target: logoTarget,
                    size: logoSize,
                  });
                  setInjectedLogos(res.logos);
                  if (res.ok) {
                    setLogoSourcePath('');
                    setLogoSourceName('');
                    setLogoLabel('');
                  }
                  onNotify?.(res.ok ? 'success' : 'error', res.message);
                } finally {
                  setLogoBusy(false);
                }
              }}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#60CDFF] text-[#111111] text-xs font-semibold disabled:opacity-40 hover:bg-[#77d5ff] transition-colors"
            >
              {logoBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>Add to Creation Suite Logos (mods_override.cak)</span>
            </button>

            <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
              {injectedLogos.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/15 bg-[#1D1D1D] p-4 text-center text-xs text-white/55">
                  No custom Creation Suite logos injected into mods_override.cak yet.
                </div>
              ) : (
                injectedLogos.map((logo) => (
                  <div
                    key={logo.id}
                    className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#1D1D1D] border border-white/[0.08]"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">
                        {logo.label} <span className="text-[#60CDFF]">(#{logo.logoId})</span>
                      </div>
                      <div className="text-[11px] text-white/55 truncate">
                        {logo.tableRel} &middot; {logo.width}x{logo.height} &middot; {logo.vfsFolder}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={logoBusy}
                      onClick={async () => {
                        setLogoBusy(true);
                        try {
                          const res = await window.gorilla.removeCreationLogo(logo.id);
                          setInjectedLogos(res.logos);
                          onNotify?.(res.ok ? 'success' : 'error', res.message);
                        } finally {
                          setLogoBusy(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/15 border border-red-400/35 text-red-300 text-xs font-semibold hover:bg-red-500/25 transition-colors shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface SliderControlProps {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (val: number) => void;
}

const SliderControl: React.FC<SliderControlProps> = ({ label, value, min, max, onChange }) => (
  <div>
    <div className="flex items-center justify-between text-[11px] mb-1">
      <span className="text-white/75 font-medium">{label}</span>
      <span className="font-mono text-[#60CDFF]">{value}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full accent-[#60CDFF] cursor-pointer"
    />
  </div>
);
