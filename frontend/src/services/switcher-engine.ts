/**
 * Switcher Engine — OBS-style Web Video Switcher Service
 *
 * Manages:
 * 1. Multi-source capture (Screen/Window/Tab w/ Audio, Camera, Mic, Uploaded Media Video/Image)
 * 2. Real-time 16:9 HTML5 Canvas compositor (720p / 1080p, 30fps) with Layouts, Lower-Third, Cut/Fade transitions
 * 3. Web Audio API live mixer (per-channel Gain + Analyser VU + Ducking + Master -> MediaStreamAudioDestination)
 * 4. WebRTC broadcaster over /ws/switcher?role=broadcaster signaling protocol
 *
 * Note: Does NOT import Zustand stores directly to avoid circular dependencies.
 */

export type SourceKind = 'screen' | 'camera' | 'mic' | 'media_video' | 'media_image';
export type LayoutMode = 'fullscreen' | 'pip' | 'side-by-side';
export type PipCorner = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
export type TransitionType = 'cut' | 'fade';
export type ResolutionKey = '720p' | '1080p';

export interface ResolutionPreset {
  key: ResolutionKey;
  label: string;
  width: number;
  height: number;
}

export const RESOLUTIONS: Record<ResolutionKey, ResolutionPreset> = {
  '720p': { key: '720p', label: '1280×720 (HD)', width: 1280, height: 720 },
  '1080p': { key: '1080p', label: '1920×1080 (Full HD)', width: 1920, height: 1080 },
};

export interface LowerThirdConfig {
  enabled: boolean;
  title: string;
  subtitle: string;
  accentColor: string;
}

export interface SwitcherSourceInfo {
  id: string;
  name: string;
  kind: SourceKind;
  hasVideo: boolean;
  hasAudio: boolean;
  active: boolean;
  mediaUrl?: string;
  paused?: boolean;
  isPhoneCamera?: boolean;
}

export interface PhoneCameraInfo {
  cameraId: string;
  name: string;
  connected: boolean;
  streaming: boolean;
  sourceId: string;
}

export interface SwitcherScene {
  id: string;
  name: string;
  primarySourceId: string | null;
  secondarySourceId: string | null;
  layout: LayoutMode;
  pipCorner: PipCorner;
  showLowerThird: boolean;
  standbyTitle?: string;
  standbySubtitle?: string;
}

export interface AudioChannelInfo {
  sourceId: string;
  name: string;
  kind: SourceKind;
  volume: number; // 0..1.5 (1.0 = 100%)
  muted: boolean;
  ducked: boolean;
  vu: number; // 0..1
}

export interface BroadcastStatusEvent {
  live: boolean;
  broadcasterConnected: boolean;
  receiverCount: number;
  startedAt: number | null;
  error?: string | null;
}

interface InternalSource {
  info: SwitcherSourceInfo;
  stream?: MediaStream;
  videoEl?: HTMLVideoElement;
  imageEl?: HTMLImageElement;
}

interface InternalAudioChannel {
  sourceId: string;
  name: string;
  kind: SourceKind;
  sourceNode: MediaStreamAudioSourceNode | MediaElementAudioSourceNode;
  gainNode: GainNode;
  analyserNode: AnalyserNode;
  dataArray: Uint8Array<ArrayBuffer>;
  volume: number;
  muted: boolean;
  ducked: boolean;
  vu: number;
}

interface PeerEntry {
  pc: RTCPeerConnection;
  pendingIce: RTCIceCandidateInit[];
  remoteDescSet: boolean;
}

interface CameraPeerEntry {
  pc: RTCPeerConnection;
  pendingIce: RTCIceCandidateInit[];
  remoteDescSet: boolean;
  stream: MediaStream;
  sourceId: string;
  name: string;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

class SwitcherEngine {
  // Sources & Audio Channels
  private sources = new Map<string, InternalSource>();
  private audioChannels = new Map<string, InternalAudioChannel>();

  // Web Audio Mixer
  private audioCtx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterAnalyser: AnalyserNode | null = null;
  private masterDataArray: Uint8Array<ArrayBuffer> | null = null;
  private audioDest: MediaStreamAudioDestinationNode | null = null;
  private monitorGain: GainNode | null = null;
  private silentOscillator: OscillatorNode | null = null;
  private masterVolume = 1.0;
  private masterMuted = false;
  private localMonitor = false;
  private duckingActive = false;

  // Canvas Compositor
  private resolution: ResolutionKey = '720p';
  private programCanvas: HTMLCanvasElement;
  private programCtx: CanvasRenderingContext2D;
  private previewCanvas: HTMLCanvasElement;
  private previewCtx: CanvasRenderingContext2D;
  private transitionCanvas: HTMLCanvasElement;
  private transitionCtx: CanvasRenderingContext2D;

  private programDisplayCanvas: HTMLCanvasElement | null = null;
  private previewDisplayCanvas: HTMLCanvasElement | null = null;

  // Scene & Transition State
  private programScene: SwitcherScene | null = null;
  private previewScene: SwitcherScene | null = null;
  private outgoingScene: SwitcherScene | null = null;
  private transitionStart = 0;
  private transitionDuration = 500;
  private isTransitioning = false;
  private lowerThird: LowerThirdConfig = {
    enabled: false,
    title: 'FallingLight Live Broadcast',
    subtitle: 'School PR & Presentation Studio',
    accentColor: '#6366f1',
  };

  // Render Loop (RAF + background interval fallback so screen share keeps streaming when tab is hidden)
  private rafId: number | null = null;
  private bgIntervalId: number | null = null;
  private vuIntervalId: number | null = null;
  private lastRenderTime = 0;
  private isRunning = false;

  // WebRTC & Signaling
  private ws: WebSocket | null = null;
  private pingInterval: number | null = null;
  private reconnectTimeout: number | null = null;
  private controlWsDesired = false;
  private controlWsConnectPromise: Promise<boolean> | null = null;
  private peers = new Map<string, PeerEntry>();
  private knownReceivers = new Set<string>();
  private broadcastStream: MediaStream | null = null;
  private sessionToken: string | null = null;

  // Phone Camera WebRTC Receivers
  private phoneCameras = new Map<string, PhoneCameraInfo>();
  private cameraPeers = new Map<string, CameraPeerEntry>();
  private camOfferTimers = new Map<string, number>();

  public isLive = false;
  public broadcasterConnected = false;
  public receiverCount = 0;
  public startedAt: number | null = null;

  // Listeners
  private sourcesListeners = new Set<(sources: SwitcherSourceInfo[]) => void>();
  private audioListeners = new Set<(channels: AudioChannelInfo[], masterVu: number) => void>();
  private statusListeners = new Set<(status: BroadcastStatusEvent) => void>();
  private phoneCamerasListeners = new Set<(cameras: PhoneCameraInfo[]) => void>();

  constructor() {
    const preset = RESOLUTIONS[this.resolution];

    this.programCanvas = document.createElement('canvas');
    this.programCanvas.width = preset.width;
    this.programCanvas.height = preset.height;
    this.programCtx = this.programCanvas.getContext('2d')!;

    this.previewCanvas = document.createElement('canvas');
    this.previewCanvas.width = 960;
    this.previewCanvas.height = 540;
    this.previewCtx = this.previewCanvas.getContext('2d')!;

    this.transitionCanvas = document.createElement('canvas');
    this.transitionCanvas.width = preset.width;
    this.transitionCanvas.height = preset.height;
    this.transitionCtx = this.transitionCanvas.getContext('2d')!;
  }

  // ==================== Subscriptions ====================

