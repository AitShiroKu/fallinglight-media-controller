import React, { useEffect, useRef, useState } from 'react';
import { useI18n } from '../services/i18n';
import {
  switcherEngine,
  RESOLUTIONS,
  type LayoutMode,
  type PipCorner,
  type ResolutionKey,
} from '../services/switcher-engine';
import { useSwitcherStore } from '../stores/useSwitcherStore';
import { useFileStore } from '../stores/useFileStore';
import PhoneCamModal from './PhoneCamModal';
import {
  MonitorUp,
  Camera,
  Smartphone,
  QrCode,
  Mic,
  Film,
  Image as ImageIcon,
  Radio,
  Square,
  ArrowRightLeft,
  Plus,
  Trash2,
  Pencil,
  Check,
  X,
  Volume2,
  VolumeX,
  Headphones,
  Users,
  Copy,
  Layers,
  Columns2,
  Maximize2,
  PictureInPicture2,
  Type,
  Play,
  Pause,
  AlertCircle,
  Tv,
  Sliders,
  Sparkles,
} from 'lucide-react';

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v', '.ogv']);

const ACCENT_COLORS = ['#6366f1', '#ec4899', '#10b981', '#f59e0b', '#0ea5e9', '#ef4444'];

function formatElapsed(startedAt: number | null, nowMs: number): string {
  if (!startedAt) return '00:00:00';
  const totalSec = Math.max(0, Math.floor((nowMs - startedAt) / 1000));
  const h = String(Math.floor(totalSec / 3600)).padStart(2, '0');
  const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
  const s = String(totalSec % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

export default function SwitcherDeck() {
  const { t } = useI18n();

  const {
    scenes,
    programSceneId,
    previewSceneId,
    studioMode,
    transitionType,
    transitionDurationMs,
    resolution,
    lowerThird,
    sources,
    phoneCameras,
    audioChannels,
    masterVolume,
    masterMuted,
    masterVu,
    localMonitor,
    duckingActive,
    isLive,
    isStarting,
    receiverCount,
    startedAt,
    error,

    selectPreviewScene,
    selectProgramScene,
    createScene,
    renameScene,
    deleteScene,
    updateScene,
    setStudioMode,
    setTransitionType,
    setTransitionDuration,
    executeTransition,
    setResolution,
    updateLowerThird,
    addScreenSource,
    addCameraSource,
    addMicSource,
    addMediaSource,
    toggleMediaPlayback,
    removeSource,
    setChannelVolume,
    toggleChannelMute,
    toggleChannelDuck,
    setMasterVolume,
    toggleMasterMute,
    toggleLocalMonitor,
    toggleDucking,
    ensurePhoneCamReady,
    goLive,
    stopLive,
    refreshStatus,
    clearError,
  } = useSwitcherStore();

  const { files, loadFiles } = useFileStore();

  const programCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const localImageInputRef = useRef<HTMLInputElement | null>(null);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [showMediaModal, setShowMediaModal] = useState(false);
  const [showPhoneCamModal, setShowPhoneCamModal] = useState(false);
  const [newSceneName, setNewSceneName] = useState('');
  const [showNewSceneInput, setShowNewSceneInput] = useState(false);
  const [editingSceneId, setEditingSceneId] = useState<string | null>(null);
  const [editingSceneName, setEditingSceneName] = useState('');

  // Bind display canvases & start compositor
  useEffect(() => {
    switcherEngine.startCompositor();
    switcherEngine.setProgramDisplayCanvas(programCanvasRef.current);
    switcherEngine.setPreviewDisplayCanvas(studioMode ? previewCanvasRef.current : null);
    refreshStatus();
    ensurePhoneCamReady().catch(() => {});

    return () => {
      switcherEngine.setProgramDisplayCanvas(null);
      switcherEngine.setPreviewDisplayCanvas(null);
      switcherEngine.stopCompositor();
    };
  }, [studioMode, refreshStatus, ensurePhoneCamReady]);

  // Live broadcast timer
  useEffect(() => {
    if (!isLive || !startedAt) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [isLive, startedAt]);

  const activeEditSceneId = studioMode ? previewSceneId : programSceneId;
  const activeEditScene = scenes.find((s) => s.id === activeEditSceneId) || scenes[0];
  const programScene = scenes.find((s) => s.id === programSceneId) || scenes[0];
  const previewScene = scenes.find((s) => s.id === previewSceneId) || scenes[0];

  const videoSources = sources.filter((s) => s.hasVideo);

  const visualMediaFiles = files.filter((f) => {
    const ext = (f.extension || '').toLowerCase();
    return f.isVideo || f.isImage || VIDEO_EXTENSIONS.has(ext) || IMAGE_EXTENSIONS.has(ext);
  });

  const handleCopyUrl = async (path: string) => {
    const fullUrl = `${window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedUrl(path);
      setTimeout(() => setCopiedUrl((prev) => (prev === path ? null : prev)), 2000);
    } catch {
      // fallback
      const input = document.createElement('input');
      input.value = fullUrl;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
      setCopiedUrl(path);
      setTimeout(() => setCopiedUrl((prev) => (prev === path ? null : prev)), 2000);
    }
  };

  const handleCreateScene = () => {
    if (!newSceneName.trim()) return;
    createScene(newSceneName);
    setNewSceneName('');
    setShowNewSceneInput(false);
  };

  const handleCommitRename = () => {
    if (editingSceneId && editingSceneName.trim()) {
      renameScene(editingSceneId, editingSceneName);
    }
    setEditingSceneId(null);
    setEditingSceneName('');
  };

  const openMediaPicker = () => {
    loadFiles();
    setShowMediaModal(true);
  };

  const handleSelectMediaFile = async (
    filePath: string,
    name: string,
    ext: string,
    isVideoFlag: boolean,
    isImageFlag?: boolean
  ) => {
    const lowerExt = (ext || '').toLowerCase();
    const isImg = Boolean(isImageFlag) || IMAGE_EXTENSIONS.has(lowerExt);
    const isVid = !isImg && (isVideoFlag || VIDEO_EXTENSIONS.has(lowerExt));
    await addMediaSource(filePath, name, isVid);
    setShowMediaModal(false);
  };

  const handleLocalImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = e.target.files;
    if (!selectedFiles || selectedFiles.length === 0) return;
    for (let i = 0; i < selectedFiles.length; i++) {
      const file = selectedFiles[i];
      const objectUrl = URL.createObjectURL(file);
      await addMediaSource(objectUrl, file.name, false);
    }
    e.target.value = '';
  };

  return (
    <div className="flex-1 flex flex-col gap-3.5 h-full overflow-y-auto pr-0.5">
      {/* Top Broadcast Control Bar */}
      <div className="bg-dark-800/90 border border-dark-600/70 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3 shrink-0 shadow-lg">
        {/* Left: Studio Mode + Resolution + Status */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 pr-2 border-r border-dark-600/70">
            <div className={`w-8 h-8 rounded-xl flex items-center justify-center ${isLive ? 'bg-rose-500/20 text-rose-400' : 'bg-accent/20 text-accent'}`}>
              <Tv className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-xs sm:text-sm font-bold text-white leading-tight">
                {t('switcher_title')}
              </h2>
              <p className="text-[10px] text-muted hidden sm:block">
                {t('switcher_subtitle')}
              </p>
            </div>
          </div>

          {/* Studio Mode Toggle */}
          <button
            onClick={() => setStudioMode(!studioMode)}
            className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border transition flex items-center gap-1.5 ${
              studioMode
                ? 'bg-accent/20 border-accent/50 text-accent-light'
                : 'bg-dark-700 border-dark-500 text-gray-300 hover:bg-dark-600'
            }`}
            title={t('switcher_studio_mode')}
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span>{t('switcher_studio_mode')}</span>
          </button>

          {/* Resolution Selector */}
          <select
            value={resolution}
            disabled={isLive}
            onChange={(e) => setResolution(e.target.value as ResolutionKey)}
            className="bg-dark-700 border border-dark-500 text-gray-200 text-[11px] font-mono rounded-xl px-2.5 py-1.5 focus:outline-none focus:border-accent disabled:opacity-50"
            title={t('switcher_resolution')}
          >
            {Object.values(RESOLUTIONS).map((r) => (
              <option key={r.key} value={r.key}>
                {r.label}
              </option>
            ))}
          </select>

          {/* Live Timer & Receiver Count */}
          <div className="flex items-center gap-2">
            {isLive ? (
              <div className="flex items-center gap-1.5 bg-rose-500/20 border border-rose-500/50 text-rose-300 px-2.5 py-1 rounded-xl text-xs font-mono font-bold">
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                <span>LIVE</span>
                <span className="text-rose-200">{formatElapsed(startedAt, nowMs)}</span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 bg-dark-900/80 border border-dark-600 text-muted px-2.5 py-1 rounded-xl text-[11px] font-mono">
                <span className="w-2 h-2 rounded-full bg-gray-500" />
                <span>{t('switcher_standby')}</span>
              </div>
            )}

            <div className="flex items-center gap-1.5 bg-dark-900/80 border border-dark-600 px-2.5 py-1 rounded-xl text-xs font-mono text-gray-200">
              <Users className="w-3.5 h-3.5 text-accent-light" />
              <span>{receiverCount}</span>
            </div>
          </div>
        </div>

        {/* Right: Receiver URL Copy Buttons + Go Live */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-dark-900/80 border border-dark-600/80 rounded-xl p-0.5 gap-0.5">
            {[
              { path: '/stream', label: '/stream' },
              { path: '/stream/video', label: 'Video' },
              { path: '/stream/audio', label: 'Audio' },
            ].map((item) => (
              <button
                key={item.path}
                onClick={() => handleCopyUrl(item.path)}
                className="px-2 py-1 rounded-lg text-[10px] font-mono font-semibold text-gray-300 hover:text-white hover:bg-dark-700 transition flex items-center gap-1"
                title={`${t('switcher_copy_url')}: ${window.location.origin}${item.path}`}
              >
                {copiedUrl === item.path ? (
                  <Check className="w-3 h-3 text-emerald-400" />
                ) : (
                  <Copy className="w-3 h-3 text-muted" />
                )}
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          {!isLive ? (
            <button
              onClick={goLive}
              disabled={isStarting}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 active:scale-[0.98] text-white font-bold text-xs shadow-lg shadow-rose-600/25 transition flex items-center gap-2 disabled:opacity-60"
            >
              <Radio className="w-4 h-4" />
              <span>{isStarting ? t('switcher_connecting') : t('switcher_go_live')}</span>
            </button>
          ) : (
            <button
              onClick={stopLive}
              className="px-4 py-2 rounded-xl bg-dark-700 hover:bg-rose-600/90 border border-rose-500/60 text-rose-300 hover:text-white font-bold text-xs transition flex items-center gap-2"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>{t('switcher_stop_live')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Error Alert Banner */}
      {error && (
        <div className="bg-rose-500/15 border border-rose-500/40 text-rose-200 px-3.5 py-2 rounded-xl text-xs flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{error}</span>
          </div>
          <button onClick={clearError} className="text-rose-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Monitor Stage: Preview + Transition + Program */}
      <div className={`grid gap-3 shrink-0 ${studioMode ? 'grid-cols-1 lg:grid-cols-[1fr_140px_1fr]' : 'grid-cols-1 max-w-4xl mx-auto w-full'}`}>
        {/* PREVIEW Monitor (Studio Mode only) */}
        {studioMode && (
          <div className="bg-dark-800/80 border border-emerald-500/35 rounded-2xl overflow-hidden shadow-lg flex flex-col">
            <div className="px-3 py-1.5 bg-emerald-500/10 border-b border-emerald-500/25 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-mono font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/25 text-emerald-300">
                  {t('switcher_preview')}
                </span>
                <span className="text-xs font-semibold text-gray-200 truncate">
                  {previewScene?.name}
                </span>
              </div>
              <span className="text-[10px] font-mono text-muted uppercase">
                {previewScene?.layout}
              </span>
            </div>
            <div className="bg-dark-950 p-1.5 flex items-center justify-center">
              <canvas
                ref={previewCanvasRef}
                width={960}
                height={540}
                className="w-full aspect-video rounded-lg bg-black object-contain"
              />
            </div>
          </div>
        )}

        {/* Center Transition Controls (Studio Mode only) */}
        {studioMode && (
          <div className="bg-dark-800/80 border border-dark-600/70 rounded-2xl p-2.5 flex flex-row lg:flex-col items-center justify-center gap-2.5">
            <button
              onClick={executeTransition}
              disabled={programSceneId === previewSceneId}
              className="flex-1 lg:flex-none lg:w-full py-2.5 px-3 rounded-xl bg-accent hover:bg-accent-light disabled:opacity-40 disabled:hover:bg-accent text-white font-bold text-xs shadow-lg shadow-accent/25 transition flex items-center justify-center gap-1.5"
              title={t('switcher_transition')}
            >
              <ArrowRightLeft className="w-4 h-4" />
              <span>{t('switcher_transition')}</span>
            </button>

            <div className="flex lg:w-full bg-dark-900 rounded-xl p-0.5 border border-dark-600">
              <button
                onClick={() => setTransitionType('cut')}
                className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-bold transition ${
                  transitionType === 'cut' ? 'bg-dark-700 text-white' : 'text-muted hover:text-gray-200'
                }`}
              >
                {t('switcher_cut')}
              </button>
              <button
                onClick={() => setTransitionType('fade')}
                className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-bold transition ${
                  transitionType === 'fade' ? 'bg-dark-700 text-white' : 'text-muted hover:text-gray-200'
                }`}
              >
                {t('switcher_fade')}
              </button>
            </div>

            {transitionType === 'fade' && (
              <div className="flex flex-col items-center gap-1 lg:w-full">
                <span className="text-[10px] font-mono text-muted">{transitionDurationMs}ms</span>
                <input
                  type="range"
                  min={150}
                  max={2000}
                  step={50}
                  value={transitionDurationMs}
                  onChange={(e) => setTransitionDuration(Number(e.target.value))}
                  className="w-24 lg:w-full accent-indigo-500 h-1.5 cursor-pointer"
                />
              </div>
            )}
          </div>
        )}

        {/* PROGRAM Monitor */}
        <div
          className={`bg-dark-800/80 rounded-2xl overflow-hidden shadow-lg flex flex-col border ${
            isLive ? 'border-rose-500/70 shadow-rose-500/10' : 'border-dark-500/70'
          }`}
        >
          <div
            className={`px-3 py-1.5 border-b flex items-center justify-between ${
              isLive ? 'bg-rose-500/15 border-rose-500/35' : 'bg-dark-900/60 border-dark-600/60'
            }`}
          >
            <div className="flex items-center gap-2">
              <span
                className={`text-[10px] font-mono font-bold uppercase tracking-wider px-1.5 py-0.5 rounded ${
                  isLive ? 'bg-rose-500 text-white' : 'bg-rose-500/20 text-rose-300'
                }`}
              >
                {t('switcher_program')}
              </span>
              <span className="text-xs font-semibold text-gray-100 truncate">
                {programScene?.name}
              </span>
            </div>
            <span className="text-[10px] font-mono text-muted uppercase">
              {RESOLUTIONS[resolution].width}×{RESOLUTIONS[resolution].height} @ 30fps
            </span>
          </div>
          <div className="bg-dark-950 p-1.5 flex items-center justify-center">
            <canvas
              ref={programCanvasRef}
              width={960}
              height={540}
              className="w-full aspect-video rounded-lg bg-black object-contain"
            />
          </div>
        </div>
      </div>

      {/* Bottom 4-Panel Broadcast Dock */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 flex-1 min-h-[260px]">
        {/* Panel 1: Scenes */}
        <div className="bg-dark-800/80 border border-dark-600/70 rounded-2xl p-3 flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-gray-200 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-accent-light" />
              {t('switcher_scenes')}
            </span>
            <button
              onClick={() => setShowNewSceneInput((v) => !v)}
              className="p-1 rounded-lg bg-dark-700 hover:bg-dark-600 text-gray-200 transition"
              title={t('switcher_add_scene')}
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          {showNewSceneInput && (
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newSceneName}
                onChange={(e) => setNewSceneName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleCreateScene()}
                placeholder={t('switcher_scene_name_placeholder')}
                className="flex-1 bg-dark-900 border border-dark-500 rounded-lg px-2 py-1 text-xs text-white focus:outline-none focus:border-accent"
                autoFocus
              />
              <button
                onClick={handleCreateScene}
                className="p-1.5 rounded-lg bg-accent text-white hover:bg-accent-light"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="flex flex-col gap-1.5 overflow-y-auto flex-1 pr-0.5">
            {scenes.map((scene) => {
              const isProg = scene.id === programSceneId;
              const isPrev = studioMode && scene.id === previewSceneId;

              return (
                <div
                  key={scene.id}
                  onClick={() => selectPreviewScene(scene.id)}
                  onDoubleClick={() => selectProgramScene(scene.id)}
                  className={`group rounded-xl px-2.5 py-2 border cursor-pointer transition flex items-center justify-between gap-2 ${
                    isProg
                      ? 'bg-rose-500/15 border-rose-500/50 text-white'
                      : isPrev
                      ? 'bg-emerald-500/15 border-emerald-500/50 text-white'
                      : 'bg-dark-900/60 border-dark-600/60 text-gray-300 hover:bg-dark-700/60'
                  }`}
                >
                  {editingSceneId === scene.id ? (
                    <div className="flex items-center gap-1 flex-1" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="text"
                        value={editingSceneName}
                        onChange={(e) => setEditingSceneName(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleCommitRename()}
                        className="flex-1 bg-dark-950 border border-accent rounded px-1.5 py-0.5 text-xs text-white focus:outline-none"
                        autoFocus
                      />
                      <button onClick={handleCommitRename} className="text-emerald-400">
                        <Check className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-semibold truncate">{scene.name}</span>
                        {isProg && (
                          <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-rose-500 text-white shrink-0">
                            PGM
                          </span>
                        )}
                        {isPrev && (
                          <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-emerald-500 text-dark-950 shrink-0">
                            PRV
                          </span>
                        )}
                      </div>
                      <div
                        className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          onClick={() => {
                            setEditingSceneId(scene.id);
                            setEditingSceneName(scene.name);
                          }}
                          className="p-1 rounded hover:bg-dark-600 text-muted hover:text-white"
                          title="Rename"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        {scenes.length > 1 && (
                          <button
                            onClick={() => deleteScene(scene.id)}
                            className="p-1 rounded hover:bg-rose-500/20 text-muted hover:text-rose-400"
                            title="Delete"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Panel 2: Sources & Scene Layout */}
        <div className="bg-dark-800/80 border border-dark-600/70 rounded-2xl p-3 flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-gray-200 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-accent-light" />
              {t('switcher_sources')}
            </span>
            <span className="text-[10px] font-mono text-muted">{sources.length} active</span>
          </div>

          {/* Hidden Local Image / Slide Input */}
          <input
            ref={localImageInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.png,.jpg,.jpeg,.webp,.gif,.svg"
            multiple
            onChange={handleLocalImageSelect}
            className="hidden"
          />

          {/* Add Source Buttons */}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => addScreenSource()}
              className="px-2 py-1.5 rounded-xl bg-accent/15 hover:bg-accent/25 border border-accent/40 text-accent-light text-[11px] font-semibold transition flex items-center justify-center gap-1.5"
            >
              <MonitorUp className="w-3.5 h-3.5" />
              <span className="truncate">{t('switcher_add_screen')}</span>
            </button>
            <button
              onClick={() => addCameraSource()}
              className="px-2 py-1.5 rounded-xl bg-dark-700 hover:bg-dark-600 border border-dark-500 text-gray-200 text-[11px] font-semibold transition flex items-center justify-center gap-1.5"
            >
              <Camera className="w-3.5 h-3.5 text-emerald-400" />
              <span className="truncate">{t('switcher_add_camera')}</span>
            </button>
            <button
              onClick={() => addMicSource()}
              className="px-2 py-1.5 rounded-xl bg-dark-700 hover:bg-dark-600 border border-dark-500 text-gray-200 text-[11px] font-semibold transition flex items-center justify-center gap-1.5"
            >
              <Mic className="w-3.5 h-3.5 text-amber-400" />
              <span className="truncate">{t('switcher_add_mic')}</span>
            </button>
            <button
              onClick={openMediaPicker}
              className="px-2 py-1.5 rounded-xl bg-dark-700 hover:bg-dark-600 border border-dark-500 text-gray-200 text-[11px] font-semibold transition flex items-center justify-center gap-1.5"
            >
              <Film className="w-3.5 h-3.5 text-sky-400" />
              <span className="truncate">{t('switcher_add_media')}</span>
            </button>
            <button
              onClick={() => localImageInputRef.current?.click()}
              className="px-2 py-1.5 rounded-xl bg-pink-500/15 hover:bg-pink-500/25 border border-pink-500/40 text-pink-200 text-[11px] font-semibold transition flex items-center justify-center gap-1.5"
            >
              <ImageIcon className="w-3.5 h-3.5 text-pink-400" />
              <span className="truncate">{t('switcher_add_image')}</span>
            </button>
            <button
              onClick={() => setShowPhoneCamModal(true)}
              className="px-2 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-200 text-[11px] font-semibold transition flex items-center justify-center gap-1.5 relative"
            >
              <Smartphone className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="truncate">{t('switcher_phone_cam')}</span>
              {phoneCameras.length > 0 ? (
                <span className="px-1.5 py-0.2 rounded-full bg-emerald-500 text-dark-950 text-[9px] font-mono font-bold leading-tight shrink-0">
                  {phoneCameras.length}
                </span>
              ) : (
                <QrCode className="w-3 h-3 text-emerald-300/80 shrink-0" />
              )}
            </button>
          </div>

          {/* Active Sources List */}
          <div className="flex flex-col gap-1 max-h-28 overflow-y-auto pr-0.5">
            {sources.length === 0 ? (
              <div className="text-[11px] text-muted text-center py-3 bg-dark-900/50 rounded-xl border border-dashed border-dark-600">
                {t('switcher_no_sources')}
              </div>
            ) : (
              sources.map((src) => (
                <div
                  key={src.id}
                  className="flex items-center justify-between gap-2 bg-dark-900/70 border border-dark-600/60 rounded-lg px-2 py-1.5 text-[11px]"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    {src.kind === 'screen' && <MonitorUp className="w-3.5 h-3.5 text-accent-light shrink-0" />}
                    {src.kind === 'camera' && (
                      src.isPhoneCamera ? (
                        <Smartphone className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <Camera className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      )
                    )}
                    {src.kind === 'mic' && <Mic className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                    {src.kind === 'media_video' && <Film className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
                    {src.kind === 'media_image' && <ImageIcon className="w-3.5 h-3.5 text-pink-400 shrink-0" />}
                    <span className="text-gray-200 truncate">{src.name}</span>
                    {src.hasAudio && (
                      <span className="text-[9px] font-mono px-1 rounded bg-emerald-500/20 text-emerald-300 shrink-0">
                        AUD
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {src.kind === 'media_video' && (
                      <button
                        onClick={() => toggleMediaPlayback(src.id)}
                        className="p-1 rounded hover:bg-dark-700 text-gray-300"
                        title={src.paused ? 'Play' : 'Pause'}
                      >
                        {src.paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                      </button>
                    )}
                    <button
                      onClick={() => removeSource(src.id)}
                      className="p-1 rounded hover:bg-rose-500/20 text-muted hover:text-rose-400"
                      title="Remove source"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Scene Layout & Source Binding */}
          {activeEditScene && (
            <div className="mt-auto pt-2 border-t border-dark-600/60 flex flex-col gap-2">
              <div className="flex items-center justify-between text-[10px] text-muted uppercase font-bold">
                <span>{t('switcher_layout')} — {activeEditScene.name}</span>
              </div>

              {/* Layout Pills */}
              <div className="grid grid-cols-3 gap-1 bg-dark-900 p-0.5 rounded-xl border border-dark-600">
                {(
                  [
                    { key: 'fullscreen', label: t('switcher_layout_full'), icon: Maximize2 },
                    { key: 'pip', label: t('switcher_layout_pip'), icon: PictureInPicture2 },
                    { key: 'side-by-side', label: t('switcher_layout_split'), icon: Columns2 },
                  ] as { key: LayoutMode; label: string; icon: React.ComponentType<{ className?: string }> }[]
                ).map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.key}
                      onClick={() => updateScene(activeEditScene.id, { layout: item.key })}
                      className={`py-1 px-1.5 rounded-lg text-[10px] font-semibold flex items-center justify-center gap-1 transition ${
                        activeEditScene.layout === item.key
                          ? 'bg-accent text-white'
                          : 'text-muted hover:text-gray-200'
                      }`}
                    >
                      <Icon className="w-3 h-3" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Primary / Secondary Source Selectors */}
              <div className="grid grid-cols-1 gap-1.5">
                <select
                  value={activeEditScene.primarySourceId || ''}
                  onChange={(e) =>
                    updateScene(activeEditScene.id, { primarySourceId: e.target.value || null })
                  }
                  className="bg-dark-900 border border-dark-600 rounded-lg px-2 py-1 text-[11px] text-gray-200 focus:outline-none focus:border-accent"
                >
                  <option value="">{t('switcher_primary_none')}</option>
                  {videoSources.map((s) => (
                    <option key={s.id} value={s.id}>
                      1: {s.name}
                    </option>
                  ))}
                </select>

                {activeEditScene.layout !== 'fullscreen' && (
                  <div className="flex items-center gap-1.5">
                    <select
                      value={activeEditScene.secondarySourceId || ''}
                      onChange={(e) =>
                        updateScene(activeEditScene.id, { secondarySourceId: e.target.value || null })
                      }
                      className="flex-1 bg-dark-900 border border-dark-600 rounded-lg px-2 py-1 text-[11px] text-gray-200 focus:outline-none focus:border-accent"
                    >
                      <option value="">{t('switcher_secondary_none')}</option>
                      {videoSources.map((s) => (
                        <option key={s.id} value={s.id}>
                          2: {s.name}
                        </option>
                      ))}
                    </select>

                    {activeEditScene.layout === 'pip' && (
                      <select
                        value={activeEditScene.pipCorner}
                        onChange={(e) =>
                          updateScene(activeEditScene.id, { pipCorner: e.target.value as PipCorner })
                        }
                        className="bg-dark-900 border border-dark-600 rounded-lg px-1.5 py-1 text-[10px] font-mono text-gray-200 focus:outline-none focus:border-accent"
                        title="PiP Corner"
                      >
                        <option value="bottom-right">BR</option>
                        <option value="bottom-left">BL</option>
                        <option value="top-right">TR</option>
                        <option value="top-left">TL</option>
                      </select>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Panel 3: Lower-Third Overlay */}
        <div className="bg-dark-800/80 border border-dark-600/70 rounded-2xl p-3 flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-gray-200 flex items-center gap-1.5">
              <Type className="w-3.5 h-3.5 text-accent-light" />
              {t('switcher_lower_third')}
            </span>
            <button
              onClick={() => updateLowerThird({ enabled: !lowerThird.enabled })}
              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase transition ${
                lowerThird.enabled
                  ? 'bg-emerald-500 text-dark-950'
                  : 'bg-dark-700 text-muted hover:text-gray-200'
              }`}
            >
              {lowerThird.enabled ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="flex flex-col gap-2">
            <div>
              <label className="text-[10px] text-muted uppercase font-semibold block mb-1">
                {t('switcher_lt_title')}
              </label>
              <input
                type="text"
                value={lowerThird.title}
                onChange={(e) => updateLowerThird({ title: e.target.value })}
                placeholder="Announcement Title"
                className="w-full bg-dark-900 border border-dark-600 rounded-xl px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-accent"
              />
            </div>

            <div>
              <label className="text-[10px] text-muted uppercase font-semibold block mb-1">
                {t('switcher_lt_subtitle')}
              </label>
              <input
                type="text"
                value={lowerThird.subtitle}
                onChange={(e) => updateLowerThird({ subtitle: e.target.value })}
                placeholder="Speaker name or details"
                className="w-full bg-dark-900 border border-dark-600 rounded-xl px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-accent"
              />
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-[10px] text-muted uppercase font-semibold">Accent</span>
              <div className="flex items-center gap-1.5">
                {ACCENT_COLORS.map((color) => (
                  <button
                    key={color}
                    onClick={() => updateLowerThird({ accentColor: color })}
                    className={`w-5 h-5 rounded-full border-2 transition ${
                      lowerThird.accentColor === color ? 'border-white scale-110' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: color }}
                  />
                ))}
              </div>
            </div>

            {activeEditScene && (
              <label className="flex items-center justify-between bg-dark-900/60 border border-dark-600/60 rounded-xl px-2.5 py-2 mt-1 cursor-pointer">
                <span className="text-[11px] text-gray-300">
                  {t('switcher_lt_scene_toggle')} ({activeEditScene.name})
                </span>
                <input
                  type="checkbox"
                  checked={activeEditScene.showLowerThird}
                  onChange={(e) =>
                    updateScene(activeEditScene.id, { showLowerThird: e.target.checked })
                  }
                  className="accent-indigo-500 w-3.5 h-3.5"
                />
              </label>
            )}
          </div>
        </div>

        {/* Panel 4: Live Audio Mixer */}
        <div className="bg-dark-800/80 border border-dark-600/70 rounded-2xl p-3 flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-gray-200 flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-accent-light" />
              {t('switcher_audio_mixer')}
            </span>
            <div className="flex items-center gap-1">
              <button
                onClick={toggleDucking}
                className={`px-2 py-0.5 rounded-lg text-[10px] font-bold transition ${
                  duckingActive
                    ? 'bg-amber-500 text-dark-950'
                    : 'bg-dark-700 text-muted hover:text-gray-200'
                }`}
                title="Duck non-mic audio channels to 25%"
              >
                DUCK
              </button>
              <button
                onClick={toggleLocalMonitor}
                className={`p-1 rounded-lg transition ${
                  localMonitor
                    ? 'bg-accent/25 text-accent-light'
                    : 'bg-dark-700 text-muted hover:text-gray-200'
                }`}
                title={t('switcher_local_monitor')}
              >
                <Headphones className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Master Bus */}
          <div className="bg-dark-900/80 border border-dark-600/80 rounded-xl p-2 flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-white uppercase tracking-wide">
                {t('switcher_master_out')}
              </span>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-mono text-muted">
                  {Math.round(masterVolume * 100)}%
                </span>
                <button
                  onClick={toggleMasterMute}
                  className={`p-1 rounded-lg transition ${
                    masterMuted
                      ? 'bg-rose-500/20 text-rose-400'
                      : 'bg-dark-700 text-emerald-400 hover:bg-dark-600'
                  }`}
                >
                  {masterMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
            {/* Master VU Bar */}
            <div className="w-full h-2 bg-dark-950 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-emerald-500 via-yellow-400 to-rose-500 transition-all duration-75"
                style={{ width: `${Math.round(masterVu * 100)}%` }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.05}
              value={masterVolume}
              onChange={(e) => setMasterVolume(Number(e.target.value))}
              className="w-full accent-indigo-500 h-1.5 cursor-pointer"
            />
          </div>

          {/* Per-Channel Strips */}
          <div className="flex flex-col gap-1.5 overflow-y-auto flex-1 pr-0.5">
            {audioChannels.length === 0 ? (
              <div className="text-[11px] text-muted text-center py-4 bg-dark-900/40 rounded-xl border border-dashed border-dark-600">
                {t('switcher_no_audio_channels')}
              </div>
            ) : (
              audioChannels.map((ch) => (
                <div
                  key={ch.sourceId}
                  className="bg-dark-900/60 border border-dark-600/60 rounded-xl p-2 flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[11px] font-medium text-gray-200 truncate">
                      {ch.name}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[10px] font-mono text-muted">
                        {Math.round(ch.volume * 100)}%
                      </span>
                      <button
                        onClick={() => toggleChannelDuck(ch.sourceId)}
                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold transition ${
                          ch.ducked ? 'bg-amber-500/30 text-amber-300' : 'bg-dark-700 text-muted hover:text-gray-200'
                        }`}
                        title="Duck channel"
                      >
                        -12dB
                      </button>
                      <button
                        onClick={() => toggleChannelMute(ch.sourceId)}
                        className={`p-1 rounded transition ${
                          ch.muted ? 'bg-rose-500/20 text-rose-400' : 'bg-dark-700 text-gray-300 hover:text-white'
                        }`}
                      >
                        {ch.muted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                      </button>
                    </div>
                  </div>
                  <div className="w-full h-1.5 bg-dark-950 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-emerald-500 via-yellow-400 to-rose-500 transition-all duration-75"
                      style={{ width: `${Math.round(ch.vu * 100)}%` }}
                    />
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={ch.volume}
                    onChange={(e) => setChannelVolume(ch.sourceId, Number(e.target.value))}
                    className="w-full accent-indigo-500 h-1 cursor-pointer"
                  />
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Uploaded Media / Image Picker Modal */}
      {showMediaModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowMediaModal(false)}
        >
          <div
            className="bg-dark-800 border border-dark-500 rounded-2xl w-full max-w-lg max-h-[75vh] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-dark-600 flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Film className="w-4 h-4 text-accent-light" />
                {t('switcher_select_media')}
              </h3>
              <button
                onClick={() => setShowMediaModal(false)}
                className="p-1 rounded-lg hover:bg-dark-700 text-muted hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 overflow-y-auto flex-1 flex flex-col gap-1.5">
              {visualMediaFiles.length === 0 ? (
                <div className="text-center py-8 text-xs text-muted">
                  {t('switcher_no_media_files')}
                </div>
              ) : (
                visualMediaFiles.map((file) => {
                  const lowerExt = (file.extension || '').toLowerCase();
                  const isImg = Boolean(file.isImage) || IMAGE_EXTENSIONS.has(lowerExt);
                  const isVid = !isImg && (file.isVideo || VIDEO_EXTENSIONS.has(lowerExt));
                  return (
                    <button
                      key={file.path}
                      onClick={() =>
                        handleSelectMediaFile(file.path, file.name, file.extension, file.isVideo, file.isImage)
                      }
                      className="w-full text-left px-3 py-2.5 rounded-xl bg-dark-900/70 hover:bg-dark-700 border border-dark-600/60 flex items-center justify-between gap-2 transition"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {isVid ? (
                          <Film className="w-4 h-4 text-sky-400 shrink-0" />
                        ) : (
                          <ImageIcon className="w-4 h-4 text-pink-400 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-xs font-semibold text-gray-100 truncate">
                              {file.name}
                            </span>
                            <span
                              className={`text-[9px] font-mono font-bold uppercase px-1.5 py-0.5 rounded shrink-0 ${
                                isVid
                                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                                  : 'bg-pink-500/20 text-pink-300 border border-pink-500/30'
                              }`}
                            >
                              {isVid ? t('badge_video') : t('badge_image')}
                            </span>
                          </div>
                          <div className="text-[10px] text-muted font-mono">
                            {file.sizeFormatted} • {file.extension}
                          </div>
                        </div>
                      </div>
                      <span className="text-[10px] font-bold px-2 py-1 rounded-lg bg-accent/20 text-accent-light shrink-0">
                        {t('btn_add')}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
      {/* Phone Camera Wireless Pairing Modal */}
      <PhoneCamModal
        isOpen={showPhoneCamModal}
        onClose={() => setShowPhoneCamModal(false)}
      />
    </div>
  );
}
