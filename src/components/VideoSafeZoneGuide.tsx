import React, { useMemo } from 'react';
import { Download, Info, Loader2, Maximize2 } from 'lucide-react';
import { VideoCategory, VideoScalingMode } from '../types/gorilla';

interface ChannelInfo {
  id: VideoCategory;
  label: string;
  bk2Filename: string;
  width: number;
  height: number;
  note: string;
}

interface VideoSafeZoneGuideProps {
  channel: ChannelInfo;
  scalingMode: VideoScalingMode;
  previewImageUrl: string | null;
  previewLoading: boolean;
  sourceDims: { width: number; height: number } | null;
}

interface SafeZoneBox {
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  summary: string;
  isCropped: boolean;
}

function computeSafeZoneBox(width: number, height: number, mode: VideoScalingMode): SafeZoneBox {
  const srcAspect = 16 / 9;
  const targetAspect = width / Math.max(1, height);

  if (mode === 'stretch') {
    return {
      xPct: 0,
      yPct: 0,
      wPct: 100,
      hPct: 100,
      summary: `Stretch to Fill uses 100% of the 16:9 frame and stretches it directly to ${width}x${height}.`,
      isCropped: false,
    };
  }

  if (mode === 'letterbox') {
    return {
      xPct: 0,
      yPct: 0,
      wPct: 100,
      hPct: 100,
      summary: `Fit Inside / Letterbox keeps 100% of your 16:9 frame visible and pads black bars to fit ${width}x${height}.`,
      isCropped: false,
    };
  }

  // Smart Fill / Center-Crop
  if (targetAspect >= srcAspect) {
    const hPct = Math.min(100, (srcAspect / targetAspect) * 100);
    const yPct = (100 - hPct) / 2;
    return {
      xPct: 0,
      yPct,
      wPct: 100,
      hPct,
      summary: `16:9 Smart Fill keeps the middle ~${hPct.toFixed(1)}% vertical ribbon (${width}x${height}).`,
      isCropped: hPct < 99.5,
    };
  }

  const wPct = Math.min(100, (targetAspect / srcAspect) * 100);
  const xPct = (100 - wPct) / 2;
  return {
    xPct,
    yPct: 0,
    wPct,
    hPct: 100,
    summary: `16:9 Smart Fill keeps the middle ~${wPct.toFixed(1)}% horizontal column (${width}x${height}).`,
    isCropped: wPct < 99.5,
  };
}

function getChannelDesignTip(channel: ChannelInfo): { headline: string; body: string } {
  switch (channel.id) {
    case 'titantron':
      return {
        headline: 'Widescreen Framing & Title-Safe Area',
        body: 'Standard 16:9 widescreen framing; keep main logos and text inside the inner 90% title-safe zone so edge bezels never clip your graphics.',
      };
    case 'stage_ramp':
      return {
        headline: '1:1 Square Stage & Ramp Texture Atlas',
        body: `Stage.bk2 (${channel.width} x ${channel.height}) is a 1:1 square texture atlas shared across the entrance ramp floor, main stage wall, and side LED panels. Fill the full ${channel.width} x ${channel.height} square with motion graphics and keep main logos centered so different arena stage layouts never clip them.`,
      };
    case 'banner':
      return {
        headline: 'Ultra-Wide Overhead Ribbon Strip',
        body: `Ultra-wide overhead strip; design either at exact native ${channel.width}x${channel.height} or keep all logos/text inside the thin horizontal center band of a 16:9 timeline.`,
      };
    case 'barricade':
      return {
        headline: 'Multi-Wall Ringside Tiling Tip',
        body: 'Wraps around multiple ringside walls; tile/repeat your logo 2 to 4 times evenly across the width separated by motion graphics so a single logo does not bend awkwardly at barricade corners.',
      };
    case 'ring_apron':
    case 'ring_post':
      return {
        headline: 'Shared Apron & Rotated LED Ring Posts',
        body: `WWE 2K26 uses Apron.bk2 (${channel.width} x ${channel.height} landscape) for both the ring apron skirt and the 4 LED ring posts (where the arena rotates the strip vertically). Tile your logo 2 to 3 times horizontally across the ${channel.width} x ${channel.height} strip so it reads cleanly on both the apron and the posts.`,
      };
  }
}