  public onSourcesChange(fn: (sources: SwitcherSourceInfo[]) => void): () => void {
    this.sourcesListeners.add(fn);
    return () => this.sourcesListeners.delete(fn);
  }

  public onAudioUpdate(fn: (channels: AudioChannelInfo[], masterVu: number) => void): () => void {
    this.audioListeners.add(fn);
    return () => this.audioListeners.delete(fn);
  }

  public onBroadcastStatus(fn: (status: BroadcastStatusEvent) => void): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  public onPhoneCamerasChange(fn: (cameras: PhoneCameraInfo[]) => void): () => void {
    this.phoneCamerasListeners.add(fn);
    return () => this.phoneCamerasListeners.delete(fn);
  }

  public getPhoneCameras(): PhoneCameraInfo[] {
    return Array.from(this.phoneCameras.values()).map((c) => ({ ...c }));
  }

  private emitPhoneCameras(): void {
    const list = this.getPhoneCameras();
    this.phoneCamerasListeners.forEach((fn) => {
      try { fn(list); } catch (e) { console.error(e); }
    });
  }

  private emitSources(): void {
    const list = Array.from(this.sources.values()).map((s) => ({ ...s.info }));
    this.sourcesListeners.forEach((fn) => {
      try { fn(list); } catch (e) { console.error(e); }
    });
  }

  private emitAudio(masterVu = 0): void {
    const list: AudioChannelInfo[] = Array.from(this.audioChannels.values()).map((ch) => ({
      sourceId: ch.sourceId,
      name: ch.name,
      kind: ch.kind,
      volume: ch.volume,
      muted: ch.muted,
      ducked: ch.ducked,
      vu: ch.vu,
    }));
    this.audioListeners.forEach((fn) => {
      try { fn(list, masterVu); } catch (e) { console.error(e); }
    });
  }

  private emitStatus(error?: string | null): void {
    const payload: BroadcastStatusEvent = {
      live: this.isLive,
      broadcasterConnected: this.broadcasterConnected,
      receiverCount: this.receiverCount,
      startedAt: this.startedAt,
      error: error ?? null,
    };
    this.statusListeners.forEach((fn) => {
      try { fn(payload); } catch (e) { console.error(e); }
    });
  }

  // ==================== Display Canvas Binding ====================

  public setProgramDisplayCanvas(canvas: HTMLCanvasElement | null): void {
    this.programDisplayCanvas = canvas;
  }

  public setPreviewDisplayCanvas(canvas: HTMLCanvasElement | null): void {
    this.previewDisplayCanvas = canvas;
  }

  // ==================== Compositor Lifecycle ====================

  public startCompositor(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.lastRenderTime = 0;

    const frameLoop = (now: number) => {
      if (!this.isRunning) return;
      if (now - this.lastRenderTime >= 32) {
        this.lastRenderTime = now;
        this.renderTick(now);
      }
      this.rafId = requestAnimationFrame(frameLoop);
    };
    this.rafId = requestAnimationFrame(frameLoop);

    // Background fallback when tab is hidden (e.g. presenter switches to Slides tab)
    this.bgIntervalId = window.setInterval(() => {
      if (!this.isRunning) return;
      if (document.hidden) {
        const now = performance.now();
        this.lastRenderTime = now;
        this.renderTick(now);
      }
    }, 33);

    // VU meter polling (~15fps)
    this.vuIntervalId = window.setInterval(() => {
      this.pollVuLevels();
    }, 66);
  }

  public stopCompositor(): void {
    if (this.isLive) return; // Don't stop while broadcasting live
    this.isRunning = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.bgIntervalId !== null) {
      clearInterval(this.bgIntervalId);
      this.bgIntervalId = null;
    }
    if (this.vuIntervalId !== null) {
      clearInterval(this.vuIntervalId);
      this.vuIntervalId = null;
    }
  }

  public setResolution(res: ResolutionKey): void {
    if (this.resolution === res) return;
    this.resolution = res;
    const preset = RESOLUTIONS[res];
    this.programCanvas.width = preset.width;
    this.programCanvas.height = preset.height;
    this.transitionCanvas.width = preset.width;
    this.transitionCanvas.height = preset.height;
  }

  public setScenes(program: SwitcherScene | null, preview: SwitcherScene | null): void {
    this.programScene = program;
    this.previewScene = preview;
  }

  public setLowerThird(config: LowerThirdConfig): void {
    this.lowerThird = { ...config };
  }

  public triggerTransition(
    fromScene: SwitcherScene | null,
    toScene: SwitcherScene | null,
    type: TransitionType,
    durationMs: number
  ): void {
    if (type === 'cut' || !fromScene || !toScene || durationMs <= 0) {
      this.isTransitioning = false;
      this.outgoingScene = null;
      this.programScene = toScene;
    } else {
      this.outgoingScene = { ...fromScene };
      this.programScene = toScene;
      this.transitionDuration = Math.max(100, Math.min(3000, durationMs));
      this.transitionStart = performance.now();
      this.isTransitioning = true;
    }

    if (this.isLive && toScene) {
      this.sendWs({ type: 'scene_update', activeScene: toScene.name });
    }
  }

  // ==================== Web Audio Mixer ====================

  private ensureAudioContext(): AudioContext {
    if (!this.audioCtx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.audioCtx = new AudioCtx();
      this.masterGain = this.audioCtx.createGain();
      this.masterGain.gain.value = this.masterMuted ? 0 : this.masterVolume;

      this.masterAnalyser = this.audioCtx.createAnalyser();
      this.masterAnalyser.fftSize = 256;
      this.masterAnalyser.smoothingTimeConstant = 0.75;
      this.masterDataArray = new Uint8Array(new ArrayBuffer(this.masterAnalyser.frequencyBinCount));

      this.audioDest = this.audioCtx.createMediaStreamDestination();

      this.monitorGain = this.audioCtx.createGain();
      this.monitorGain.gain.value = this.localMonitor ? 1.0 : 0.0;

      this.masterGain.connect(this.masterAnalyser);
      this.masterAnalyser.connect(this.audioDest);
      this.masterAnalyser.connect(this.monitorGain);
      this.monitorGain.connect(this.audioCtx.destination);

      // Keep audioDest stream track alive even when all sources are silent
      const silentGain = this.audioCtx.createGain();
      silentGain.gain.value = 0.00001;
      const osc = this.audioCtx.createOscillator();
      osc.frequency.value = 1;
      osc.connect(silentGain);
      silentGain.connect(this.audioDest);
      osc.start();
      this.silentOscillator = osc;
    }
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  private attachAudioStream(sourceId: string, name: string, kind: SourceKind, stream: MediaStream): void {
    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) return;

    const ctx = this.ensureAudioContext();
    if (!this.masterGain) return;

    const audioOnlyStream = new MediaStream(audioTracks);
    const sourceNode = ctx.createMediaStreamSource(audioOnlyStream);
    this.registerAudioChannel(sourceId, name, kind, sourceNode);
  }

  private attachAudioElement(sourceId: string, name: string, kind: SourceKind, el: HTMLMediaElement): void {
    const ctx = this.ensureAudioContext();
    if (!this.masterGain) return;

    try {
      const sourceNode = ctx.createMediaElementSource(el);
      this.registerAudioChannel(sourceId, name, kind, sourceNode);
    } catch (err) {
      console.warn('Could not attach media element to Web Audio mixer:', err);
    }
  }

