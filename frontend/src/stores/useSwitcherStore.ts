import { create } from 'zustand';
import {
  switcherEngine,
  type AudioChannelInfo,
  type LayoutMode,
  type LowerThirdConfig,
  type PhoneCameraInfo,
  type PipCorner,
  type ResolutionKey,
  type SwitcherScene,
  type SwitcherSourceInfo,
  type TransitionType,
} from '../services/switcher-engine';

const DEFAULT_SCENES: SwitcherScene[] = [
  {
    id: 'scene_pres_cam',
    name: 'Presentation + Cam',
    primarySourceId: null,
    secondarySourceId: null,
    layout: 'pip',
    pipCorner: 'bottom-right',
    showLowerThird: true,
    standbyTitle: 'Presentation + Camera',
    standbySubtitle: 'Add a Screen Share or Media + Camera source to begin',
  },
  {
    id: 'scene_screen',
    name: 'Screen Share',
    primarySourceId: null,
    secondarySourceId: null,
    layout: 'fullscreen',
    pipCorner: 'bottom-right',
    showLowerThird: true,
    standbyTitle: 'Screen Share',
    standbySubtitle: 'Click "+ Screen Share" to capture a screen, window, or browser tab',
  },
  {
    id: 'scene_camera',
    name: 'Camera Only',
    primarySourceId: null,
    secondarySourceId: null,
    layout: 'fullscreen',
    pipCorner: 'bottom-right',
    showLowerThird: true,
    standbyTitle: 'Camera Feed',
    standbySubtitle: 'Click "+ Camera" to connect a webcam',
  },
  {
    id: 'scene_standby',
    name: 'Standby Card',
    primarySourceId: null,
    secondarySourceId: null,
    layout: 'fullscreen',
    pipCorner: 'bottom-right',
    showLowerThird: false,
    standbyTitle: 'Broadcast Starting Soon',
    standbySubtitle: 'FallingLight PR & Presentation Studio',
  },
];

interface SwitcherState {
  // Scenes & Monitors
  scenes: SwitcherScene[];
  programSceneId: string;
  previewSceneId: string;
  studioMode: boolean;

  // Transitions & Output
  transitionType: TransitionType;
  transitionDurationMs: number;
  resolution: ResolutionKey;
  lowerThird: LowerThirdConfig;

  // Sources & Audio Mixer
  sources: SwitcherSourceInfo[];
  phoneCameras: PhoneCameraInfo[];
  audioChannels: AudioChannelInfo[];
  masterVolume: number;
  masterMuted: boolean;
  masterVu: number;
  localMonitor: boolean;
  duckingActive: boolean;

  // Broadcast Status
  isLive: boolean;
  isStarting: boolean;
  broadcasterConnected: boolean;
  receiverCount: number;
  startedAt: number | null;
  error: string | null;

  // Scene Actions
  selectPreviewScene: (sceneId: string) => void;
  selectProgramScene: (sceneId: string) => void;
  createScene: (name: string) => void;
  renameScene: (sceneId: string, name: string) => void;
  deleteScene: (sceneId: string) => void;
  updateScene: (sceneId: string, patch: Partial<Omit<SwitcherScene, 'id'>>) => void;

  // Studio & Transition Actions
  setStudioMode: (enabled: boolean) => void;
  setTransitionType: (type: TransitionType) => void;
  setTransitionDuration: (ms: number) => void;
  executeTransition: () => void;
  setResolution: (res: ResolutionKey) => void;
  updateLowerThird: (patch: Partial<LowerThirdConfig>) => void;

  // Source Actions
  addScreenSource: (name?: string) => Promise<boolean>;
  addCameraSource: (name?: string) => Promise<boolean>;
  addMicSource: (name?: string) => Promise<boolean>;
  addMediaSource: (filePath: string, name: string, isVideo: boolean) => Promise<boolean>;
  toggleMediaPlayback: (sourceId: string) => void;
  removeSource: (sourceId: string) => void;

  // Audio Mixer Actions
  setChannelVolume: (sourceId: string, volume: number) => void;
  toggleChannelMute: (sourceId: string) => void;
  toggleChannelDuck: (sourceId: string) => void;
  setMasterVolume: (volume: number) => void;
  toggleMasterMute: () => void;
  toggleLocalMonitor: () => void;
  toggleDucking: () => void;

  // Broadcast Actions
  ensurePhoneCamReady: () => Promise<boolean>;
  requestPhoneCameraOffer: (cameraId: string) => void;
  goLive: () => Promise<boolean>;
  stopLive: () => Promise<void>;
  refreshStatus: () => Promise<void>;
  clearError: () => void;
}