export const VideoSafeZoneGuide: React.FC<VideoSafeZoneGuideProps> = ({
  channel,
  scalingMode,
  previewImageUrl,
  previewLoading,
  sourceDims,
}) => {
  const safeBox = useMemo(
    () => computeSafeZoneBox(channel.width, channel.height, scalingMode),
    [channel.width, channel.height, scalingMode]
  );

  const tip = useMemo(() => getChannelDesignTip(channel), [channel]);

  const handleDownloadPngGuide = () => {
    const W = 1920;
    const H = 1080;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const sx = (safeBox.xPct / 100) * W;
    const sy = (safeBox.yPct / 100) * H;
    const sw = (safeBox.wPct / 100) * W;
    const sh = (safeBox.hPct / 100) * H;

    // Shade the full 16:9 canvas with semi-transparent red/dark tint, then clear the safe zone
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(185, 28, 28, 0.36)';
    ctx.fillRect(0, 0, W, H);
    ctx.clearRect(sx, sy, sw, sh);

    // Subtle dark vignette on cropped regions for higher contrast in video editors
    if (safeBox.isCropped) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
      if (sy > 0) ctx.fillRect(0, 0, W, sy);
      if (sy + sh < H) ctx.fillRect(0, sy + sh, W, H - (sy + sh));
      if (sx > 0) ctx.fillRect(0, sy, sx, sh);
      if (sx + sw < W) ctx.fillRect(sx + sw, sy, W - (sx + sw), sh);
    }

    // Crisp neon safe-zone border
    ctx.strokeStyle = '#6CCB5F';
    ctx.lineWidth = 4;
    ctx.strokeRect(sx + 2, sy + 2, Math.max(4, sw - 4), Math.max(4, sh - 4));

    // Inner 90% title-safe dashed guide
    const ix = sx + sw * 0.05;
    const iy = sy + sh * 0.05;
    const iw = sw * 0.9;
    const ih = sh * 0.9;
    ctx.save();
    ctx.setLineDash([14, 10]);
    ctx.strokeStyle = 'rgba(96, 205, 255, 0.85)';
    ctx.lineWidth = 2;
    ctx.strokeRect(ix, iy, iw, ih);
    ctx.restore();

    // Label pill
    const labelText = `Gorilla ${channel.label} Safe-Zone (${channel.width}x${channel.height} • ${scalingMode})`;
    ctx.font = 'bold 28px "Segoe UI", Arial, sans-serif';
    const textW = ctx.measureText(labelText).width;
    const pillX = Math.max(20, sx + 16);
    const pillY = sy >= 56 ? sy - 48 : sy + 16;
    ctx.fillStyle = 'rgba(17, 17, 17, 0.85)';
    ctx.fillRect(pillX, pillY, textW + 28, 40);
    ctx.strokeStyle = '#6CCB5F';
    ctx.lineWidth = 2;
    ctx.strokeRect(pillX, pillY, textW + 28, 40);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(labelText, pillX + 14, pillY + 29);

    const fileTag = channel.label.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    const dataUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `Gorilla_${fileTag}_16x9_SafeZone.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className="rounded-xl bg-[#161616] border border-white/[0.08] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Maximize2 className="w-4 h-4 text-[#60CDFF]" />
          <span className="text-xs font-semibold text-white">
            Screen Dimensions &amp; 16:9 Safe-Zone Design Guide
          </span>
          {sourceDims && (
            <span className="px-2 py-0.5 rounded bg-white/[0.06] text-[10px] font-mono text-white/75">
              Source: {sourceDims.width}x{sourceDims.height}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={handleDownloadPngGuide}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#60CDFF]/15 hover:bg-[#60CDFF]/25 border border-[#60CDFF]/30 text-[11px] font-semibold text-[#60CDFF] transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Download 16:9 Safe-Zone PNG</span>
        </button>
      </div>

      {/* 16:9 Interactive Safe-Zone Preview Canvas */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        <div className="lg:col-span-7">
          <div className="relative w-full aspect-video rounded-lg overflow-hidden bg-[#0E0E0E] border border-white/[0.12] select-none">
            {/* Optional live video frame preview behind crop mask */}
            {previewImageUrl ? (
              <img
                src={previewImageUrl}
                alt="Video frame preview"
                className={`absolute inset-0 w-full h-full ${
                  scalingMode === 'stretch' ? 'object-fill' : 'object-cover'
                }`}
              />
            ) : (
              <div
                className="absolute inset-0 opacity-35"
                style={{
                  backgroundImage:
                    'linear-gradient(to right, rgba(255,255,255,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.08) 1px, transparent 1px)',
                  backgroundSize: '24px 24px',
                }}
              />
            )}

            {previewLoading && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/55 text-xs text-white/80 gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-[#60CDFF]" />
                <span>Extracting preview frame...</span>
              </div>
            )}

            {/* Cropped-out dark/red tint mask */}
            {safeBox.isCropped && (
              <>
                {safeBox.yPct > 0 && (
                  <div
                    className="absolute left-0 right-0 top-0 bg-red-950/65 backdrop-blur-[1px]"
                    style={{ height: `${safeBox.yPct}%` }}
                  />
                )}
                {safeBox.yPct + safeBox.hPct < 100 && (
                  <div
                    className="absolute left-0 right-0 bottom-0 bg-red-950/65 backdrop-blur-[1px]"
                    style={{ height: `${100 - (safeBox.yPct + safeBox.hPct)}%` }}
                  />
                )}
                {safeBox.xPct > 0 && (
                  <div
                    className="absolute left-0 bg-red-950/65 backdrop-blur-[1px]"
                    style={{
                      top: `${safeBox.yPct}%`,
                      height: `${safeBox.hPct}%`,
                      width: `${safeBox.xPct}%`,
                    }}
                  />
                )}
                {safeBox.xPct + safeBox.wPct < 100 && (
                  <div
                    className="absolute right-0 bg-red-950/65 backdrop-blur-[1px]"
                    style={{
                      top: `${safeBox.yPct}%`,
                      height: `${safeBox.hPct}%`,
                      width: `${100 - (safeBox.xPct + safeBox.wPct)}%`,
                    }}
                  />
                )}
              </>
            )}

            {/* Active Safe-Zone Frame */}
            <div
              className="absolute border-2 border-[#6CCB5F] shadow-[0_0_16px_rgba(108,203,95,0.35)] transition-all duration-200"
              style={{
                left: `${safeBox.xPct}%`,
                top: `${safeBox.yPct}%`,
                width: `${safeBox.wPct}%`,
                height: `${safeBox.hPct}%`,
              }}
            >
              {/* Inner 90% title-safe dashed box */}
              <div className="absolute inset-[5%] border border-dashed border-[#60CDFF]/70 pointer-events-none" />
              <div className="absolute top-1 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono text-[#6CCB5F] leading-none">
                {channel.label} ({channel.width}x{channel.height})
              </div>
            </div>

            {!previewImageUrl && !previewLoading && (
              <div className="absolute bottom-1.5 right-2 text-[10px] text-white/45 pointer-events-none">
                16:9 Timeline Canvas (Select a video to preview live frame)
              </div>
            )}
          </div>
        </div>

        {/* Metrics & Channel Tiling Callout */}
        <div className="lg:col-span-5 space-y-2.5">
          <div className="rounded-lg bg-white/[0.03] border border-white/[0.06] p-3 space-y-1.5">
            <div className="text-[11px] font-semibold text-[#6CCB5F]">
              Visible Slice ({scalingMode})
            </div>
            <p className="text-xs text-white/80 leading-relaxed">{safeBox.summary}</p>
            <div className="flex flex-wrap gap-1.5 pt-1 text-[10px] font-mono text-white/60">
              <span className="px-1.5 py-0.5 rounded bg-black/40 border border-white/[0.08]">
                Native: {channel.width}x{channel.height}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-black/40 border border-white/[0.08]">
                Target File: {channel.bk2Filename}
              </span>
            </div>
          </div>

          <div className="rounded-lg bg-white/[0.03] border border-white/[0.06] p-3 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#60CDFF]">
              <Info className="w-3.5 h-3.5 shrink-0" />
              <span>{tip.headline}</span>
            </div>
            <p className="text-[11px] text-white/70 leading-relaxed">{tip.body}</p>
          </div>
        </div>
      </div>
    </div>
  );
};