  private registerAudioChannel(
    sourceId: string,
    name: string,
    kind: SourceKind,
    sourceNode: MediaStreamAudioSourceNode | MediaElementAudioSourceNode
  ): void {
    if (!this.audioCtx || !this.masterGain) return;

    // Remove existing channel if present
    this.detachAudioChannel(sourceId);

    const gainNode = this.audioCtx.createGain();
    gainNode.gain.value = 1.0;

    const analyserNode = this.audioCtx.createAnalyser();
    analyserNode.fftSize = 256;
    analyserNode.smoothingTimeConstant = 0.7;

    sourceNode.connect(gainNode);
    gainNode.connect(analyserNode);
    analyserNode.connect(this.masterGain);

    const channel: InternalAudioChannel = {
      sourceId,
      name,
      kind,
      sourceNode,
      gainNode,
      analyserNode,
      dataArray: new Uint8Array(new ArrayBuffer(analyserNode.frequencyBinCount)),
      volume: 1.0,
      muted: false,
      ducked: false,
      vu: 0,
    };
    this.audioChannels.set(sourceId, channel);
    this.applyChannelGain(channel);
    this.emitAudio();
  }

  private detachAudioChannel(sourceId: string): void {
    const ch = this.audioChannels.get(sourceId);
    if (!ch) return;
    try { ch.sourceNode.disconnect(); } catch {}
    try { ch.gainNode.disconnect(); } catch {}
    try { ch.analyserNode.disconnect(); } catch {}
    this.audioChannels.delete(sourceId);
    this.emitAudio();
  }

  private applyChannelGain(ch: InternalAudioChannel): void {
    if (!this.audioCtx) return;
    const isDucked = ch.ducked || (this.duckingActive && ch.kind !== 'mic');
    const target = ch.muted ? 0 : ch.volume * (isDucked ? 0.25 : 1.0);
    ch.gainNode.gain.setTargetAtTime(target, this.audioCtx.currentTime, 0.04);
  }

  public setChannelVolume(sourceId: string, volume: number): void {
    const ch = this.audioChannels.get(sourceId);
    if (!ch) return;
    ch.volume = Math.max(0, Math.min(1.5, volume));
    this.applyChannelGain(ch);
    this.emitAudio();
  }

  public setChannelMuted(sourceId: string, muted: boolean): void {
    const ch = this.audioChannels.get(sourceId);
    if (!ch) return;
    ch.muted = muted;
    this.applyChannelGain(ch);
    this.emitAudio();
  }

  public setChannelDucked(sourceId: string, ducked: boolean): void {
    const ch = this.audioChannels.get(sourceId);
    if (!ch) return;
    ch.ducked = ducked;
    this.applyChannelGain(ch);
    this.emitAudio();
  }

  public setDuckingActive(active: boolean): void {
    this.duckingActive = active;
    this.audioChannels.forEach((ch) => this.applyChannelGain(ch));
    this.emitAudio();
  }

  public setMasterVolume(volume: number): void {
    this.masterVolume = Math.max(0, Math.min(1.5, volume));
    if (this.audioCtx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(
        this.masterMuted ? 0 : this.masterVolume,
        this.audioCtx.currentTime,
        0.03
      );
    }
  }

  public setMasterMuted(muted: boolean): void {
    this.masterMuted = muted;
    if (this.audioCtx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(
        this.masterMuted ? 0 : this.masterVolume,
        this.audioCtx.currentTime,
        0.03
      );
    }
  }

  public setLocalMonitor(enabled: boolean): void {
    this.localMonitor = enabled;
    if (this.audioCtx && this.monitorGain) {
      this.monitorGain.gain.setTargetAtTime(enabled ? 1.0 : 0.0, this.audioCtx.currentTime, 0.03);
    }
  }

  private computeRmsLevel(analyser: AnalyserNode, buffer: Uint8Array<ArrayBuffer>): number {
    analyser.getByteTimeDomainData(buffer);
    let sum = 0;
    for (let i = 0; i < buffer.length; i++) {
      const normalized = (buffer[i] - 128) / 128;
      sum += normalized * normalized;
    }
    const rms = Math.sqrt(sum / buffer.length);
    return Math.min(1, rms * 2.8);
  }

  private pollVuLevels(): void {
    if (this.audioChannels.size === 0 && !this.masterAnalyser) return;
    this.audioChannels.forEach((ch) => {
      ch.vu = ch.muted ? 0 : this.computeRmsLevel(ch.analyserNode, ch.dataArray);
    });
    const masterVu =
      this.masterAnalyser && this.masterDataArray && !this.masterMuted
        ? this.computeRmsLevel(this.masterAnalyser, this.masterDataArray)
        : 0;
    this.emitAudio(masterVu);
  }

  // ==================== Multi-Source Capture Manager ====================