function syncEngineScenes(scenes: SwitcherScene[], programId: string, previewId: string) {
  const prog = scenes.find((s) => s.id === programId) || scenes[0] || null;
  const prev = scenes.find((s) => s.id === previewId) || prog;
  switcherEngine.setScenes(prog, prev);
}

export const useSwitcherStore = create<SwitcherState>((set, get) => ({
  scenes: DEFAULT_SCENES,
  programSceneId: 'scene_standby',
  previewSceneId: 'scene_pres_cam',
  studioMode: true,

  transitionType: 'fade',
  transitionDurationMs: 500,
  resolution: '720p',
  lowerThird: {
    enabled: false,
    title: 'FallingLight Live Studio',
    subtitle: 'School PR & Presentation Broadcast',
    accentColor: '#6366f1',
  },

  sources: [],
  phoneCameras: [],
  audioChannels: [],
  masterVolume: 1.0,
  masterMuted: false,
  masterVu: 0,
  localMonitor: false,
  duckingActive: false,

  isLive: false,
  isStarting: false,
  broadcasterConnected: false,
  receiverCount: 0,
  startedAt: null,
  error: null,

  selectPreviewScene: (sceneId) => {
    const { scenes, programSceneId, studioMode, transitionType, transitionDurationMs } = get();
    if (!studioMode) {
      // Single-monitor mode: clicking a scene transitions directly to Program
      const fromScene = scenes.find((s) => s.id === programSceneId) || null;
      const toScene = scenes.find((s) => s.id === sceneId) || null;
      set({ programSceneId: sceneId, previewSceneId: sceneId });
      switcherEngine.triggerTransition(fromScene, toScene, transitionType, transitionDurationMs);
      syncEngineScenes(scenes, sceneId, sceneId);
      return;
    }
    set({ previewSceneId: sceneId });
    syncEngineScenes(scenes, programSceneId, sceneId);
  },

  selectProgramScene: (sceneId) => {
    const { scenes, programSceneId, previewSceneId, transitionType, transitionDurationMs } = get();
    const fromScene = scenes.find((s) => s.id === programSceneId) || null;
    const toScene = scenes.find((s) => s.id === sceneId) || null;
    set({ programSceneId: sceneId });
    switcherEngine.triggerTransition(fromScene, toScene, transitionType, transitionDurationMs);
    syncEngineScenes(scenes, sceneId, previewSceneId);
  },

  createScene: (name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const id = `scene_${Date.now().toString(36)}`;
    const newScene: SwitcherScene = {
      id,
      name: trimmed,
      primarySourceId: null,
      secondarySourceId: null,
      layout: 'fullscreen',
      pipCorner: 'bottom-right',
      showLowerThird: true,
      standbyTitle: trimmed,
      standbySubtitle: 'Assign a source below',
    };
    const scenes = [...get().scenes, newScene];
    set({ scenes, previewSceneId: id });
    syncEngineScenes(scenes, get().programSceneId, id);
  },

  renameScene: (sceneId, name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const scenes = get().scenes.map((s) => (s.id === sceneId ? { ...s, name: trimmed } : s));
    set({ scenes });
    syncEngineScenes(scenes, get().programSceneId, get().previewSceneId);
  },

  deleteScene: (sceneId) => {
    const { scenes, programSceneId, previewSceneId } = get();
    if (scenes.length <= 1) return;
    const remaining = scenes.filter((s) => s.id !== sceneId);
    const nextProg = programSceneId === sceneId ? remaining[0].id : programSceneId;
    const nextPrev = previewSceneId === sceneId ? remaining[0].id : previewSceneId;
    set({ scenes: remaining, programSceneId: nextProg, previewSceneId: nextPrev });
    syncEngineScenes(remaining, nextProg, nextPrev);
  },

  updateScene: (sceneId, patch) => {
    const scenes = get().scenes.map((s) => (s.id === sceneId ? { ...s, ...patch } : s));
    set({ scenes });
    syncEngineScenes(scenes, get().programSceneId, get().previewSceneId);
  },

  setStudioMode: (enabled) => {
    const { scenes, programSceneId } = get();
    set({ studioMode: enabled });
    if (!enabled) {
      set({ previewSceneId: programSceneId });
      syncEngineScenes(scenes, programSceneId, programSceneId);
    }
  },

  setTransitionType: (type) => set({ transitionType: type }),

  setTransitionDuration: (ms) => set({ transitionDurationMs: Math.max(100, Math.min(3000, ms)) }),

  executeTransition: () => {
    const { scenes, programSceneId, previewSceneId, transitionType, transitionDurationMs } = get();
    if (programSceneId === previewSceneId) return;
    const fromScene = scenes.find((s) => s.id === programSceneId) || null;
    const toScene = scenes.find((s) => s.id === previewSceneId) || null;

    // Swap preview and program (classic OBS Studio Mode behavior)
    const nextProgramId = previewSceneId;
    const nextPreviewId = programSceneId;
    set({ programSceneId: nextProgramId, previewSceneId: nextPreviewId });
    switcherEngine.triggerTransition(fromScene, toScene, transitionType, transitionDurationMs);
    syncEngineScenes(scenes, nextProgramId, nextPreviewId);
  },

  setResolution: (res) => {
    switcherEngine.setResolution(res);
    set({ resolution: res });
  },

  updateLowerThird: (patch) => {
    const next = { ...get().lowerThird, ...patch };
    switcherEngine.setLowerThird(next);
    set({ lowerThird: next });
  },

  addScreenSource: async (name) => {
    set({ error: null });
    try {
      const info = await switcherEngine.addScreenSource(name);
      // Auto-assign to active preview scene (and screen preset if empty)
      const { scenes, previewSceneId, programSceneId } = get();
      const updated = scenes.map((sc) => {
        if (sc.id === previewSceneId && !sc.primarySourceId) {
          return { ...sc, primarySourceId: info.id };
        }
        if (sc.id === 'scene_screen' && !sc.primarySourceId) {
          return { ...sc, primarySourceId: info.id };
        }
        if (sc.id === 'scene_pres_cam' && !sc.primarySourceId) {
          return { ...sc, primarySourceId: info.id };
        }
        return sc;
      });
      set({ scenes: updated });
      syncEngineScenes(updated, programSceneId, previewSceneId);
      return true;
    } catch (err: unknown) {
      const domErr = err as { name?: string; message?: string };
      if (domErr?.name !== 'NotAllowedError' && domErr?.name !== 'AbortError') {
        set({ error: domErr?.message || 'Failed to capture screen' });
      }
      return false;
    }
  },

  addCameraSource: async (name) => {
    set({ error: null });
    try {
      const info = await switcherEngine.addCameraSource(name);
      const { scenes, previewSceneId, programSceneId } = get();
      const updated = scenes.map((sc) => {
        if (sc.id === 'scene_camera' && !sc.primarySourceId) {
          return { ...sc, primarySourceId: info.id };
        }
        if (sc.id === 'scene_pres_cam' && !sc.secondarySourceId) {
          return { ...sc, secondarySourceId: info.id };
        }
        if (sc.id === previewSceneId) {
          if (!sc.primarySourceId) return { ...sc, primarySourceId: info.id };
          if (!sc.secondarySourceId && sc.layout !== 'fullscreen') {
            return { ...sc, secondarySourceId: info.id };
          }
        }
        return sc;
      });
      set({ scenes: updated });
      syncEngineScenes(updated, programSceneId, previewSceneId);
      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to access camera';
      set({ error: msg });
      return false;
    }
  },

  addMicSource: async (name) => {
    set({ error: null });
    try {
      await switcherEngine.addMicSource(name);
      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to access microphone';
      set({ error: msg });
      return false;
    }
  },

  addMediaSource: async (filePath, name, isVideo) => {
    set({ error: null });
    try {
      const info = await switcherEngine.addMediaSource(filePath, name, isVideo);
      const { scenes, previewSceneId, programSceneId } = get();
      const updated = scenes.map((sc) => {
        if (sc.id === previewSceneId && !sc.primarySourceId) {
          return { ...sc, primarySourceId: info.id };
        }
        return sc;
      });
      set({ scenes: updated });
      syncEngineScenes(updated, programSceneId, previewSceneId);
      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to load media source';
      set({ error: msg });
      return false;
    }
  },

  toggleMediaPlayback: (sourceId) => {
    switcherEngine.toggleMediaPlayback(sourceId);
  },

  removeSource: (sourceId) => {
    switcherEngine.removeSource(sourceId);
    const { scenes, programSceneId, previewSceneId } = get();
    const cleaned = scenes.map((sc) => ({
      ...sc,
      primarySourceId: sc.primarySourceId === sourceId ? null : sc.primarySourceId,
      secondarySourceId: sc.secondarySourceId === sourceId ? null : sc.secondarySourceId,
    }));
    set({ scenes: cleaned });
    syncEngineScenes(cleaned, programSceneId, previewSceneId);
  },

  setChannelVolume: (sourceId, volume) => {
    switcherEngine.setChannelVolume(sourceId, volume);
  },

  toggleChannelMute: (sourceId) => {
    const ch = get().audioChannels.find((c) => c.sourceId === sourceId);
    if (ch) switcherEngine.setChannelMuted(sourceId, !ch.muted);
  },

  toggleChannelDuck: (sourceId) => {
    const ch = get().audioChannels.find((c) => c.sourceId === sourceId);
    if (ch) switcherEngine.setChannelDucked(sourceId, !ch.ducked);
  },

  setMasterVolume: (volume) => {
    switcherEngine.setMasterVolume(volume);
    set({ masterVolume: volume });
  },

  toggleMasterMute: () => {
    const next = !get().masterMuted;
    switcherEngine.setMasterMuted(next);
    set({ masterMuted: next });
  },

  toggleLocalMonitor: () => {
    const next = !get().localMonitor;
    switcherEngine.setLocalMonitor(next);
    set({ localMonitor: next });
  },

  toggleDucking: () => {
    const next = !get().duckingActive;
    switcherEngine.setDuckingActive(next);
    set({ duckingActive: next });
  },

  ensurePhoneCamReady: async () => {
    return switcherEngine.ensurePhoneCamReady();
  },

  requestPhoneCameraOffer: (cameraId) => {
    switcherEngine.requestCameraOffer(cameraId);
  },

  goLive: async () => {
    const { scenes, programSceneId } = get();
    const prog = scenes.find((s) => s.id === programSceneId);
    set({ isStarting: true, error: null });
    const ok = await switcherEngine.goLive(prog?.name || 'Live');
    set({ isStarting: false });
    return ok;
  },

  stopLive: async () => {
    await switcherEngine.stopLive();
  },

  refreshStatus: async () => {
    const status = await switcherEngine.fetchStatus();
    if (status && !switcherEngine.isLive) {
      set({
        receiverCount: status.receiverCount,
      });
    }
  },

  clearError: () => set({ error: null }),
}));

