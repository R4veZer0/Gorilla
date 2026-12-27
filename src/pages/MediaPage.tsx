import React, { useEffect, useState } from 'react';
import {
  Film,
  Loader2,
  Music,
  RefreshCw,
  Trash2,
  Upload,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import {
  CustomMusicState,
  CustomVideoEntry,
  ModEntry,
  VideoCategory,
  VideoChannelSpec,
  VideoScalingMode,
} from '../types/gorilla';
import { VideoSafeZoneGuide } from '../components/VideoSafeZoneGuide';

const VIDEO_CHANNELS: Array<{
  id: VideoCategory;
  label: string;
  bk2Filename: string;
  resolution: string;
  note: string;
}> = [
  { id: 'titantron', label: 'Titantron', bk2Filename: 'Titantron.bk2', resolution: '2048x1024', note: 'Main TitanTron LED (Category 1)' },
  { id: 'stage_ramp', label: 'Stage & Ramp', bk2Filename: 'Stage.bk2', resolution: '2048x2048', note: '1:1 Stage, Ramp & Side LED Atlas (Category 3)' },
  { id: 'banner', label: 'Banner', bk2Filename: 'Banner.bk2', resolution: '2048x64', note: 'Ribbon / Header Banner (Category 2)' },
  { id: 'barricade', label: 'Barricade', bk2Filename: 'Barricade.bk2', resolution: '3174x120', note: 'Ringside Barricade LED (Category 5)' },
  { id: 'ring_apron', label: 'Ring Apron & Post', bk2Filename: 'Apron.bk2', resolution: '660x240', note: 'Ring Apron Skirt & 4 LED Ring Posts (Category 4)' },
];

function inferEntryChannel(v: CustomVideoEntry): VideoCategory {
  if (v.videoCategory === 'ring_post') return 'ring_apron';
  if (v.videoCategory) return v.videoCategory;
  const file = v.targetRelativePath.split('/').pop()?.toLowerCase() || '';
  if (file === 'stage.bk2' || file === 'ramp.bk2') return 'stage_ramp';
  if (file === 'banner.bk2') return 'banner';
  if (file === 'barricade.bk2') return 'barricade';
  if (file === 'apron.bk2' || file === 'ringpost.bk2') return 'ring_apron';
  return 'titantron';
}

interface MediaPageProps {
  isBusy: boolean;
  onNotify: (type: 'success' | 'error', message: string) => void;
  onModsUpdated: (mods: ModEntry[]) => void;
}

export const MediaPage: React.FC<MediaPageProps> = ({
  isBusy,
  onNotify,
  onModsUpdated,
}) => {
  const [musicState, setMusicState] = useState<CustomMusicState | null>(null);
  const [audioSourcePath, setAudioSourcePath] = useState('');
  const [slotIndex, setSlotIndex] = useState(0);
  const [trackLabel, setTrackLabel] = useState('');
  const [gainDb, setGainDb] = useState(6);
  const [musicBusy, setMusicBusy] = useState(false);

  const [videoCategory, setVideoCategory] = useState<VideoCategory>('titantron');
  const [scalingMode, setScalingMode] = useState<VideoScalingMode>('smart-fill');
  const [detectedSpecs, setDetectedSpecs] = useState<Record<VideoCategory, VideoChannelSpec> | null>(null);
  const [videoMode, setVideoMode] = useState<'create-new' | 'replace-existing'>('create-new');
  const [customVideoName, setCustomVideoName] = useState('');
  const [muteVideoAudio, setMuteVideoAudio] = useState(true);
  const [customVideos, setCustomVideos] = useState<CustomVideoEntry[]>([]);
  const [videoTargets, setVideoTargets] = useState<string[]>([]);
  const [targetFilter, setTargetFilter] = useState('');
  const [selectedTarget, setSelectedTarget] = useState('Movies/SS/100_THE_ROCK_2025/Titantron.bk2');
  const [videoSourcePath, setVideoSourcePath] = useState('');
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [sourceDims, setSourceDims] = useState<{ width: number; height: number } | null>(null);
  const [videoBusy, setVideoBusy] = useState(false);
  const [videoStatus, setVideoStatus] = useState<string | null>(null);
  const [loadingTargets, setLoadingTargets] = useState(false);

  const refreshMusicState = async () => {
    try {
      const next = await window.gorilla.getCustomMusicState();
      setMusicState(next);
    } catch (err) {
      onNotify('error', `Failed to load custom music state: ${(err as Error).message}`);
    }
  };

  const loadTargets = async () => {
    try {
      setLoadingTargets(true);
      const list = await window.gorilla.listVideoTargets();
      setVideoTargets(list);
      if (list.length > 0 && !list.includes(selectedTarget)) {
        const rock = list.find((p) => p.toLowerCase().includes('titantron.bk2'));
        if (rock) setSelectedTarget(rock);
      }
    } catch {
      // Ignore if game folder not set yet
    } finally {
      setLoadingTargets(false);
    }
  };

  const refreshCustomVideos = async () => {
    try {
      const list = await window.gorilla.listCustomVideos();
      setCustomVideos(list);
    } catch {
      // Ignore if game folder not set yet
    }
  };

  useEffect(() => {
    refreshMusicState();
    refreshCustomVideos();
    loadTargets();
    window.gorilla
      .getVideoChannelSpecs()
      .then((specs) => setDetectedSpecs(specs))
      .catch(() => {});
    const unsub = window.gorilla.onVideoProgress((status) => {
      setVideoStatus(status);
    });
    return () => unsub();
  }, []);

  const handlePickAudio = async () => {
    const res = await window.gorilla.pickAudioFile();
    if (res.ok && res.filePath) {
      setAudioSourcePath(res.filePath);
      if (!trackLabel.trim()) {
        const base = res.filePath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || '';
        setTrackLabel(base);
      }
    } else if (res.message && res.message !== 'Cancelled.') {
      onNotify('error', res.message);
    }
  };

  const handleInstallMusic = async () => {
    if (!audioSourcePath) {
      onNotify('error', 'Choose an .mp3, .wav, .ogg, .flac, or .wem file first.');
      return;
    }
    try {
      setMusicBusy(true);
      const res = await window.gorilla.installCustomMusic({
        sourcePath: audioSourcePath,
        slotIndex,
        label: trackLabel,
        gainDb,
      });
      setMusicState(res.state);
      onNotify(res.ok ? 'success' : 'error', res.message);
      if (res.ok) {
        setAudioSourcePath('');
        setTrackLabel('');
      }
    } catch (err) {
      onNotify('error', `Custom music install failed: ${(err as Error).message}`);
    } finally {
      setMusicBusy(false);
    }
  };

  const handleRemoveTrack = async (idx: number) => {
    try {
      setMusicBusy(true);
      const res = await window.gorilla.removeCustomMusic(idx);
      setMusicState(res.state);
      onNotify(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      onNotify('error', `Failed to remove track: ${(err as Error).message}`);
    } finally {
      setMusicBusy(false);
    }
  };

  const handlePickVideo = async () => {
    const res = await window.gorilla.pickVideoFile();
    if (res.ok && res.filePath) {
      setVideoSourcePath(res.filePath);
      if (!customVideoName.trim()) {
        const base = res.filePath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || '';
        setCustomVideoName(base);
      }
      setPreviewImageUrl(null);
      setSourceDims(null);
      setPreviewLoading(true);
      try {
        const frame = await window.gorilla.extractVideoPreviewFrame(res.filePath);
        if (frame.ok && frame.dataUrl) {
          setPreviewImageUrl(frame.dataUrl);
        }
        if (frame.width && frame.height) {
          setSourceDims({ width: frame.width, height: frame.height });
        }
      } catch {
        // Non-fatal preview error
      } finally {
        setPreviewLoading(false);
      }
    } else if (res.message && res.message !== 'Cancelled.') {
      onNotify('error', res.message);
    }
  };

  const baseChannel = VIDEO_CHANNELS.find((c) => c.id === videoCategory) || VIDEO_CHANNELS[0];
  const liveSpec = detectedSpecs?.[videoCategory];
  const activeChannel = {
    ...baseChannel,
    width: liveSpec?.width ?? Number(baseChannel.resolution.split('x')[0]),
    height: liveSpec?.height ?? Number(baseChannel.resolution.split('x')[1]),
    resolution: liveSpec?.recommendedRes ?? baseChannel.resolution,
  };

  const handleSelectChannel = (nextCat: VideoCategory) => {
    setVideoCategory(nextCat);
    const spec = VIDEO_CHANNELS.find((c) => c.id === nextCat) || VIDEO_CHANNELS[0];
    const match = videoTargets.find((p) => p.toLowerCase().endsWith(`/${spec.bk2Filename.toLowerCase()}`));
    if (match) setSelectedTarget(match);
  };

  const handleInjectVideo = async () => {
    if (!videoSourcePath) {
      onNotify('error', 'Choose a .bk2, .mp4, .mkv, or .mov video file first.');
      return;
    }
    if (videoMode === 'create-new' && !customVideoName.trim()) {
      onNotify('error', `Enter a Custom ${activeChannel.label} Name (e.g. R4veZer0 ${activeChannel.label}).`);
      return;
    }
    if (videoMode === 'replace-existing' && !selectedTarget.trim()) {
      onNotify('error', 'Choose or enter a target .bk2 path inside mods_override.cak.');
      return;
    }
    try {
      setVideoBusy(true);
      setVideoStatus(`Starting ${activeChannel.label} (${activeChannel.bk2Filename}) pipeline...`);
      const res = await window.gorilla.injectCustomVideo({
        sourcePath: videoSourcePath,
        mode: videoMode,
        videoCategory,
        scalingMode,
        customTitle: customVideoName.trim() || undefined,
        targetRelativePath: videoMode === 'replace-existing' ? selectedTarget.trim() : undefined,
        muteAudio: muteVideoAudio,
      });
      if (res.mods) onModsUpdated(res.mods);
      if (res.videos) setCustomVideos(res.videos);
      else await refreshCustomVideos();
      setVideoStatus(res.ok ? res.message : null);
      onNotify(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      setVideoStatus(null);
      onNotify('error', `Video injection failed: ${(err as Error).message}`);
    } finally {
      setVideoBusy(false);
    }
  };

  const handleDeleteCustomVideo = async (video: CustomVideoEntry) => {
    try {
      setVideoBusy(true);
      setVideoStatus(`Deleting ${video.displayName} and re-baking mods_override.cak...`);
      const res = await window.gorilla.deleteCustomVideo(video.id);
      setCustomVideos(res.videos);
      if (res.mods) onModsUpdated(res.mods);
      setVideoStatus(res.ok ? res.message : null);
      onNotify(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      setVideoStatus(null);
      onNotify('error', `Failed to delete custom video: ${(err as Error).message}`);
    } finally {
      setVideoBusy(false);
    }
  };

  const channelTargets = videoTargets.filter((t) =>
    t.toLowerCase().endsWith(`/${activeChannel.bk2Filename.toLowerCase()}`)
  );
  const targetPool = channelTargets.length > 0 ? channelTargets : videoTargets;
  const filteredTargets = targetFilter.trim()
    ? targetPool.filter((t) => t.toLowerCase().includes(targetFilter.trim().toLowerCase())).slice(0, 80)
    : targetPool.slice(0, 80);

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-8">
      <div>
        <h2 className="text-xl font-bold text-white">Custom Music &amp; Titantron Video Studio</h2>
        <p className="text-xs text-white/60 mt-1">
          Build Wwise <code className="text-[#60CDFF]">Custom_Music.pck</code> packages for{' '}
          <code className="text-[#60CDFF]">AuroraForge.CustomMusicLoader.ftrib</code> and inject{' '}
          <code className="text-[#60CDFF]">.bk2</code> entrance videos into{' '}
          <code className="text-[#60CDFF]">mods\mods_override.cak</code> without overwriting unlocks.
        </p>
      </div>

      {/* Section 1: Custom Music Manager */}
      <section className="rounded-2xl bg-[#272727] border border-white/[0.08] p-6 shadow-fluent space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#60CDFF]/15 text-[#60CDFF] flex items-center justify-center">
              <Music className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-white">
                Custom Entrance Music (AuroraForge.CustomMusicLoader)
              </h3>
              <p className="text-xs text-white/55">
                Converts .mp3 / .wav / .ogg / .flac via FFmpeg into Wwise Opus .wem and packs sound\Custom_Music.pck
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={refreshMusicState}
            disabled={musicBusy || isBusy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-white/80"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl bg-[#1C1C1C] border border-white/[0.06] p-3">
            <div className="text-white/50">FFmpeg Encoder</div>
            <div className={`font-semibold mt-0.5 truncate ${musicState?.ffmpegPath ? 'text-[#6CCB5F]' : 'text-[#FCE100]'}`}>
              {musicState?.ffmpegPath ? 'Ready' : 'Not Found'}
            </div>
          </div>
          <div className="rounded-xl bg-[#1C1C1C] border border-white/[0.06] p-3">
            <div className="text-white/50">sound\Custom_Music.pck</div>
            <div className={`font-semibold mt-0.5 ${musicState?.pckPath ? 'text-[#6CCB5F]' : 'text-white/60'}`}>
              {musicState?.pckPath
                ? `${(musicState.pckBytes / (1024 * 1024)).toFixed(2)} MB (${musicState.tracks.length} track(s))`
                : 'Not Built Yet'}
            </div>
          </div>
          <div className="rounded-xl bg-[#1C1C1C] border border-white/[0.06] p-3">
            <div className="text-white/50">DataCtrlLink.log</div>
            <div className="font-semibold mt-0.5 text-white/80 truncate" title={musicState?.loaderLine || ''}>
              {musicState?.loaderLine || 'No log entry yet'}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-5">
            <label className="block text-[11px] text-white/60 mb-1">Audio File (.mp3, .wav, .ogg, .flac, .wem)</label>
            <div className="flex gap-2">
              <input
                type="text"
                readOnly
                value={audioSourcePath}
                placeholder="Click Browse Audio..."
                className="flex-1 px-3 py-2 rounded-lg bg-[#1C1C1C] border border-white/[0.1] text-xs text-white truncate"
              />
              <button
                type="button"
                onClick={handlePickAudio}
                disabled={musicBusy || isBusy}
                className="px-3 py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white shrink-0"
              >
                Browse
              </button>
            </div>
          </div>

          <div className="md:col-span-2">
            <label className="block text-[11px] text-white/60 mb-1">Slot (0–2499)</label>
            <input
              type="number"
              min={0}
              max={2499}
              value={slotIndex}
              onChange={(e) => setSlotIndex(Math.max(0, Math.min(2499, Number(e.target.value) || 0)))}
              className="w-full px-3 py-2 rounded-lg bg-[#1C1C1C] border border-white/[0.1] text-xs text-white"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-[11px] text-white/60 mb-1">Track Label</label>
            <input
              type="text"
              value={trackLabel}
              onChange={(e) => setTrackLabel(e.target.value)}
              placeholder={`Music Track ${3000 + slotIndex}`}
              className="w-full px-3 py-2 rounded-lg bg-[#1C1C1C] border border-white/[0.1] text-xs text-white"
            />
          </div>

          <div className="md:col-span-2">
            <button
              type="button"
              onClick={handleInstallMusic}
              disabled={musicBusy || isBusy || !audioSourcePath}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#60CDFF] hover:bg-[#75D4FF] text-[#111111] text-xs font-bold disabled:opacity-40"
            >
              {musicBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              <span>Install</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs bg-[#1C1C1C] border border-white/[0.06] rounded-xl px-4 py-2.5">
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-white/70 font-medium">Volume Gain (vs Stock WWE Themes):</span>
            <span className="font-mono font-bold text-[#60CDFF]">+{gainDb} dB</span>
          </div>
          <input
            type="range"
            min={0}
            max={12}
            step={1}
            value={gainDb}
            onChange={(e) => setGainDb(Number(e.target.value))}
            className="flex-1 min-w-[140px] accent-[#60CDFF]"
          />
          <span className="text-[11px] text-white/50">
            Applies <code>loudnorm (I=-8) + +{gainDb}dB</code> via FFmpeg
          </span>
        </div>

        <p className="text-[11px] text-white/50">
          Slot {slotIndex} maps to in-game <strong className="text-white/80">Music Track {3000 + slotIndex}</strong> (WEM ID{' '}
          <code>{1080000000 + slotIndex}</code>) and updates <code className="text-[#60CDFF]">mods\manifest.json</code>{' '}
          <code>packageOrder</code> automatically.
        </p>

        {musicState && musicState.tracks.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-white/[0.06]">
            {musicState.tracks.map((t) => (
              <div
                key={t.slotIndex}
                className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[#1C1C1C] border border-white/[0.06] text-xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-[#6CCB5F] shrink-0" />
                  <div className="truncate">
                    <span className="font-semibold text-white">Music Track {3000 + t.slotIndex}</span>
                    <span className="text-white/50"> — {t.label} ({t.sourceFileName}, WEM {t.wemId})</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleRemoveTrack(t.slotIndex)}
                  disabled={musicBusy || isBusy}
                  className="p-1.5 rounded-lg text-white/50 hover:text-red-400 hover:bg-white/[0.06]"
                  title="Remove track"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Section 2: Custom Video (.bk2) Injector */}
      <section className="rounded-2xl bg-[#272727] border border-white/[0.08] p-6 shadow-fluent space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#6CCB5F]/15 text-[#6CCB5F] flex items-center justify-center">
              <Film className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-white">
                Custom Video Injector (.bk2 Entrance Screens)
              </h3>
              <p className="text-xs text-white/55">
                Supports Titantron, Stage &amp; Ramp, Banner, Barricade, and Ring Apron &amp; Post in mods\mods_override.cak while preserving all 92,181 unlocks
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={loadTargets}
            disabled={loadingTargets || videoBusy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-white/80"
          >
            {loadingTargets ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            <span>Scan .bk2 Paths</span>
          </button>
        </div>

        {/* 6 Entrance Screen Channel Tabs */}
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5 p-1.5 rounded-xl bg-[#1C1C1C] border border-white/[0.08]">
            {VIDEO_CHANNELS.map((ch) => {
              const isActive = videoCategory === ch.id;
              const count = customVideos.filter((v) => inferEntryChannel(v) === ch.id).length;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => handleSelectChannel(ch.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    isActive
                      ? 'bg-[#60CDFF] text-[#111111]'
                      : 'text-white/70 hover:text-white hover:bg-white/[0.06]'
                  }`}
                >
                  <span>{ch.label}</span>
                  {count > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                        isActive ? 'bg-[#111111]/20 text-[#111111]' : 'bg-white/[0.1] text-white/80'
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/60">
            <span className="px-2 py-0.5 rounded bg-white/[0.06] text-[#60CDFF] font-mono">
              {activeChannel.bk2Filename}
            </span>
            <span className="px-2 py-0.5 rounded bg-white/[0.06] text-[#6CCB5F] font-mono">
              Auto-Scale Target: {activeChannel.width} x {activeChannel.height}
            </span>
            <span>{activeChannel.note}</span>
          </div>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-[#1C1C1C] border border-white/[0.08]">
          <button
            type="button"
            onClick={() => setVideoMode('create-new')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              videoMode === 'create-new'
                ? 'bg-[#6CCB5F] text-[#111111]'
                : 'text-white/70 hover:text-white'
            }`}
          >
            Create Brand-New {activeChannel.label} (Recommended)
          </button>
          <button
            type="button"
            onClick={() => setVideoMode('replace-existing')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              videoMode === 'replace-existing'
                ? 'bg-[#60CDFF] text-[#111111]'
                : 'text-white/70 hover:text-white'
            }`}
          >
            Replace Existing .bk2 Path
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {videoMode === 'create-new' ? (
            <div className="space-y-2">
              <label className="block text-[11px] text-white/60">
                1. Custom {activeChannel.label} Name (Create-An-Entrance Display Name)
              </label>
              <input
                type="text"
                value={customVideoName}
                onChange={(e) => setCustomVideoName(e.target.value)}
                placeholder={`e.g. R4veZer0 ${activeChannel.label}`}
                className="w-full px-3 py-2 rounded-lg bg-[#1C1C1C] border border-white/[0.1] text-xs text-white"
              />
              <p className="text-[11px] text-white/50">
                Allocates a brand-new <code>Movies/SS/900X_&lt;NAME&gt;/{activeChannel.bk2Filename}</code> slot ({activeChannel.resolution}) and registers it in <code>Movies/MovieDataTable.jsfb</code> + <code>Sdb/ENG.sdb</code> without replacing any stock Superstar.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <label className="block text-[11px] text-white/60">
                1. Filter &amp; Select {activeChannel.label} Target ({targetPool.length} {activeChannel.bk2Filename} paths)
              </label>
              <input
                type="text"
                value={targetFilter}
                onChange={(e) => setTargetFilter(e.target.value)}
                placeholder="Filter e.g. THE_ROCK, Titantron, Arena..."
                className="w-full px-3 py-2 rounded-lg bg-[#1C1C1C] border border-white/[0.1] text-xs text-white"
              />
              <select
                value={selectedTarget}
                onChange={(e) => setSelectedTarget(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#1C1C1C] border border-white/[0.1] text-xs text-white"
              >
                {filteredTargets.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
                {!filteredTargets.includes(selectedTarget) && (
                  <option value={selectedTarget}>{selectedTarget}</option>
                )}
              </select>
            </div>
          )}

          <div className="space-y-2">
            <label className="block text-[11px] text-white/60">2. Select Custom .bk2 Video File</label>
            <div className="flex gap-2">
              <input
                type="text"
                readOnly
                value={videoSourcePath}
                placeholder="Click Browse Video..."
                className="flex-1 px-3 py-2 rounded-lg bg-[#1C1C1C] border border-white/[0.1] text-xs text-white truncate"
              />
              <button
                type="button"
                onClick={handlePickVideo}
                disabled={videoBusy || isBusy}
                className="px-3 py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white shrink-0"
              >
                Browse
              </button>
            </div>
            <div className="space-y-1">
              <label className="block text-[11px] text-white/60">Scaling Mode</label>
              <select
                value={scalingMode}
                onChange={(e) => setScalingMode(e.target.value as VideoScalingMode)}
                disabled={videoBusy || isBusy}
                className="w-full px-3 py-2 rounded-lg bg-[#1C1C1C] border border-white/[0.1] text-xs text-white"
              >
                <option value="smart-fill">Smart Fill / Center-Crop (Default)</option>
                <option value="letterbox">Fit Inside / Letterbox Pad</option>
                <option value="stretch">Stretch to Fill</option>
              </select>
            </div>
            <label className="flex items-center gap-2 text-xs text-white/80 cursor-pointer select-none py-1">
              <input
                type="checkbox"
                checked={muteVideoAudio}
                onChange={(e) => setMuteVideoAudio(e.target.checked)}
                className="rounded border-white/20 bg-[#1C1C1C] text-[#6CCB5F] focus:ring-0"
              />
              <span>Mute Video Audio (Recommended for Entrance LED Screens)</span>
            </label>
            <button
              type="button"
              onClick={handleInjectVideo}
              disabled={videoBusy || isBusy || !videoSourcePath}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#6CCB5F] hover:bg-[#7AD66E] text-[#111111] text-xs font-bold disabled:opacity-40"
            >
              {videoBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
              <span>INJECT .BK2 &amp; RE-BAKE (PRESERVES UNLOCKS)</span>
            </button>
          </div>
        </div>

        {videoStatus && (
          <p className="text-xs text-[#60CDFF] font-medium">{videoStatus}</p>
        )}

        <VideoSafeZoneGuide
          channel={activeChannel}
          scalingMode={scalingMode}
          previewImageUrl={previewImageUrl}
          previewLoading={previewLoading}
          sourceDims={sourceDims}
        />

        {customVideos.length > 0 && (
          <div className="space-y-4 pt-2 border-t border-white/[0.06]">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-white/50">
              Injected Custom Videos ({customVideos.length})
            </div>
            {VIDEO_CHANNELS.map((ch) => {
              const group = customVideos.filter((v) => inferEntryChannel(v) === ch.id);
              if (group.length === 0) return null;
              return (
                <div key={ch.id} className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white/80">
                    <span className="px-2 py-0.5 rounded bg-[#60CDFF]/15 text-[#60CDFF] text-[11px]">
                      {ch.label}
                    </span>
                    <span className="text-[11px] text-white/45 font-mono">{ch.bk2Filename} ({ch.resolution})</span>
                    <span className="text-[11px] text-white/45">• {group.length}</span>
                  </div>
                  {group.map((v) => (
                    <div
                      key={v.id}
                      className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[#1C1C1C] border border-white/[0.06] text-xs"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <CheckCircle2 className="w-4 h-4 text-[#6CCB5F] shrink-0" />
                        <div className="truncate">
                          <span className="font-semibold text-white">{v.displayName}</span>
                          <span className="text-white/50">
                            {' '}— {v.targetRelativePath} ({(v.sizeBytes / (1024 * 1024)).toFixed(2)} MB)
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomVideo(v)}
                        disabled={videoBusy || isBusy}
                        className="p-1.5 rounded-lg text-white/50 hover:text-red-400 hover:bg-white/[0.06]"
                        title="Delete custom video"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}

        <div className="flex items-start gap-2 text-[11px] text-white/55 bg-[#1C1C1C] border border-white/[0.06] rounded-xl p-3">
          <AlertTriangle className="w-4 h-4 text-[#FCE100] shrink-0 mt-0.5" />
          <span>
            Supports both <code>.bk2</code> files directly and <code>.mp4</code>/<code>.mkv</code>/<code>.mov</code> videos (Gorilla automatically downloads and installs official RAD Video Tools into <code>tools\rad</code> on first use and encodes to <code>.bk2</code> headlessly).
          </span>
        </div>
      </section>
    </div>
  );
};