  private generateId(prefix: string): string {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  public async addScreenSource(name?: string): Promise<SwitcherSourceInfo> {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      throw new Error('Screen sharing is not supported in this browser or requires HTTPS/localhost.');
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30 },
        },
        audio: true,
      });
    } catch (err: unknown) {
      const domErr = err as { name?: string };
      // If user explicitly cancelled the picker, rethrow immediately
      if (domErr?.name === 'NotAllowedError' || domErr?.name === 'AbortError') {
        throw err;
      }
      // Graceful fallback without audio if browser/OS rejected audio capture constraint
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30 },
        },
        audio: false,
      });
    }

    const id = this.generateId('screen');
    const videoTrack = stream.getVideoTracks()[0];
    const hasAudio = stream.getAudioTracks().length > 0;
    const label = name || videoTrack?.label || `Screen Share ${this.sources.size + 1}`;

    const videoEl = document.createElement('video');
    videoEl.srcObject = stream;
    videoEl.muted = true; // Audio routed via Web Audio mixer to avoid echo
    videoEl.playsInline = true;
    videoEl.autoplay = true;
    await videoEl.play().catch(() => {});

    const info: SwitcherSourceInfo = {
      id,
      name: label.length > 36 ? `${label.slice(0, 33)}...` : label,
      kind: 'screen',
      hasVideo: true,
      hasAudio,
      active: true,
    };

    this.sources.set(id, { info, stream, videoEl });

    if (hasAudio) {
      this.attachAudioStream(id, info.name, 'screen', stream);
    }

    // Handle user clicking browser's "Stop sharing" button
    videoTrack?.addEventListener('ended', () => {
      this.removeSource(id);
    });

    this.emitSources();
    return { ...info };
  }

  public async addCameraSource(name?: string, deviceId?: string): Promise<SwitcherSourceInfo> {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Camera capture is not supported in this browser.');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      video: deviceId
        ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }
        : { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      audio: false,
    });

    const id = this.generateId('cam');
    const videoTrack = stream.getVideoTracks()[0];
    const label = name || videoTrack?.label || `Camera ${this.sources.size + 1}`;

    const videoEl = document.createElement('video');
    videoEl.srcObject = stream;
    videoEl.muted = true;
    videoEl.playsInline = true;
    videoEl.autoplay = true;
    await videoEl.play().catch(() => {});

    const info: SwitcherSourceInfo = {
      id,
      name: label.length > 36 ? `${label.slice(0, 33)}...` : label,
      kind: 'camera',
      hasVideo: true,
      hasAudio: false,
      active: true,
    };

    this.sources.set(id, { info, stream, videoEl });

    videoTrack?.addEventListener('ended', () => {
      this.removeSource(id);
    });

    this.emitSources();
    return { ...info };
  }

  public async addMicSource(name?: string, deviceId?: string): Promise<SwitcherSourceInfo> {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Microphone capture is not supported in this browser.');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: deviceId
        ? { deviceId: { exact: deviceId }, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        : { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });

    const id = this.generateId('mic');
    const audioTrack = stream.getAudioTracks()[0];
    const label = name || audioTrack?.label || `Microphone ${this.sources.size + 1}`;

    const info: SwitcherSourceInfo = {
      id,
      name: label.length > 36 ? `${label.slice(0, 33)}...` : label,
      kind: 'mic',
      hasVideo: false,
      hasAudio: true,
      active: true,
    };

    this.sources.set(id, { info, stream });
    this.attachAudioStream(id, info.name, 'mic', stream);

    audioTrack?.addEventListener('ended', () => {
      this.removeSource(id);
    });

    this.emitSources();
    return { ...info };
  }

  public async addMediaSource(
    filePath: string,
    name: string,
    isVideo: boolean
  ): Promise<SwitcherSourceInfo> {
    const encodedPath = filePath
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    const isDirectUrl =
      filePath.startsWith('/uploads/') ||
      filePath.startsWith('http://') ||
      filePath.startsWith('https://') ||
      filePath.startsWith('blob:') ||
      filePath.startsWith('data:');
    const mediaUrl = isDirectUrl ? filePath : `/uploads/${encodedPath}`;

    const id = this.generateId(isVideo ? 'vid' : 'img');

    if (isVideo) {
      const videoEl = document.createElement('video');
      videoEl.crossOrigin = 'anonymous';
      videoEl.src = mediaUrl;
      videoEl.loop = true;
      videoEl.playsInline = true;
      videoEl.muted = false;

      const info: SwitcherSourceInfo = {
        id,
        name: name.length > 36 ? `${name.slice(0, 33)}...` : name,
        kind: 'media_video',
        hasVideo: true,
        hasAudio: true,
        active: true,
        mediaUrl,
        paused: false,
      };

      this.sources.set(id, { info, videoEl });
      this.attachAudioElement(id, info.name, 'media_video', videoEl);
      await videoEl.play().catch(() => {
        info.paused = true;
      });
      this.emitSources();
      return { ...info };
    } else {
      const imageEl = new Image();
      if (!mediaUrl.startsWith('blob:') && !mediaUrl.startsWith('data:')) {
        imageEl.crossOrigin = 'anonymous';
      }
      await new Promise<void>((resolve, reject) => {
        imageEl.onload = () => resolve();
        imageEl.onerror = () => {
          if (mediaUrl.startsWith('blob:')) {
            try { URL.revokeObjectURL(mediaUrl); } catch {}
          }
          reject(new Error(`Failed to load image: ${name}`));
        };
        imageEl.src = mediaUrl;
      });

      const info: SwitcherSourceInfo = {
        id,
        name: name.length > 36 ? `${name.slice(0, 33)}...` : name,
        kind: 'media_image',
        hasVideo: true,
        hasAudio: false,
        active: true,
        mediaUrl,
      };

      this.sources.set(id, { info, imageEl });
      this.emitSources();
      return { ...info };
    }
  }

  public toggleMediaPlayback(sourceId: string): void {
    const src = this.sources.get(sourceId);
    if (!src || src.info.kind !== 'media_video' || !src.videoEl) return;
    if (src.videoEl.paused) {
      src.videoEl.play().catch(() => {});
      src.info.paused = false;
    } else {
      src.videoEl.pause();
      src.info.paused = true;
    }
    this.emitSources();
  }

  public removeSource(sourceId: string): void {
    const src = this.sources.get(sourceId);
    if (!src) return;

    this.detachAudioChannel(sourceId);

    if (src.stream) {
      src.stream.getTracks().forEach((t) => {
        try { t.stop(); } catch {}
      });
    }
    if (src.videoEl) {
      try {
        src.videoEl.pause();
        src.videoEl.srcObject = null;
        src.videoEl.removeAttribute('src');
        src.videoEl.load();
      } catch {}
    }
    if (src.imageEl) {
      try {
        src.imageEl.onload = null;
        src.imageEl.onerror = null;
        src.imageEl.src = '';
      } catch {}
    }
    if (src.info.mediaUrl?.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(src.info.mediaUrl);
      } catch {}
    }

    this.sources.delete(sourceId);
    if (sourceId.startsWith('phone_')) {
      const cameraId = sourceId.slice('phone_'.length);
      this.closeCameraPeer(cameraId, false);
    }
    this.emitSources();
  }

  public getSources(): SwitcherSourceInfo[] {
    return Array.from(this.sources.values()).map((s) => ({ ...s.info }));
  }

  // ==================== Canvas Compositor Rendering ====================

  private renderTick(now: number): void {
    const progW = this.programCanvas.width;
    const progH = this.programCanvas.height;

    // 1. Render Program Canvas (with optional Cross-Fade transition)
    if (this.isTransitioning && this.outgoingScene && this.programScene) {
      const elapsed = now - this.transitionStart;
      const progress = Math.min(1, elapsed / this.transitionDuration);
      // Smooth ease-in-out
      const alpha = progress < 0.5
        ? 2 * progress * progress
        : 1 - Math.pow(-2 * progress + 2, 2) / 2;

      this.renderSceneToCanvas(this.programCtx, progW, progH, this.outgoingScene, now);
      this.renderSceneToCanvas(this.transitionCtx, progW, progH, this.programScene, now);

      this.programCtx.save();
      this.programCtx.globalAlpha = alpha;
      this.programCtx.drawImage(this.transitionCanvas, 0, 0, progW, progH);
      this.programCtx.restore();

      if (progress >= 1) {
        this.isTransitioning = false;
        this.outgoingScene = null;
      }
    } else {
      this.renderSceneToCanvas(this.programCtx, progW, progH, this.programScene, now);
    }

    // Blit Program to visible UI monitor
    if (this.programDisplayCanvas) {
      const dCtx = this.programDisplayCanvas.getContext('2d');
      if (dCtx) {
        dCtx.drawImage(
          this.programCanvas,
          0,
          0,
          this.programDisplayCanvas.width,
          this.programDisplayCanvas.height
        );
      }
    }

    // 2. Render Preview Canvas (skip when hidden to save CPU)
    if (!document.hidden && this.previewDisplayCanvas) {
      this.renderSceneToCanvas(
        this.previewCtx,
        this.previewCanvas.width,
        this.previewCanvas.height,
        this.previewScene,
        now
      );
      const pCtx = this.previewDisplayCanvas.getContext('2d');
      if (pCtx) {
        pCtx.drawImage(
          this.previewCanvas,
          0,
          0,
          this.previewDisplayCanvas.width,
          this.previewDisplayCanvas.height
        );
      }
    }
  }

  private renderSceneToCanvas(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    scene: SwitcherScene | null,
    now: number
  ): void {
    // Studio background
    ctx.fillStyle = '#090b12';
    ctx.fillRect(0, 0, w, h);

    if (!scene) {
      this.drawStandbyCard(ctx, w, h, 'FallingLight Studio', 'Select or configure a scene', now);
      return;
    }

    const primary = scene.primarySourceId ? this.sources.get(scene.primarySourceId) : undefined;
    const secondary = scene.secondarySourceId ? this.sources.get(scene.secondarySourceId) : undefined;
    const hasPrimary = this.isDrawable(primary);
    const hasSecondary = this.isDrawable(secondary);

    if (!hasPrimary && !hasSecondary) {
      this.drawStandbyCard(
        ctx,
        w,
        h,
        scene.standbyTitle || scene.name || 'Standby',
        scene.standbySubtitle || 'FallingLight Media Controller — Live Studio',
        now
      );
    } else if (scene.layout === 'side-by-side' && hasPrimary && hasSecondary) {
      // Studio gradient backdrop
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#0b0e18');
      grad.addColorStop(1, '#14192b');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      const pad = Math.round(w * 0.018);
      const gap = Math.round(w * 0.014);
      const leftW = Math.round((w - pad * 2 - gap) * 0.66);
      const rightW = w - pad * 2 - gap - leftW;
      const boxH = h - pad * 2;

      this.drawSourceFrame(ctx, primary!, pad, pad, leftW, boxH, 'contain', 12);
      this.drawSourceFrame(ctx, secondary!, pad + leftW + gap, pad, rightW, boxH, 'cover', 12);
    } else if (scene.layout === 'pip' && hasPrimary) {
      // Fullscreen primary
      this.drawSourceMedia(ctx, primary!, 0, 0, w, h, primary!.info.kind === 'camera' ? 'cover' : 'contain');

      // PiP secondary in chosen corner
      if (hasSecondary) {
        const pipW = Math.round(w * 0.27);
        const pipH = Math.round((pipW * 9) / 16);
        const margin = Math.round(w * 0.024);

        let px = w - pipW - margin;
        let py = h - pipH - margin;
        if (scene.pipCorner === 'bottom-left') {
          px = margin;
          py = h - pipH - margin;
        } else if (scene.pipCorner === 'top-right') {
          px = w - pipW - margin;
          py = margin;
        } else if (scene.pipCorner === 'top-left') {
          px = margin;
          py = margin;
        }

        // Subtle drop shadow + border
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
        ctx.shadowBlur = 24;
        ctx.shadowOffsetY = 8;
        ctx.fillStyle = '#0d0f17';
        this.roundRectPath(ctx, px, py, pipW, pipH, 12);
        ctx.fill();
        ctx.restore();

        this.drawSourceFrame(ctx, secondary!, px, py, pipW, pipH, 'cover', 12);

        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
        ctx.lineWidth = Math.max(2, Math.round(w * 0.002));
        this.roundRectPath(ctx, px, py, pipW, pipH, 12);
        ctx.stroke();
        ctx.restore();
      }
    } else {
      // Fullscreen (primary or fallback to secondary)
      const target = hasPrimary ? primary! : secondary!;
      this.drawSourceMedia(ctx, target, 0, 0, w, h, target.info.kind === 'camera' ? 'cover' : 'contain');
    }

    // Lower-Third Overlay
    if (this.lowerThird.enabled && scene.showLowerThird && (this.lowerThird.title || this.lowerThird.subtitle)) {
      this.drawLowerThird(ctx, w, h, this.lowerThird);
    }
  }

  private isDrawable(src?: InternalSource): boolean {
    if (!src) return false;
    if (src.videoEl && src.videoEl.readyState >= 2 && src.videoEl.videoWidth > 0) return true;
    if (src.imageEl && src.imageEl.complete && src.imageEl.naturalWidth > 0) return true;
    return false;
  }

  private drawSourceFrame(
    ctx: CanvasRenderingContext2D,
    src: InternalSource,
    x: number,
    y: number,
    w: number,
    h: number,
    fit: 'contain' | 'cover',
    radius: number
  ): void {
    ctx.save();
    this.roundRectPath(ctx, x, y, w, h, radius);
    ctx.clip();
    ctx.fillStyle = '#05060a';
    ctx.fillRect(x, y, w, h);
    this.drawSourceMedia(ctx, src, x, y, w, h, fit);
    ctx.restore();
  }

  private drawSourceMedia(
    ctx: CanvasRenderingContext2D,
    src: InternalSource,
    x: number,
    y: number,
    w: number,
    h: number,
    fit: 'contain' | 'cover'
  ): void {
    const el = src.videoEl || src.imageEl;
    if (!el) return;

    const srcW = src.videoEl ? src.videoEl.videoWidth : (src.imageEl?.naturalWidth || 0);
    const srcH = src.videoEl ? src.videoEl.videoHeight : (src.imageEl?.naturalHeight || 0);
    if (!srcW || !srcH) return;

    const srcAspect = srcW / srcH;
    const dstAspect = w / h;

    if (fit === 'cover') {
      let sx = 0, sy = 0, sw = srcW, sh = srcH;
      if (srcAspect > dstAspect) {
        sw = srcH * dstAspect;
        sx = (srcW - sw) / 2;
      } else {
        sh = srcW / dstAspect;
        sy = (srcH - sh) / 2;
      }
      ctx.drawImage(el, sx, sy, sw, sh, x, y, w, h);
    } else {
      let dw = w, dh = h, dx = x, dy = y;
      if (srcAspect > dstAspect) {
        dh = w / srcAspect;
        dy = y + (h - dh) / 2;
      } else {
        dw = h * srcAspect;
        dx = x + (w - dw) / 2;
      }
      ctx.drawImage(el, 0, 0, srcW, srcH, dx, dy, dw, dh);
    }
  }

  private drawStandbyCard(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    title: string,
    subtitle: string,
    now: number
  ): void {
    // Rich dark studio gradient
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#0a0d18');
    bg.addColorStop(0.5, '#12162a');
    bg.addColorStop(1, '#090b14');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle animated ambient glow
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.0015);
    const rad = ctx.createRadialGradient(w * 0.5, h * 0.45, w * 0.02, w * 0.5, h * 0.45, w * 0.42);
    rad.addColorStop(0, `rgba(99, 102, 241, ${0.14 + pulse * 0.08})`);
    rad.addColorStop(1, 'rgba(99, 102, 241, 0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, w, h);

    // Subtle grid lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
    ctx.lineWidth = 1;
    const step = Math.round(w / 16);
    for (let gx = step; gx < w; gx += step) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.stroke();
    }

    // Center badge
    const scale = w / 1280;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Pill tag
    const pillW = 220 * scale;
    const pillH = 34 * scale;
    const pillX = (w - pillW) / 2;
    const pillY = h * 0.34;
    ctx.fillStyle = 'rgba(99, 102, 241, 0.2)';
    ctx.strokeStyle = 'rgba(129, 140, 248, 0.45)';
    ctx.lineWidth = 1.5 * scale;
    this.roundRectPath(ctx, pillX, pillY, pillW, pillH, 17 * scale);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#a5b4fc';
    ctx.font = `700 ${Math.round(14 * scale)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.fillText('FALLINGLIGHT STUDIO', w / 2, pillY + pillH / 2 + 1 * scale);

    // Main title
    ctx.fillStyle = '#f8fafc';
    ctx.font = `800 ${Math.round(52 * scale)}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(title, w / 2, h * 0.5);

    // Subtitle
    ctx.fillStyle = '#94a3b8';
    ctx.font = `500 ${Math.round(24 * scale)}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(subtitle, w / 2, h * 0.59);

    // Live clock
    const timeStr = new Date().toLocaleTimeString('en-US', { hour12: false });
    ctx.fillStyle = '#818cf8';
    ctx.font = `600 ${Math.round(20 * scale)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.fillText(timeStr, w / 2, h * 0.72);
    ctx.restore();
  }

  private drawLowerThird(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    lt: LowerThirdConfig
  ): void {
    const scale = w / 1280;
    const marginX = Math.round(48 * scale);
    const marginY = Math.round(44 * scale);
    const barW = Math.round(8 * scale);
    const padX = Math.round(24 * scale);
    const padY = Math.round(16 * scale);

    ctx.save();
    ctx.font = `800 ${Math.round(30 * scale)}px system-ui, -apple-system, sans-serif`;
    const titleW = ctx.measureText(lt.title || '').width;
    ctx.font = `500 ${Math.round(20 * scale)}px system-ui, -apple-system, sans-serif`;
    const subW = ctx.measureText(lt.subtitle || '').width;

    const boxW = Math.min(w - marginX * 2, Math.max(titleW, subW) + padX * 2 + barW + 16 * scale);
    const boxH = lt.subtitle ? Math.round(92 * scale) : Math.round(62 * scale);
    const x = marginX;
    const y = h - marginY - boxH;

    // Translucent dark backdrop
    ctx.fillStyle = 'rgba(10, 12, 22, 0.86)';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
    ctx.shadowBlur = 18 * scale;
    this.roundRectPath(ctx, x, y, boxW, boxH, 10 * scale);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Subtle border
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1.2 * scale;
    ctx.stroke();

    // Accent bar on left
    ctx.fillStyle = lt.accentColor || '#6366f1';
    this.roundRectPath(ctx, x, y, barW, boxH, 4 * scale);
    ctx.fill();

    // Title text
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${Math.round(30 * scale)}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(lt.title, x + barW + padX, y + padY, boxW - barW - padX * 2);

    // Subtitle text
    if (lt.subtitle) {
      ctx.fillStyle = '#cbd5e1';
      ctx.font = `500 ${Math.round(20 * scale)}px system-ui, -apple-system, sans-serif`;
      ctx.fillText(lt.subtitle, x + barW + padX, y + padY + Math.round(38 * scale), boxW - barW - padX * 2);
    }

    ctx.restore();
  }

  private roundRectPath(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ): void {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  // ==================== WebRTC Broadcaster & /ws/switcher ====================

  private async fetchSessionToken(): Promise<string | null> {
    try {
      const res = await fetch('/api/auth/check');
      if (res.ok) {
        const data = await res.json();
        this.sessionToken = data.token || null;
        return this.sessionToken;
      }
    } catch {
      // ignore
    }
    return null;
  }

  private buildBroadcastStream(): MediaStream {
    this.ensureAudioContext();
    const videoStream = this.programCanvas.captureStream(30);
    const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];
    if (this.audioDest) {
      tracks.push(...this.audioDest.stream.getAudioTracks());
    }
    return new MediaStream(tracks);
  }

  public async ensurePhoneCamReady(): Promise<boolean> {
    this.controlWsDesired = true;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return true;
    }
    if (this.controlWsConnectPromise) {
      return this.controlWsConnectPromise;
    }
    this.controlWsConnectPromise = (async () => {
      try {
        if (!this.sessionToken) {
          await this.fetchSessionToken();
        }
        return await this.connectBroadcasterWs();
      } finally {
        this.controlWsConnectPromise = null;
      }
    })();
    return this.controlWsConnectPromise;
  }

  public requestCameraOffer(cameraId: string): void {
    if (!cameraId) return;
    this.clearCamOfferTimer(cameraId);
    this.sendWs({ type: 'cam_request_offer', targetId: cameraId });
  }

  public async goLive(activeSceneName?: string): Promise<boolean> {
    if (this.isLive) return true;

    this.ensureAudioContext();
    this.startCompositor();

    if (this.broadcastStream) {
      this.broadcastStream.getVideoTracks().forEach((t) => t.stop());
      this.broadcastStream = null;
    }
    this.broadcastStream = this.buildBroadcastStream();

    await this.fetchSessionToken();

    // 1. Connect broadcaster WebSocket first so server tracks broadcasterWs
    const wsConnected = await this.connectBroadcasterWs();
    if (!wsConnected) {
      this.emitStatus('Failed to connect to switcher signaling server');
      return false;
    }

    // 2. Call REST POST /api/switcher/start
    try {
      const res = await fetch('/api/switcher/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activeScene: activeSceneName || this.programScene?.name || 'Live' }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(text || `HTTP ${res.status}`);
      }
      const data = await res.json();
      this.isLive = true;
      this.startedAt = data.startedAt || Date.now();
      this.receiverCount = typeof data.receiverCount === 'number' ? data.receiverCount : this.knownReceivers.size;
      this.emitStatus(null);

      // Also notify via WS so server relays broadcast_started
      this.sendWs({
        type: 'broadcast_started',
        activeScene: activeSceneName || this.programScene?.name || 'Live',
      });

      // Create WebRTC offers for all already-connected receivers
      this.knownReceivers.forEach((clientId) => {
        this.createOfferForReceiver(clientId);
      });

      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to start broadcast';
      this.cleanupBroadcast(false);
      this.emitStatus(msg);
      return false;
    }
  }

  public async stopLive(): Promise<void> {
    this.sendWs({ type: 'broadcast_stopped' });
    this.cleanupBroadcast(!this.controlWsDesired);
    try {
      await fetch('/api/switcher/stop', { method: 'POST' });
    } catch {
      // ignore network error on stop
    }
    this.emitStatus(null);
  }

  private cleanupBroadcast(closeWs: boolean): void {
    this.isLive = false;
    this.startedAt = null;

    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    // Close all RTCPeerConnections
    this.peers.forEach((entry) => {
      try { entry.pc.close(); } catch {}
    });
    this.peers.clear();

    if (this.broadcastStream) {
      this.broadcastStream.getVideoTracks().forEach((t) => {
        try { t.stop(); } catch {}
      });
      this.broadcastStream = null;
    }

    if (closeWs) {
      this.stopPing();
      if (this.ws) {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        try { this.ws.close(); } catch {}
        this.ws = null;
      }
      this.broadcasterConnected = false;
      this.knownReceivers.clear();
    }
  }

  private connectBroadcasterWs(): Promise<boolean> {
    return new Promise((resolve) => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        resolve(true);
        return;
      }

      if (this.ws) {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        try { this.ws.close(); } catch {}
        this.ws = null;
      }

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      let url = `${protocol}//${window.location.host}/ws/switcher?role=broadcaster`;
      if (this.sessionToken) {
        url += `&token=${encodeURIComponent(this.sessionToken)}`;
      }

      let settled = false;
      const finish = (ok: boolean) => {
        if (!settled) {
          settled = true;
          resolve(ok);
        }
      };

      const socket = new WebSocket(url);
      this.ws = socket;

      const timeout = window.setTimeout(() => finish(false), 6000);

      socket.onopen = () => {
        if (this.ws !== socket) return;
        clearTimeout(timeout);
        this.broadcasterConnected = true;
        this.startPing();
        this.emitStatus(null);
        finish(true);
      };

      socket.onmessage = (event) => {
        if (this.ws !== socket) return;
        try {
          const data = JSON.parse(event.data);
          this.handleWsMessage(data);
        } catch {
          // ignore malformed messages
        }
      };

      socket.onerror = () => {
        if (this.ws !== socket) return;
        clearTimeout(timeout);
        finish(false);
      };

      socket.onclose = () => {
        if (this.ws !== socket) return;
        clearTimeout(timeout);
        this.stopPing();
        this.broadcasterConnected = false;
        this.ws = null;
        finish(false);

        if (this.isLive) {
          // Server auto-stops broadcast on broadcaster disconnect, reflect cleanly
          this.cleanupBroadcast(false);
          this.emitStatus('Connection to signaling server lost');
        } else {
          this.emitStatus(null);
        }

        if (this.controlWsDesired) {
          if (this.reconnectTimeout) {
            clearTimeout(this.reconnectTimeout);
          }
          this.reconnectTimeout = window.setTimeout(() => {
            this.reconnectTimeout = null;
            if (this.controlWsDesired && (!this.ws || this.ws.readyState !== WebSocket.OPEN)) {
              this.ensurePhoneCamReady().catch(() => {});
            }
          }, 3000);
        }
      };
    });
  }

  private handleWsMessage(data: Record<string, unknown>): void {
    const type = data.type as string;
    switch (type) {
      case 'connected': {
        this.broadcasterConnected = true;
        if (Array.isArray(data.receivers)) {
          this.knownReceivers = new Set(data.receivers as string[]);
        }
        if (typeof data.receiverCount === 'number') {
          this.receiverCount = data.receiverCount;
        }
        if (Array.isArray(data.cameras)) {
          this.reconcileConnectedCameras(data.cameras as Array<{ cameraId: string; name?: string }>);
        }
        this.emitStatus(null);
        if (this.isLive) {
          this.knownReceivers.forEach((clientId) => {
            if (!this.peers.has(clientId)) {
              this.createOfferForReceiver(clientId);
            }
          });
        }
        break;
      }

      case 'camera_joined': {
        const cameraId = data.cameraId as string;
        const name = (data.name as string) || 'Phone Camera';
        if (cameraId) {
          this.handleCameraJoined(cameraId, name);
        }
        break;
      }

      case 'camera_left': {
        const cameraId = data.cameraId as string;
        if (cameraId) {
          this.handleCameraLeft(cameraId);
        }
        break;
      }

      case 'cam_offer': {
        const fromId = data.fromId as string;
        const name = data.name as string | undefined;
        const sdp = data.sdp as RTCSessionDescriptionInit;
        if (fromId && sdp) {
          this.handleCamOffer(fromId, name, sdp);
        }
        break;
      }

      case 'cam_ice': {
        const fromId = data.fromId as string;
        const candidate = data.candidate as RTCIceCandidateInit;
        if (fromId && candidate) {
          this.handleCamIce(fromId, candidate);
        }
        break;
      }

      case 'receiver_joined': {
        const clientId = data.clientId as string;
        if (clientId) {
          this.knownReceivers.add(clientId);
        }
        if (typeof data.receiverCount === 'number') {
          this.receiverCount = data.receiverCount;
        } else {
          this.receiverCount = this.knownReceivers.size;
        }
        this.emitStatus(null);

        if (this.isLive && clientId) {
          this.createOfferForReceiver(clientId);
        }
        break;
      }

      case 'receiver_left': {
        const clientId = data.clientId as string;
        if (clientId) {
          this.knownReceivers.delete(clientId);
          this.closePeer(clientId);
        }
        if (typeof data.receiverCount === 'number') {
          this.receiverCount = data.receiverCount;
        } else {
          this.receiverCount = this.knownReceivers.size;
        }
        this.emitStatus(null);
        break;
      }

      case 'request_offer': {
        const fromId = data.fromId as string;
        if (this.isLive && fromId) {
          this.knownReceivers.add(fromId);
          this.createOfferForReceiver(fromId);
        }
        break;
      }

      case 'webrtc_answer': {
        const fromId = data.fromId as string;
        const sdp = data.sdp as RTCSessionDescriptionInit;
        if (fromId && sdp) {
          this.handleRemoteAnswer(fromId, sdp);
        }
        break;
      }

      case 'webrtc_ice': {
        const fromId = data.fromId as string;
        const candidate = data.candidate as RTCIceCandidateInit;
        if (fromId && candidate) {
          this.handleRemoteIce(fromId, candidate);
        }
        break;
      }

      case 'broadcast_stopped': {
        if (this.isLive) {
          this.cleanupBroadcast(false);
          this.emitStatus(null);
        }
        break;
      }

      case 'pong':
        break;
    }
  }

  private async createOfferForReceiver(clientId: string): Promise<void> {
    if (!this.isLive || !this.broadcastStream) return;

    // Close existing peer connection for this client if renegotiating
    this.closePeer(clientId);

    const pc = new RTCPeerConnection(RTC_CONFIG);
    const entry: PeerEntry = { pc, pendingIce: [], remoteDescSet: false };
    this.peers.set(clientId, entry);

    for (const track of this.broadcastStream.getTracks()) {
      pc.addTrack(track, this.broadcastStream);
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.sendWs({
          type: 'webrtc_ice',
          targetId: clientId,
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        if (this.peers.get(clientId)?.pc === pc) {
          this.closePeer(clientId);
        }
      }
    };

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.sendWs({
        type: 'webrtc_offer',
        targetId: clientId,
        sdp: pc.localDescription,
      });
    } catch (err) {
      console.error(`Failed to create WebRTC offer for ${clientId}:`, err);
      this.closePeer(clientId);
    }
  }

  private async handleRemoteAnswer(clientId: string, sdp: RTCSessionDescriptionInit): Promise<void> {
    const entry = this.peers.get(clientId);
    if (!entry) return;
    try {
      await entry.pc.setRemoteDescription(new RTCSessionDescription(sdp));
      entry.remoteDescSet = true;
      for (const candidate of entry.pendingIce) {
        await entry.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      }
      entry.pendingIce = [];
    } catch (err) {
      console.error(`Failed to set remote answer for ${clientId}:`, err);
    }
  }

  private async handleRemoteIce(clientId: string, candidate: RTCIceCandidateInit): Promise<void> {
    const entry = this.peers.get(clientId);
    if (!entry) return;
    if (!entry.remoteDescSet) {
      entry.pendingIce.push(candidate);
      return;
    }
    try {
      await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // ignore stale ICE candidates
    }
  }

  private closePeer(clientId: string): void {
    const entry = this.peers.get(clientId);
    if (!entry) return;
    entry.pc.onicecandidate = null;
    entry.pc.onconnectionstatechange = null;
    try { entry.pc.close(); } catch {}
    this.peers.delete(clientId);
  }

  // ==================== Phone Camera WebRTC Receiver ====================

  private clearCamOfferTimer(cameraId: string): void {
    const timer = this.camOfferTimers.get(cameraId);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.camOfferTimers.delete(cameraId);
    }
  }

  private scheduleCamOfferRequest(cameraId: string): void {
    this.clearCamOfferTimer(cameraId);
    // Give the phone a brief window to initiate its own offer on broadcaster_ready / connected
    // before requesting an offer explicitly to avoid duplicate-offer races.
    const timer = window.setTimeout(() => {
      this.camOfferTimers.delete(cameraId);
      const cam = this.phoneCameras.get(cameraId);
      if (cam && !this.cameraPeers.has(cameraId)) {
        this.sendWs({ type: 'cam_request_offer', targetId: cameraId });
      }
    }, 1200);
    this.camOfferTimers.set(cameraId, timer);
  }

  private reconcileConnectedCameras(cameras: Array<{ cameraId: string; name?: string }>): void {
    const activeIds = new Set<string>();
    for (const item of cameras) {
      if (!item || typeof item.cameraId !== 'string') continue;
      activeIds.add(item.cameraId);
      const existing = this.phoneCameras.get(item.cameraId);
      const name = item.name || existing?.name || 'Phone Camera';
      const sourceId = `phone_${item.cameraId}`;
      this.phoneCameras.set(item.cameraId, {
        cameraId: item.cameraId,
        name,
        connected: true,
        streaming: existing?.streaming ?? this.sources.has(sourceId),
        sourceId,
      });
      if (!this.cameraPeers.has(item.cameraId)) {
        this.scheduleCamOfferRequest(item.cameraId);
      }
    }

    // Prune cameras that are no longer connected on the server
    for (const existingId of Array.from(this.phoneCameras.keys())) {
      if (!activeIds.has(existingId)) {
        this.handleCameraLeft(existingId);
      }
    }

    this.emitPhoneCameras();
  }

  private handleCameraJoined(cameraId: string, name: string): void {
    const sourceId = `phone_${cameraId}`;
    const existing = this.phoneCameras.get(cameraId);
    this.phoneCameras.set(cameraId, {
      cameraId,
      name: name || existing?.name || 'Phone Camera',
      connected: true,
      streaming: existing?.streaming ?? false,
      sourceId,
    });
    this.emitPhoneCameras();
    if (!this.cameraPeers.has(cameraId)) {
      this.scheduleCamOfferRequest(cameraId);
    }
  }

  private handleCameraLeft(cameraId: string): void {
    this.clearCamOfferTimer(cameraId);
    this.closeCameraPeer(cameraId, true);
    this.phoneCameras.delete(cameraId);
    this.emitPhoneCameras();
  }

  private async handleCamOffer(
    cameraId: string,
    name: string | undefined,
    sdp: RTCSessionDescriptionInit
  ): Promise<void> {
    this.clearCamOfferTimer(cameraId);

    const existingCam = this.phoneCameras.get(cameraId);
    const camName = name || existingCam?.name || 'Phone Camera';
    const sourceId = `phone_${cameraId}`;

    this.phoneCameras.set(cameraId, {
      cameraId,
      name: camName,
      connected: true,
      streaming: existingCam?.streaming ?? false,
      sourceId,
    });
    this.emitPhoneCameras();

    // Close any stale peer for this camera before renegotiating
    this.closeCameraPeer(cameraId, false);

    const pc = new RTCPeerConnection(RTC_CONFIG);
    const remoteStream = new MediaStream();
    const entry: CameraPeerEntry = {
      pc,
      pendingIce: [],
      remoteDescSet: false,
      stream: remoteStream,
      sourceId,
      name: camName,
    };
    this.cameraPeers.set(cameraId, entry);

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.sendWs({
          type: 'cam_ice',
          targetId: cameraId,
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (event) => {
      if (this.cameraPeers.get(cameraId)?.pc !== pc) return;
      const track = event.track;
      if (!remoteStream.getTracks().includes(track)) {
        remoteStream.addTrack(track);
      }
      track.addEventListener('ended', () => {
        if (this.cameraPeers.get(cameraId)?.pc !== pc) return;
        const liveTracks = remoteStream.getTracks().filter((t) => t.readyState === 'live');
        if (liveTracks.length === 0) {
          this.closeCameraPeer(cameraId, true);
        }
      });
      this.syncPhoneCameraSource(cameraId, entry);
    };

    pc.onconnectionstatechange = () => {
      if (this.cameraPeers.get(cameraId)?.pc !== pc) return;
      if (pc.connectionState === 'connected') {
        const cam = this.phoneCameras.get(cameraId);
        if (cam && !cam.streaming && this.sources.has(sourceId)) {
          cam.streaming = true;
          this.emitPhoneCameras();
        }
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.closeCameraPeer(cameraId, true);
      }
    };

    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      entry.remoteDescSet = true;
      for (const candidate of entry.pendingIce) {
        await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      }
      entry.pendingIce = [];

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      this.sendWs({
        type: 'cam_answer',
        targetId: cameraId,
        sdp: pc.localDescription,
      });
    } catch (err) {
      console.error(`Failed to handle cam_offer from ${cameraId}:`, err);
      this.closeCameraPeer(cameraId, true);
    }
  }

  private async handleCamIce(cameraId: string, candidate: RTCIceCandidateInit): Promise<void> {
    const entry = this.cameraPeers.get(cameraId);
    if (!entry) return;
    if (!entry.remoteDescSet) {
      entry.pendingIce.push(candidate);
      return;
    }
    try {
      await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // ignore stale ICE candidates
    }
  }

  private syncPhoneCameraSource(cameraId: string, entry: CameraPeerEntry): void {
    const hasVideo = entry.stream.getVideoTracks().length > 0;
    const hasAudio = entry.stream.getAudioTracks().length > 0;
    if (!hasVideo && !hasAudio) return;

    const existing = this.sources.get(entry.sourceId);
    if (!existing) {
      const videoEl = document.createElement('video');
      videoEl.srcObject = entry.stream;
      videoEl.muted = true; // Audio routed through Web Audio mixer to avoid echo
      videoEl.playsInline = true;
      videoEl.autoplay = true;
      videoEl.play().catch(() => {});

      const label = entry.name || 'Phone Camera';
      const info: SwitcherSourceInfo = {
        id: entry.sourceId,
        name: label.length > 36 ? `${label.slice(0, 33)}...` : label,
        kind: 'camera',
        hasVideo,
        hasAudio,
        active: true,
        isPhoneCamera: true,
      };

      this.sources.set(entry.sourceId, { info, stream: entry.stream, videoEl });

      if (hasAudio) {
        this.attachAudioStream(entry.sourceId, info.name, 'camera', entry.stream);
      }
    } else {
      const streamChanged = existing.stream !== entry.stream;
      existing.stream = entry.stream;
      existing.info.hasVideo = hasVideo;
      if (existing.videoEl) {
        if (existing.videoEl.srcObject !== entry.stream) {
          existing.videoEl.srcObject = entry.stream;
        }
        existing.videoEl.play().catch(() => {});
      }
      if (hasAudio) {
        if (!existing.info.hasAudio || streamChanged || !this.audioChannels.has(entry.sourceId)) {
          existing.info.hasAudio = true;
          this.attachAudioStream(entry.sourceId, existing.info.name, 'camera', entry.stream);
        }
      } else if (existing.info.hasAudio || this.audioChannels.has(entry.sourceId)) {
        existing.info.hasAudio = false;
        this.detachAudioChannel(entry.sourceId);
      }
    }

    const cam = this.phoneCameras.get(cameraId);
    if (cam) {
      cam.streaming = true;
    }

    this.emitSources();
    this.emitPhoneCameras();
  }

  private closeCameraPeer(cameraId: string, removeSwitcherSource: boolean): void {
    const entry = this.cameraPeers.get(cameraId);
    if (entry) {
      entry.pc.onicecandidate = null;
      entry.pc.ontrack = null;
      entry.pc.onconnectionstatechange = null;
      try { entry.pc.close(); } catch {}
      this.cameraPeers.delete(cameraId);
    }

    const sourceId = `phone_${cameraId}`;
    if (removeSwitcherSource && this.sources.has(sourceId)) {
      this.removeSource(sourceId);
    }

    const cam = this.phoneCameras.get(cameraId);
    if (cam && cam.streaming) {
      cam.streaming = false;
      this.emitPhoneCameras();
    }
  }

  private closeAllCameraPeers(): void {
    for (const timer of this.camOfferTimers.values()) {
      clearTimeout(timer);
    }
    this.camOfferTimers.clear();
    for (const cameraId of Array.from(this.cameraPeers.keys())) {
      this.closeCameraPeer(cameraId, true);
    }
    this.phoneCameras.clear();
    this.emitPhoneCameras();
  }

  private sendWs(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private startPing(): void {
    this.stopPing();
    this.pingInterval = window.setInterval(() => {
      this.sendWs({ type: 'ping' });
    }, 15000);
  }

  private stopPing(): void {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
  }

  public async fetchStatus(): Promise<BroadcastStatusEvent | null> {
    try {
      const res = await fetch('/api/switcher/status');
      if (!res.ok) return null;
      const data = await res.json();
      if (!this.isLive) {
        this.receiverCount = typeof data.receiverCount === 'number' ? data.receiverCount : 0;
      }
      return {
        live: !!data.live,
        broadcasterConnected: !!data.broadcasterConnected,
        receiverCount: typeof data.receiverCount === 'number' ? data.receiverCount : 0,
        startedAt: data.startedAt ?? null,
      };
    } catch {
      return null;
    }
  }

  public dispose(): void {
    this.controlWsDesired = false;
    this.closeAllCameraPeers();
    this.cleanupBroadcast(true);
    this.stopCompositor();
    Array.from(this.sources.keys()).forEach((id) => this.removeSource(id));
    if (this.silentOscillator) {
      try { this.silentOscillator.stop(); } catch {}
      this.silentOscillator = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
  }
}

export const switcherEngine = new SwitcherEngine();