// Initial sync to engine
{
  const state = useSwitcherStore.getState();
  syncEngineScenes(state.scenes, state.programSceneId, state.previewSceneId);
  switcherEngine.setLowerThird(state.lowerThird);
}

// Subscribe to engine events
switcherEngine.onSourcesChange((sources) => {
  const { scenes, sources: prevSources, programSceneId, previewSceneId } = useSwitcherStore.getState();
  const prevIds = new Set(prevSources.map((s) => s.id));
  const validIds = new Set(sources.map((s) => s.id));
  const newPhoneCams = sources.filter((s) => s.isPhoneCamera && s.hasVideo && !prevIds.has(s.id));

  let scenesChanged = false;
  let nextScenes = scenes.map((sc) => {
    const nextPrimary = sc.primarySourceId && !validIds.has(sc.primarySourceId) ? null : sc.primarySourceId;
    const nextSecondary = sc.secondarySourceId && !validIds.has(sc.secondarySourceId) ? null : sc.secondarySourceId;
    if (nextPrimary !== sc.primarySourceId || nextSecondary !== sc.secondarySourceId) {
      scenesChanged = true;
      return { ...sc, primarySourceId: nextPrimary, secondarySourceId: nextSecondary };
    }
    return sc;
  });

  // Auto-assign newly arriving phone camera to empty camera / PiP slots
  if (newPhoneCams.length > 0) {
    const firstCam = newPhoneCams[0];
    nextScenes = nextScenes.map((sc) => {
      if (sc.id === 'scene_camera' && !sc.primarySourceId) {
        scenesChanged = true;
        return { ...sc, primarySourceId: firstCam.id };
      }
      if (sc.id === 'scene_pres_cam' && !sc.secondarySourceId) {
        scenesChanged = true;
        return { ...sc, secondarySourceId: firstCam.id };
      }
      if (sc.id === previewSceneId) {
        if (!sc.primarySourceId) {
          scenesChanged = true;
          return { ...sc, primarySourceId: firstCam.id };
        }
        if (!sc.secondarySourceId && sc.layout !== 'fullscreen') {
          scenesChanged = true;
          return { ...sc, secondarySourceId: firstCam.id };
        }
      }
      return sc;
    });
  }

  if (scenesChanged) {
    useSwitcherStore.setState({ sources, scenes: nextScenes });
    syncEngineScenes(nextScenes, programSceneId, previewSceneId);
  } else {
    useSwitcherStore.setState({ sources });
  }
});

switcherEngine.onPhoneCamerasChange((phoneCameras) => {
  useSwitcherStore.setState({ phoneCameras });
});

switcherEngine.onAudioUpdate((audioChannels, masterVu) => {
  useSwitcherStore.setState({ audioChannels, masterVu });
});

switcherEngine.onBroadcastStatus((status) => {
  useSwitcherStore.setState((prev) => ({
    isLive: status.live,
    broadcasterConnected: status.broadcasterConnected,
    receiverCount: status.receiverCount,
    startedAt: status.startedAt,
    error: status.error !== undefined ? status.error : prev.error,
  }));
});

export type { LayoutMode, PipCorner, TransitionType, ResolutionKey, LowerThirdConfig, PhoneCameraInfo };
