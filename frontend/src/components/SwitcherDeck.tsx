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
import { copyToClipboard } from '../utils/clipboard';
import PhoneCamModal from './PhoneCamModal';
import SwitcherAudioMixer from './switcher/SwitcherAudioMixer';
import SwitcherScenesPanel from './switcher/SwitcherScenesPanel';
import SwitcherLowerThirdPanel from './switcher/SwitcherLowerThirdPanel';
import SwitcherMediaPickerModal from './switcher/SwitcherMediaPickerModal';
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
  Trash2,
  Check,
  X,
  Users,
  Copy,
  Columns2,
  Maximize2,
  PictureInPicture2,
  Play,
  Pause,
  AlertCircle,
  Tv,
  Sparkles,
} from 'lucide-react';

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

  const scenes = useSwitcherStore((s) => s.scenes);
  const programSceneId = useSwitcherStore((s) => s.programSceneId);
  const previewSceneId = useSwitcherStore((s) => s.previewSceneId);
  const studioMode = useSwitcherStore((s) => s.studioMode);
  const transitionType = useSwitcherStore((s) => s.transitionType);
  const transitionDurationMs = useSwitcherStore((s) => s.transitionDurationMs);
  const resolution = useSwitcherStore((s) => s.resolution);
  const sources = useSwitcherStore((s) => s.sources);
  const phoneCameras = useSwitcherStore((s) => s.phoneCameras);
  const isLive = useSwitcherStore((s) => s.isLive);
  const isStarting = useSwitcherStore((s) => s.isStarting);
  const receiverCount = useSwitcherStore((s) => s.receiverCount);
  const startedAt = useSwitcherStore((s) => s.startedAt);
  const error = useSwitcherStore((s) => s.error);

  const updateScene = useSwitcherStore((s) => s.updateScene);
  const setStudioMode = useSwitcherStore((s) => s.setStudioMode);
  const setTransitionType = useSwitcherStore((s) => s.setTransitionType);
  const setTransitionDuration = useSwitcherStore((s) => s.setTransitionDuration);
  const executeTransition = useSwitcherStore((s) => s.executeTransition);
  const setResolution = useSwitcherStore((s) => s.setResolution);
  const addScreenSource = useSwitcherStore((s) => s.addScreenSource);
  const addCameraSource = useSwitcherStore((s) => s.addCameraSource);
  const addMicSource = useSwitcherStore((s) => s.addMicSource);
  const addMediaSource = useSwitcherStore((s) => s.addMediaSource);
  const toggleMediaPlayback = useSwitcherStore((s) => s.toggleMediaPlayback);
  const removeSource = useSwitcherStore((s) => s.removeSource);
  const ensurePhoneCamReady = useSwitcherStore((s) => s.ensurePhoneCamReady);
  const goLive = useSwitcherStore((s) => s.goLive);
  const stopLive = useSwitcherStore((s) => s.stopLive);
  const refreshStatus = useSwitcherStore((s) => s.refreshStatus);
  const clearError = useSwitcherStore((s) => s.clearError);

  const programCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const localImageInputRef = useRef<HTMLInputElement | null>(null);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [showMediaModal, setShowMediaModal] = useState(false);
  const [showPhoneCamModal, setShowPhoneCamModal] = useState(false);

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

  const handleCopyUrl = async (path: string) => {
    const fullUrl = `${window.location.origin}${path}`;
    const ok = await copyToClipboard(fullUrl);
    if (ok) {
      setCopiedUrl(path);
      setTimeout(() => setCopiedUrl((prev) => (prev === path ? null : prev)), 2000);
    }
  };

  const openMediaPicker = () => {
    setShowMediaModal(true);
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
        <SwitcherScenesPanel />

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
        <SwitcherLowerThirdPanel />

        {/* Panel 4: Live Audio Mixer */}
        <SwitcherAudioMixer />
      </div>

      {/* Uploaded Media / Image Picker Modal */}
      {showMediaModal && (
        <SwitcherMediaPickerModal onClose={() => setShowMediaModal(false)} />
      )}
      {/* Phone Camera Wireless Pairing Modal */}
      <PhoneCamModal
        isOpen={showPhoneCamModal}
        onClose={() => setShowPhoneCamModal(false)}
      />
    </div>
  );
}
