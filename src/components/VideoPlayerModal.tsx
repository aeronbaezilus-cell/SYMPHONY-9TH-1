import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Captions,
  Cast,
  Check,
  ChevronRight,
  ExternalLink,
  Headphones,
  Loader2,
  Lock,
  Maximize,
  Minimize2,
  MoreVertical,
  Music,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  RotateCw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Trash2,
  Unlock,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { DeviceFileEntry } from '../types';
import { formatBytes, formatDuration, resolveEntryFile } from '../lib/fileSystem';
import {
  HardwareAccelerationStatus,
  openNativeVideoExternal,
  requestVideoHardwareAcceleration,
} from '../lib/nativeStorage';
import {
  configureNativeMediaController,
  NativeMediaControllerStatus,
} from '../lib/mediaNotification';
import { loadVideoSubtitles, saveVideoSubtitles } from '../lib/storage';
import {
  detectSubtitleFormat,
  findActiveSubtitleCues,
  formatSubtitleFileLabel,
  parseSubtitleText,
  StoredSubtitleTrack,
  SubtitleCue,
} from '../lib/subtitles';
import { SteadyScrubber } from './SteadyScrubber';
import {
  abortActiveUniversalVideoJob,
  prepareUniversalVideoPlayback,
  shouldPreferUniversalDecodeFirst,
  UNIVERSAL_CODEC_FAMILIES,
  UniversalProgressUpdate,
} from '../lib/universalVideoEngine';

interface VideoPlayerModalProps {
  entry: DeviceFileEntry | null;
  videoPlaylist?: DeviceFileEntry[];
  deviceSubtitles?: DeviceFileEntry[];
  onSelectVideo?: (entry: DeviceFileEntry) => void;
  onClose: () => void;
  accentColor?: string;
}

type DecoderMode = 'HW' | 'HW+' | 'SW';
type AspectMode = 'fit' | 'fill' | '16:9' | '4:3' | 'stretch';
type RotationMode = 'auto' | 'landscape' | 'portrait';
type EqPresetId = 'normal' | 'cinema' | 'voice' | 'bass' | 'night';

const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const ASPECT_ORDER: AspectMode[] = ['fit', 'fill', '16:9', '4:3', 'stretch'];

const EQ_PRESETS: Record<EqPresetId, { label: string; gains: number[] }> = {
  normal: { label: 'Normal', gains: [0, 0, 0, 0, 0] },
  cinema: { label: 'Cinema', gains: [3.5, 1.5, -1, 2.5, 4] },
  voice: { label: 'Voice Boost', gains: [-2, 1, 5, 4, 1] },
  bass: { label: 'Bass Boost', gains: [6, 4, 0, 1, 1.5] },
  night: { label: 'Night Mode', gains: [-3, 1, 3, 2, -2] },
};

export const VideoPlayerModal: React.FC<VideoPlayerModalProps> = ({
  entry,
  videoPlaylist = [],
  deviceSubtitles = [],
  onSelectVideo,
  onClose,
  accentColor = '#38bdf8',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const subtitleInputRef = useRef<HTMLInputElement>(null);
  const hudTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const gestureMeterTimerRef = useRef<number | null>(null);

  // Web Audio boost + 5-band EQ nodes
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const eqFiltersRef = useRef<BiquadFilterNode[]>([]);
  const mediaSourceAttachedRef = useRef(false);

  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [audioBoost, setAudioBoost] = useState(1); // 1 = 100%, up to 2 = 200% in HW+
  const [muted, setMuted] = useState(false);
  const [brightness, setBrightness] = useState(1); // 0.15 .. 1
  const [speed, setSpeed] = useState(1);
  const [decoderMode, setDecoderMode] = useState<DecoderMode>('HW');
  const [aspectMode, setAspectMode] = useState<AspectMode>('fit');
  const [rotationMode, setRotationMode] = useState<RotationMode>('auto');
  const [loopVideo, setLoopVideo] = useState(false);
  const [eqPreset, setEqPreset] = useState<EqPresetId>('normal');

  // HUD & Lock & Background states
  const [hudVisible, setHudVisible] = useState(true);
  const [quickToolsExpanded, setQuickToolsExpanded] = useState(true);
  const [screenLocked, setScreenLocked] = useState(false);
  const [lockHintVisible, setLockHintVisible] = useState(false);
  const [backgroundAudioMode, setBackgroundAudioMode] = useState(false);
  const [shutterFlash, setShutterFlash] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [isBuffering, setIsBuffering] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [videoDims, setVideoDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [hwAccelStatus, setHwAccelStatus] = useState<HardwareAccelerationStatus | null>(null);
  const [mediaControllerStatus, setMediaControllerStatus] = useState<NativeMediaControllerStatus | null>(null);
  const [transcodeProgress, setTranscodeProgress] = useState<UniversalProgressUpdate | null>(null);
  const [activeCodecInfo, setActiveCodecInfo] = useState<{
    label: string;
    raw: string;
    pipeline: 'HW' | 'HW+' | 'SW-Remux' | 'SW-FFmpeg';
  } | null>(null);
  const lastTimeUpdateRef = useRef(0);
  const decoderModeRef = useRef<DecoderMode>('HW');
  const universalAbortRef = useRef<AbortController | null>(null);
  const universalFallbackAttemptRef = useRef<'none' | 'remux-or-auto' | 'force-transcode'>('none');
  const nativeBlobUrlRef = useRef<string | null>(null);
  const universalBlobUrlRef = useRef<string | null>(null);

  // Sheets / Modals inside player
  const [activeSheet, setActiveSheet] = useState<
    null | 'subtitles' | 'audio' | 'speed' | 'menu' | 'info'
  >(null);

  // Subtitles state
  const [uploadedSubtitles, setUploadedSubtitles] = useState<StoredSubtitleTrack[]>([]);
  const [deviceMatchedSubtitles, setDeviceMatchedSubtitles] = useState<StoredSubtitleTrack[]>([]);
  const [activeSubtitleId, setActiveSubtitleId] = useState<string | null>(null);
  const [subtitleDelaySec, setSubtitleDelaySec] = useState(0);
  const [subtitleSize, setSubtitleSize] = useState<'sm' | 'md' | 'lg'>('md');
  const [subtitleElevated, setSubtitleElevated] = useState(false);

  // Interactive gesture state
  const [gestureHud, setGestureHud] = useState<{
    type: 'brightness' | 'volume' | 'seek' | 'jump';
    label: string;
    pct?: number;
  } | null>(null);
  const [doubleTapFeedback, setDoubleTapFeedback] = useState<'left' | 'right' | null>(null);
  const tapTrackerRef = useRef<{ time: number; side: 'left' | 'center' | 'right' }>({
    time: 0,
    side: 'center',
  });
  const gestureDragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    startTime: number;
    startBrightness: number;
    startVolume: number;
    mode: 'none' | 'seek' | 'brightness' | 'volume';
    previewTime: number;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    startTime: 0,
    startBrightness: 1,
    startVolume: 1,
    mode: 'none',
    previewTime: 0,
  });

  // Track viewport size for CSS rotation fallback
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));

  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const showPlayerToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 2200);
  }, []);

  const flashGestureHud = useCallback(
    (payload: { type: 'brightness' | 'volume' | 'seek' | 'jump'; label: string; pct?: number }, autoClearMs = 950) => {
      setGestureHud(payload);
      if (gestureMeterTimerRef.current) window.clearTimeout(gestureMeterTimerRef.current);
      if (autoClearMs > 0) {
        gestureMeterTimerRef.current = window.setTimeout(() => setGestureHud(null), autoClearMs);
      }
    },
    []
  );

  const scheduleHudAutoHide = useCallback(() => {
    if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    if (activeSheet || !isPlaying || screenLocked) return;
    hudTimerRef.current = window.setTimeout(() => {
      setHudVisible(false);
    }, 3600);
  }, [activeSheet, isPlaying, screenLocked]);

  const revealHud = useCallback(() => {
    if (screenLocked) {
      setLockHintVisible(true);
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
      hudTimerRef.current = window.setTimeout(() => setLockHintVisible(false), 2400);
      return;
    }
    setHudVisible(true);
    scheduleHudAutoHide();
  }, [screenLocked, scheduleHudAutoHide]);

  useEffect(() => {
    scheduleHudAutoHide();
    return () => {
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    };
  }, [scheduleHudAutoHide]);

  useEffect(() => {
    decoderModeRef.current = decoderMode;
  }, [decoderMode]);

  const startNativeDirectStream = useCallback(async (targetEntry: DeviceFileEntry, isCancelled: () => boolean) => {
    if (nativeBlobUrlRef.current) {
      URL.revokeObjectURL(nativeBlobUrlRef.current);
      nativeBlobUrlRef.current = null;
    }
    if (targetEntry.nativeUrl) {
      setVideoUrl(targetEntry.nativeUrl);
      return;
    }
    if (targetEntry.file) {
      const objUrl = URL.createObjectURL(targetEntry.file);
      nativeBlobUrlRef.current = objUrl;
      setVideoUrl(objUrl);
      return;
    }
    const file = await resolveEntryFile(targetEntry);
    if (isCancelled()) return;
    if (!file) {
      setPlaybackError('Unable to read video file from storage');
      return;
    }
    const objUrl = URL.createObjectURL(file);
    nativeBlobUrlRef.current = objUrl;
    setVideoUrl(objUrl);
  }, []);

  const runUniversalDecode = useCallback(
    async (
      targetEntry: DeviceFileEntry,
      opts?: { forceTranscode?: boolean; reasonToast?: string }
    ) => {
      if (universalAbortRef.current) {
        universalAbortRef.current.abort();
      }
      const ac = new AbortController();
      universalAbortRef.current = ac;

      setPlaybackError(null);
      setIsBuffering(false);
      setTranscodeProgress({
        stage: 'loading',
        codecLabel: 'Universal Decoder',
        progress: 2,
      });

      try {
        const res = await prepareUniversalVideoPlayback(targetEntry, {
          forceTranscode: opts?.forceTranscode,
          signal: ac.signal,
          onProgress: (u) => {
            if (!ac.signal.aborted) {
              setTranscodeProgress(u);
            }
          },
        });
        if (ac.signal.aborted) return;

        const nextUrl = URL.createObjectURL(res.blob);
        if (universalBlobUrlRef.current) {
          URL.revokeObjectURL(universalBlobUrlRef.current);
        }
        universalBlobUrlRef.current = nextUrl;

        if (res.width > 0 && res.height > 0) {
          setVideoDims({ w: res.width, h: res.height });
        }
        if (res.durationSec > 0) {
          setDuration(res.durationSec);
        }
        setActiveCodecInfo({
          label: res.codecLabel,
          raw: res.codecRaw,
          pipeline: res.mode === 'remux' ? 'SW-Remux' : 'SW-FFmpeg',
        });
        setTranscodeProgress(null);
        setVideoUrl(nextUrl);
        setIsPlaying(true);

        if (opts?.reasonToast) {
          showPlayerToast(opts.reasonToast);
        } else {
          showPlayerToast(
            `${res.codecLabel} · ${res.mode === 'remux' ? 'Fast Remux' : 'Software Decoded'}`
          );
        }
      } catch (err) {
        if ((err as DOMException)?.name === 'AbortError' || ac.signal.aborted) return;
        setTranscodeProgress(null);
        setIsBuffering(false);
        setIsPlaying(false);
        setHudVisible(true);
        setPlaybackError(
          err instanceof Error
            ? err.message
            : 'This video format or audio codec could not be decoded.'
        );
      }
    },
    [showPlayerToast]
  );

  // Stream local/native 4K videos directly when hardware-compatible, or auto-route legacy codecs via Universal Engine
  useEffect(() => {
    let cancelled = false;
    if (universalAbortRef.current) {
      universalAbortRef.current.abort();
      universalAbortRef.current = null;
    }
    if (nativeBlobUrlRef.current) {
      URL.revokeObjectURL(nativeBlobUrlRef.current);
      nativeBlobUrlRef.current = null;
    }
    if (universalBlobUrlRef.current) {
      URL.revokeObjectURL(universalBlobUrlRef.current);
      universalBlobUrlRef.current = null;
    }

    if (!entry) {
      abortActiveUniversalVideoJob();
      setVideoUrl(null);
      setTranscodeProgress(null);
      setActiveCodecInfo(null);
      return;
    }

    setCurrentTime(0);
    setDuration(entry.durationSec || 0);
    setIsPlaying(true);
    setActiveSheet(null);
    setSubtitleDelaySec(0);
    setIsBuffering(false);
    setPlaybackError(null);
    setTranscodeProgress(null);
    setActiveCodecInfo(null);
    setVideoUrl(null);
    setVideoDims({
      w: entry.videoWidth || 0,
      h: entry.videoHeight || 0,
    });

    if (decoderModeRef.current === 'SW' || shouldPreferUniversalDecodeFirst(entry)) {
      universalFallbackAttemptRef.current =
        decoderModeRef.current === 'SW' ? 'force-transcode' : 'remux-or-auto';
      void runUniversalDecode(entry, {
        forceTranscode: decoderModeRef.current === 'SW',
      });
    } else {
      universalFallbackAttemptRef.current = 'none';
      void startNativeDirectStream(entry, () => cancelled);
    }

    return () => {
      cancelled = true;
      if (universalAbortRef.current) {
        universalAbortRef.current.abort();
        universalAbortRef.current = null;
      }
      abortActiveUniversalVideoJob();
      if (nativeBlobUrlRef.current) {
        URL.revokeObjectURL(nativeBlobUrlRef.current);
        nativeBlobUrlRef.current = null;
      }
      if (universalBlobUrlRef.current) {
        URL.revokeObjectURL(universalBlobUrlRef.current);
        universalBlobUrlRef.current = null;
      }
    };
  }, [entry, runUniversalDecode, startNativeDirectStream]);

  // Request hardware acceleration for video surfaces and configure native media controller
  // to prioritize high-resolution hardware-backed decoders (HEVC / VP9 / AV1 / H.264)
  useEffect(() => {
    if (!entry) return;
    let active = true;
    const preferHw = decoderMode !== 'SW';
    const effW = videoDims.w || entry.videoWidth || 0;
    const effH = videoDims.h || entry.videoHeight || 0;
    const is4kVideo = Boolean(
      entry.is4k || Math.max(effW, effH) >= 3800 || Math.min(effW, effH) >= 2100
    );

    void (async () => {
      const [hwRes, ctrlRes] = await Promise.all([
        requestVideoHardwareAcceleration({
          keepScreenOn: isPlaying && !backgroundAudioMode,
          preferHighRes: preferHw,
        }),
        configureNativeMediaController({
          preferHardwareDecoder: preferHw,
          decoderMode,
          isVideo: !backgroundAudioMode,
          is4k: is4kVideo,
          videoWidth: effW,
          videoHeight: effH,
          title: entry.name.replace(/\.[^.]+$/, ''),
        }),
      ]);
      if (!active) return;
      setHwAccelStatus(hwRes);
      setMediaControllerStatus(ctrlRes);
    })();

    return () => {
      active = false;
    };
  }, [entry, decoderMode, isPlaying, backgroundAudioMode, videoDims.w, videoDims.h]);

  useEffect(() => {
    if (!entry) return;
    return () => {
      void requestVideoHardwareAcceleration({ keepScreenOn: false, preferHighRes: true });
    };
  }, [entry]);

  // Load persisted subtitles + auto-detect subtitles in same device folder
  useEffect(() => {
    let cancelled = false;
    if (!entry) {
      setUploadedSubtitles([]);
      setDeviceMatchedSubtitles([]);
      setActiveSubtitleId(null);
      return;
    }

    const baseName = entry.name.replace(/\.[^.]+$/, '').toLowerCase();

    void (async () => {
      const saved = await loadVideoSubtitles(entry.id);
      if (cancelled) return;
      setUploadedSubtitles(saved);

      const sameFolderSubs = deviceSubtitles.filter((sub) => {
        const subBase = sub.name.replace(/\.[^.]+$/, '').toLowerCase();
        return sub.folderPath === entry.folderPath || subBase === baseName || subBase.startsWith(baseName);
      });

      const resolvedMatched: StoredSubtitleTrack[] = [];
      for (const subEntry of sameFolderSubs) {
        const f = await resolveEntryFile(subEntry);
        if (!f || cancelled) continue;
        try {
          const text = await f.text();
          resolvedMatched.push({
            id: `dev:${subEntry.id}`,
            videoId: entry.id,
            label: formatSubtitleFileLabel(subEntry.name),
            fileName: subEntry.name,
            rawText: text,
            format: detectSubtitleFormat(text, subEntry.name),
            createdAt: subEntry.lastModified || Date.now(),
          });
        } catch {
          // skip unreadable subtitle file
        }
      }
      if (cancelled) return;
      setDeviceMatchedSubtitles(resolvedMatched);

      // Auto-select latest uploaded subtitle, or exact-name matched subtitle from folder
      if (saved.length > 0) {
        setActiveSubtitleId(saved[0].id);
      } else {
        const exactMatch = resolvedMatched.find(
          (s) => s.fileName.replace(/\.[^.]+$/, '').toLowerCase() === baseName
        );
        setActiveSubtitleId(exactMatch ? exactMatch.id : null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [entry, deviceSubtitles]);

  const allSubtitles = useMemo(
    () => [...uploadedSubtitles, ...deviceMatchedSubtitles],
    [uploadedSubtitles, deviceMatchedSubtitles]
  );

  const activeSubtitleTrack = useMemo(
    () => allSubtitles.find((s) => s.id === activeSubtitleId) || null,
    [allSubtitles, activeSubtitleId]
  );

  const parsedSubtitleCues = useMemo<SubtitleCue[]>(() => {
    if (!activeSubtitleTrack) return [];
    return parseSubtitleText(activeSubtitleTrack.rawText, activeSubtitleTrack.fileName);
  }, [activeSubtitleTrack]);

  const activeCues = useMemo(
    () => findActiveSubtitleCues(parsedSubtitleCues, currentTime, subtitleDelaySec),
    [parsedSubtitleCues, currentTime, subtitleDelaySec]
  );

  // Apply playbackRate & loop & volume
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.playbackRate = speed;
    v.loop = loopVideo;
    v.muted = muted;
    v.volume = Math.min(1, Math.max(0, volume));
  }, [speed, loopVideo, muted, volume, videoUrl]);

  // Setup Web Audio boost + EQ lazily when needed (HW+ or non-normal EQ)
  const ensureAudioGraph = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!mediaSourceAttachedRef.current) {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const source = ctx.createMediaElementSource(video);
        const freqs = [60, 230, 910, 3600, 14000];
        const filters = freqs.map((freq, idx) => {
          const f = ctx.createBiquadFilter();
          f.type = idx === 0 ? 'lowshelf' : idx === freqs.length - 1 ? 'highshelf' : 'peaking';
          f.frequency.value = freq;
          f.Q.value = 1;
          f.gain.value = 0;
          return f;
        });
        const gainNode = ctx.createGain();
        gainNode.gain.value = 1;

        let prev: AudioNode = source;
        for (const f of filters) {
          prev.connect(f);
          prev = f;
        }
        prev.connect(gainNode);
        gainNode.connect(ctx.destination);

        audioCtxRef.current = ctx;
        eqFiltersRef.current = filters;
        gainNodeRef.current = gainNode;
        mediaSourceAttachedRef.current = true;
      } catch {
        // Ignore if browser blocks MediaElementSource
      }
    }
    if (audioCtxRef.current?.state === 'suspended') {
      void audioCtxRef.current.resume().catch(() => {});
    }
  }, []);

  // Sync EQ preset and HW+ audio boost
  useEffect(() => {
    if (eqPreset !== 'normal' || audioBoost > 1) {
      ensureAudioGraph();
    }
    const gains = EQ_PRESETS[eqPreset].gains;
    eqFiltersRef.current.forEach((f, idx) => {
      f.gain.value = gains[idx] ?? 0;
    });
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = decoderMode === 'HW+' ? audioBoost : 1;
    }
  }, [eqPreset, audioBoost, decoderMode, ensureAudioGraph]);

  // Cleanup AudioContext on modal unmount
  useEffect(() => {
    return () => {
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
      try {
        const orientation = screen.orientation as ScreenOrientation & { unlock?: () => void };
        orientation?.unlock?.();
      } catch {
        // ignore
      }
    };
  }, []);

  const togglePlayPause = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      if (audioCtxRef.current?.state === 'suspended') {
        void audioCtxRef.current.resume().catch(() => {});
      }
      void v.play().catch(() => {});
      setIsPlaying(true);
    } else {
      v.pause();
      setIsPlaying(false);
    }
    revealHud();
  }, [revealHud]);

  const seekBy = useCallback(
    (deltaSec: number) => {
      const v = videoRef.current;
      if (!v) return;
      const target = Math.min(Math.max(0, v.currentTime + deltaSec), duration || v.duration || 0);
      v.currentTime = target;
      setCurrentTime(target);
      flashGestureHud({
        type: 'jump',
        label: `${deltaSec > 0 ? `+${deltaSec}s` : `${deltaSec}s`} · ${formatDuration(target)}`,
      });
    },
    [duration, flashGestureHud]
  );

  const currentVideoIndex = useMemo(
    () => (entry ? videoPlaylist.findIndex((v) => v.id === entry.id) : -1),
    [entry, videoPlaylist]
  );

  const handlePrevVideo = () => {
    if (!onSelectVideo || videoPlaylist.length === 0) {
      seekBy(-10);
      return;
    }
    if (currentTime > 4 || videoPlaylist.length <= 1) {
      if (videoRef.current) {
        videoRef.current.currentTime = 0;
        setCurrentTime(0);
      }
      return;
    }
    const prevIdx =
      currentVideoIndex > 0 ? currentVideoIndex - 1 : videoPlaylist.length - 1;
    onSelectVideo(videoPlaylist[prevIdx]);
  };

  const handleNextVideo = useCallback(() => {
    if (!onSelectVideo || videoPlaylist.length <= 1) {
      seekBy(10);
      return;
    }
    const nextIdx = (Math.max(0, currentVideoIndex) + 1) % videoPlaylist.length;
    onSelectVideo(videoPlaylist[nextIdx]);
  }, [onSelectVideo, videoPlaylist, currentVideoIndex, seekBy]);

  const applyDecoderModeChange = useCallback(
    (next: DecoderMode) => {
      setDecoderMode(next);
      if (next === 'HW+') {
        if (audioBoost === 1) setAudioBoost(1.35);
        showPlayerToast('HW+ Decoder (Hardware + Audio Boost)');
      } else if (next === 'SW') {
        setAudioBoost(1);
        showPlayerToast('SW Universal FFmpeg Decoder');
        if (entry && universalFallbackAttemptRef.current !== 'force-transcode') {
          universalFallbackAttemptRef.current = 'force-transcode';
          void runUniversalDecode(entry, { forceTranscode: true });
        }
      } else {
        setAudioBoost(1);
        showPlayerToast('HW Decoder (Hardware Acceleration)');
        if (
          entry &&
          !shouldPreferUniversalDecodeFirst(entry) &&
          universalFallbackAttemptRef.current !== 'none'
        ) {
          if (universalAbortRef.current) {
            universalAbortRef.current.abort();
            universalAbortRef.current = null;
          }
          abortActiveUniversalVideoJob();
          universalFallbackAttemptRef.current = 'none';
          setTranscodeProgress(null);
          setActiveCodecInfo(null);
          void startNativeDirectStream(entry, () => false);
        }
      }
    },
    [audioBoost, entry, runUniversalDecode, showPlayerToast, startNativeDirectStream]
  );

  const handleCycleDecoder = () => {
    const next: DecoderMode =
      decoderMode === 'HW' ? 'HW+' : decoderMode === 'HW+' ? 'SW' : 'HW';
    applyDecoderModeChange(next);
  };

  const handleCycleAspect = () => {
    const idx = ASPECT_ORDER.indexOf(aspectMode);
    const next = ASPECT_ORDER[(idx + 1) % ASPECT_ORDER.length];
    setAspectMode(next);
    const labels: Record<AspectMode, string> = {
      fit: 'Fit to Screen',
      fill: 'Crop / Fill',
      '16:9': '16:9 Widescreen',
      '4:3': '4:3 Classic',
      stretch: 'Stretch',
    };
    showPlayerToast(`Screen: ${labels[next]}`);
  };

  const handleCycleSpeed = () => {
    const idx = PLAYBACK_SPEEDS.findIndex((s) => Math.abs(s - speed) < 0.01);
    const next = PLAYBACK_SPEEDS[(idx + 1) % PLAYBACK_SPEEDS.length];
    setSpeed(next);
    showPlayerToast(`Speed: ${next}×`);
  };

  const handleCaptureScreenshot = () => {
    const v = videoRef.current;
    if (!v || v.videoWidth === 0 || v.videoHeight === 0) {
      showPlayerToast('Wait for video frame to load');
      return;
    }
    try {
      const canvas = document.createElement('canvas');
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      const stamp = formatDuration(v.currentTime).replace(/:/g, '-');
      const base = (entry?.name || 'video').replace(/\.[^.]+$/, '');
      a.href = dataUrl;
      a.download = `${base}_${stamp}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setShutterFlash(true);
      window.setTimeout(() => setShutterFlash(false), 180);
      showPlayerToast(`Saved screenshot (${stamp})`);
    } catch {
      showPlayerToast('Screenshot unavailable for this stream');
    }
  };

  const handleToggleRotation = async () => {
    const next: RotationMode =
      rotationMode === 'auto'
        ? 'landscape'
        : rotationMode === 'landscape'
          ? 'portrait'
          : 'auto';
    setRotationMode(next);

    try {
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (o: string) => Promise<void>;
        unlock?: () => void;
      };
      if (next === 'auto') {
        orientation?.unlock?.();
      } else if (typeof orientation?.lock === 'function') {
        if (!document.fullscreenElement && containerRef.current?.requestFullscreen) {
          await containerRef.current.requestFullscreen().catch(() => {});
        }
        await orientation.lock(next).catch(() => {});
      }
    } catch {
      // CSS rotation fallback still applies below
    }

    showPlayerToast(
      next === 'auto'
        ? 'Rotation: Auto'
        : next === 'landscape'
          ? 'Rotation: Landscape'
          : 'Rotation: Portrait'
    );
  };

  const handleTogglePiP = async () => {
    const v = videoRef.current as
      | (HTMLVideoElement & {
          requestPictureInPicture?: () => Promise<unknown>;
        })
      | null;
    if (!v) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        return;
      }
      if (typeof v.requestPictureInPicture === 'function') {
        await v.requestPictureInPicture();
        showPlayerToast('Picture-in-Picture active');
        return;
      }
    } catch {
      // Fallback to compact audio/mini-window mode
    }
    setBackgroundAudioMode(true);
    showPlayerToast('Switched to compact mini window');
  };

  const handleCast = async () => {
    const v = videoRef.current as
      | (HTMLVideoElement & {
          remote?: { prompt?: () => Promise<void> };
        })
      | null;
    if (v?.remote && typeof v.remote.prompt === 'function') {
      try {
        await v.remote.prompt();
        return;
      } catch {
        // user cancelled or unavailable
      }
    }
    showPlayerToast('Use device Cast / Wireless Display to mirror this screen');
  };

  const handleUploadSubtitles = async (files: FileList) => {
    if (!entry) return;
    const incoming: StoredSubtitleTrack[] = [];
    for (const file of Array.from(files)) {
      try {
        const rawText = await file.text();
        const cues = parseSubtitleText(rawText, file.name);
        if (cues.length === 0) {
          showPlayerToast(`No subtitle lines found in "${file.name}"`);
          continue;
        }
        incoming.push({
          id: `sub:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
          videoId: entry.id,
          label: formatSubtitleFileLabel(file.name),
          fileName: file.name,
          rawText,
          format: detectSubtitleFormat(rawText, file.name),
          createdAt: Date.now(),
        });
      } catch {
        showPlayerToast(`Could not read "${file.name}"`);
      }
    }
    if (incoming.length === 0) return;

    const updated = [...incoming, ...uploadedSubtitles];
    setUploadedSubtitles(updated);
    setActiveSubtitleId(incoming[0].id);
    await saveVideoSubtitles(entry.id, updated);
    showPlayerToast(
      `Loaded subtitle "${incoming[0].label}" (${parseSubtitleText(incoming[0].rawText, incoming[0].fileName).length} lines)`
    );
  };

  const handleDeleteUploadedSubtitle = async (subId: string) => {
    if (!entry) return;
    const next = uploadedSubtitles.filter((s) => s.id !== subId);
    setUploadedSubtitles(next);
    if (activeSubtitleId === subId) {
      setActiveSubtitleId(next[0]?.id || null);
    }
    await saveVideoSubtitles(entry.id, next);
    showPlayerToast('Removed subtitle track');
  };

  // Interactive gesture handlers (Double-tap ±10s, Brightness left, Volume right, Seek horizontal)
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activeSheet) return;
    if (screenLocked) {
      revealHud();
      return;
    }
    if ((e.target as HTMLElement).closest('button, input, [data-hud-interactive="true"]')) {
      return;
    }
    gestureDragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      startTime: videoRef.current?.currentTime || currentTime,
      startBrightness: brightness,
      startVolume: volume,
      mode: 'none',
      previewTime: videoRef.current?.currentTime || currentTime,
    };
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureDragRef.current;
    if (!g.active || screenLocked || activeSheet) return;

    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    const rect = containerRef.current?.getBoundingClientRect();
    const width = rect?.width || viewport.w;
    const height = rect?.height || viewport.h;

    if (g.mode === 'none') {
      if (Math.abs(dx) < 16 && Math.abs(dy) < 16) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.25) {
        g.mode = 'seek';
      } else {
        const relX = (g.startX - (rect?.left || 0)) / width;
        g.mode = relX < 0.45 ? 'brightness' : 'volume';
      }
    }

    if (g.mode === 'brightness') {
      const delta = -dy / Math.max(180, height * 0.55);
      const nextB = Math.min(1, Math.max(0.15, g.startBrightness + delta));
      setBrightness(nextB);
      flashGestureHud(
        {
          type: 'brightness',
          label: `Brightness ${Math.round(nextB * 100)}%`,
          pct: Math.round(nextB * 100),
        },
        0
      );
    } else if (g.mode === 'volume') {
      const delta = -dy / Math.max(180, height * 0.55);
      const nextV = Math.min(1, Math.max(0, g.startVolume + delta));
      setMuted(nextV === 0);
      setVolume(nextV);
      flashGestureHud(
        {
          type: 'volume',
          label: `Volume ${Math.round(nextV * 100)}%`,
          pct: Math.round(nextV * 100),
        },
        0
      );
    } else if (g.mode === 'seek') {
      const total = duration || videoRef.current?.duration || 0;
      if (total > 0) {
        const deltaSec = (dx / Math.max(240, width)) * Math.min(120, Math.max(40, total * 0.35));
        const preview = Math.min(total, Math.max(0, g.startTime + deltaSec));
        g.previewTime = preview;
        const diff = Math.round(preview - g.startTime);
        flashGestureHud(
          {
            type: 'seek',
            label: `${formatDuration(preview)} (${diff >= 0 ? `+${diff}s` : `${diff}s`})`,
          },
          0
        );
      }
    }
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureDragRef.current;
    if (!g.active) return;
    gestureDragRef.current.active = false;

    if (g.mode === 'seek') {
      if (videoRef.current) {
        videoRef.current.currentTime = g.previewTime;
        setCurrentTime(g.previewTime);
      }
      flashGestureHud({ type: 'seek', label: formatDuration(g.previewTime) }, 750);
      return;
    }
    if (g.mode === 'brightness' || g.mode === 'volume') {
      flashGestureHud(
        {
          type: g.mode,
          label:
            g.mode === 'brightness'
              ? `Brightness ${Math.round(brightness * 100)}%`
              : `Volume ${Math.round(volume * 100)}%`,
          pct: g.mode === 'brightness' ? Math.round(brightness * 100) : Math.round(volume * 100),
        },
        750
      );
      return;
    }

    // It was a tap (not a drag)
    if (screenLocked || activeSheet) return;
    const rect = containerRef.current?.getBoundingClientRect();
    const width = rect?.width || viewport.w;
    const relX = (e.clientX - (rect?.left || 0)) / width;
    const side: 'left' | 'center' | 'right' =
      relX < 0.33 ? 'left' : relX > 0.67 ? 'right' : 'center';
    const now = performance.now();

    if (side !== 'center' && tapTrackerRef.current.side === side && now - tapTrackerRef.current.time < 280) {
      tapTrackerRef.current.time = 0;
      const delta = side === 'left' ? -10 : 10;
      seekBy(delta);
      setDoubleTapFeedback(side);
      window.setTimeout(() => setDoubleTapFeedback(null), 550);
      return;
    }

    tapTrackerRef.current = { time: now, side };
    if (hudVisible) {
      setHudVisible(false);
    } else {
      revealHud();
    }
  };

  // Keyboard shortcuts
  useEffect(() => {
    if (!entry) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (activeSheet) {
          setActiveSheet(null);
        } else {
          onClose();
        }
      } else if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekBy(-10);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekBy(10);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [entry, activeSheet, onClose, togglePlayPause, seekBy]);

  if (!entry) return null;

  // CSS rotation override when user forces landscape on a portrait screen (or portrait on landscape)
  const isViewportPortrait = viewport.h > viewport.w;
  const shouldCssRotate90 =
    (rotationMode === 'landscape' && isViewportPortrait) ||
    (rotationMode === 'portrait' && !isViewportPortrait);

  const stageStyle: React.CSSProperties = shouldCssRotate90
    ? {
        width: `${viewport.h}px`,
        height: `${viewport.w}px`,
        position: 'fixed',
        top: '50%',
        left: '50%',
        transform: 'translate(-50%, -50%) rotate(90deg)',
      }
    : {};

  const videoAspectClass =
    aspectMode === 'fill'
      ? 'h-full w-full object-cover'
      : aspectMode === 'stretch'
        ? 'h-full w-full object-fill'
        : aspectMode === '16:9'
          ? 'aspect-video max-h-full max-w-full w-full object-fill'
          : aspectMode === '4:3'
            ? 'aspect-[4/3] max-h-full max-w-full object-fill'
            : 'max-h-full max-w-full h-full w-full object-contain';

  const displayTitle = entry.name.replace(/\.[^.]+$/, '');
  const effectiveTime = currentTime;
  const effectiveDuration = duration > 0 ? duration : 0;

  return (
    <>
      {/* Hidden <video> or active theater <video> stays mounted so Background Audio mode works seamlessly */}
      <div
        ref={containerRef}
        role="dialog"
        aria-modal={!backgroundAudioMode}
        aria-label={displayTitle}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        style={backgroundAudioMode ? undefined : stageStyle}
        className={
          backgroundAudioMode
            ? 'pointer-events-none fixed bottom-0 right-0 h-px w-px opacity-0 overflow-hidden'
            : 'fixed inset-0 z-50 flex items-center justify-center bg-black text-white select-none touch-none overflow-hidden'
        }
      >
        {videoUrl ? (
          <video
            ref={videoRef}
            src={videoUrl}
            preload="auto"
            autoPlay
            playsInline
            style={
              decoderMode !== 'SW'
                ? {
                    transform: 'translate3d(0,0,0)',
                    willChange: 'transform',
                    backfaceVisibility: 'hidden',
                    contain: 'layout paint style',
                  }
                : undefined
            }
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              setDuration(Number.isFinite(v.duration) ? v.duration : 0);
              setVideoDims({ w: v.videoWidth || 0, h: v.videoHeight || 0 });
              setIsBuffering(false);
              setPlaybackError(null);
              v.playbackRate = speed;
            }}
            onWaiting={() => setIsBuffering(true)}
            onCanPlay={() => {
              setIsBuffering(false);
              setPlaybackError(null);
            }}
            onTimeUpdate={(e) => {
              const nowMs = performance.now();
              if (
                hudVisible ||
                Boolean(activeSubtitleTrack) ||
                backgroundAudioMode ||
                nowMs - lastTimeUpdateRef.current >= 950
              ) {
                lastTimeUpdateRef.current = nowMs;
                setCurrentTime(e.currentTarget.currentTime);
              }
            }}
            onPlay={() => {
              setIsPlaying(true);
              setIsBuffering(false);
              setPlaybackError(null);
            }}
            onPause={() => setIsPlaying(false)}
            onError={() => {
              if (!entry) return;
              if (universalFallbackAttemptRef.current === 'none') {
                universalFallbackAttemptRef.current = 'remux-or-auto';
                void runUniversalDecode(entry, {
                  forceTranscode: false,
                  reasonToast: 'Switched to Universal Codec Engine',
                });
                return;
              }
              if (universalFallbackAttemptRef.current === 'remux-or-auto') {
                universalFallbackAttemptRef.current = 'force-transcode';
                void runUniversalDecode(entry, {
                  forceTranscode: true,
                  reasonToast: 'Software decoded for compatibility',
                });
                return;
              }
              setIsBuffering(false);
              setIsPlaying(false);
              setHudVisible(true);
              setPlaybackError(
                'This video format or audio codec could not be decoded in the built-in player.'
              );
            }}
            onEnded={() => {
              if (!loopVideo) {
                if (videoPlaylist.length > 1 && onSelectVideo) {
                  handleNextVideo();
                } else {
                  setIsPlaying(false);
                  setHudVisible(true);
                }
              }
            }}
            className={videoAspectClass}
          />
        ) : transcodeProgress ? null : (
          <p className="font-mono text-xs text-zinc-400">Loading video...</p>
        )}

        {/* Universal Software / Remux Decoder Progress Overlay */}
        {transcodeProgress && !playbackError && (
          <div
            data-hud-interactive="true"
            className="absolute inset-0 z-30 flex items-center justify-center bg-black/80 p-6 backdrop-blur-sm"
          >
            <div className="w-full max-w-xs space-y-3.5 rounded-2xl border border-zinc-800 bg-[#141418] p-5 text-center shadow-2xl">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-sky-500/15">
                <Loader2 className="h-5 w-5 animate-spin text-sky-400" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-white">
                  {transcodeProgress.stage === 'loading'
                    ? 'Starting Universal Decoder'
                    : transcodeProgress.stage === 'probing'
                      ? 'Detecting Video Codec'
                      : transcodeProgress.stage === 'remuxing'
                        ? `Remuxing ${transcodeProgress.codecLabel}`
                        : `Decoding ${transcodeProgress.codecLabel}`}
                </p>
                <p className="font-mono text-[11px] text-zinc-400">
                  {transcodeProgress.progress > 0 ? `${transcodeProgress.progress}%` : 'Preparing...'}
                </p>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                <div
                  className="h-full rounded-full transition-all duration-200"
                  style={{
                    width: `${Math.min(100, Math.max(4, transcodeProgress.progress))}%`,
                    backgroundColor: accentColor,
                  }}
                />
              </div>
              {entry.nativePath && (
                <button
                  type="button"
                  onClick={() => void openNativeVideoExternal(entry.nativePath!)}
                  className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Open in System Player</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Buffering Spinner for High-Bitrate 4K Streams */}
        {isBuffering && !transcodeProgress && !playbackError && (
          <div className="pointer-events-none absolute inset-0 z-25 flex items-center justify-center">
            <div className="flex items-center gap-2 rounded-full border border-white/15 bg-black/70 px-4 py-2 text-xs font-medium text-white backdrop-blur-md">
              <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
              <span>Buffering...</span>
            </div>
          </div>
        )}

        {/* Codec / Playback Error Recovery Overlay */}
        {playbackError && (
          <div
            data-hud-interactive="true"
            className="absolute inset-0 z-35 flex items-center justify-center bg-black/85 p-6"
          >
            <div className="w-full max-w-sm space-y-4 rounded-2xl border border-zinc-800 bg-[#141418] p-5 text-center shadow-2xl">
              <p className="font-display text-base font-semibold text-white">Video Playback Issue</p>
              <p className="text-xs leading-relaxed text-zinc-400">{playbackError}</p>
              <div className="flex flex-col gap-2">
                {entry.nativePath && (
                  <button
                    type="button"
                    onClick={() => void openNativeVideoExternal(entry.nativePath!)}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 text-sm font-semibold text-zinc-950 hover:bg-sky-400"
                  >
                    <ExternalLink className="h-4 w-4" />
                    <span>Open in System Video Player</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    universalFallbackAttemptRef.current = 'force-transcode';
                    void runUniversalDecode(entry, { forceTranscode: true });
                  }}
                  className="flex min-h-[42px] w-full items-center justify-center rounded-xl border border-zinc-700 bg-zinc-900 px-4 text-xs font-semibold text-zinc-100 hover:bg-zinc-800"
                >
                  Retry Universal Software Decode
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Screen Brightness Dimming Overlay */}
        {brightness < 0.99 && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-black transition-opacity duration-75"
            style={{ opacity: Math.min(0.82, (1 - brightness) * 0.85) }}
          />
        )}

        {/* Screenshot Camera Shutter Flash */}
        {shutterFlash && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-40 bg-white/70" />
        )}

        {/* Double-tap -10s / +10s Visual Feedback */}
        {doubleTapFeedback && (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute top-1/2 -translate-y-1/2 z-30 flex flex-col items-center gap-1 rounded-full bg-black/55 px-5 py-3 text-white backdrop-blur-sm ${
              doubleTapFeedback === 'left' ? 'left-8' : 'right-8'
            }`}
          >
            {doubleTapFeedback === 'left' ? (
              <SkipBack className="h-6 w-6 text-sky-400" />
            ) : (
              <SkipForward className="h-6 w-6 text-sky-400" />
            )}
            <span className="font-mono text-xs font-bold">
              {doubleTapFeedback === 'left' ? '-10s' : '+10s'}
            </span>
          </div>
        )}

        {/* Center Gesture Meter HUD (Brightness / Volume / Seek) */}
        {gestureHud && (
          <div className="pointer-events-none absolute top-1/2 left-1/2 z-40 -translate-x-1/2 -translate-y-1/2 flex min-w-[155px] flex-col items-center gap-2 rounded-2xl border border-white/15 bg-black/75 px-4 py-3 text-white shadow-2xl backdrop-blur-md">
            <div className="flex items-center gap-2 text-xs font-semibold">
              {gestureHud.type === 'brightness' && <Sun className="h-4 w-4 text-amber-300" />}
              {gestureHud.type === 'volume' &&
                (volume === 0 ? (
                  <VolumeX className="h-4 w-4 text-red-400" />
                ) : (
                  <Volume2 className="h-4 w-4 text-sky-400" />
                ))}
              <span className="font-mono">{gestureHud.label}</span>
            </div>
            {typeof gestureHud.pct === 'number' && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/20">
                <div
                  className={`h-full rounded-full ${
                    gestureHud.type === 'brightness' ? 'bg-amber-400' : 'bg-sky-400'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, gestureHud.pct))}%` }}
                />
              </div>
            )}
          </div>
        )}

        {/* Live Subtitle Overlay */}
        {activeSubtitleTrack && activeCues.length > 0 && (
          <div
            aria-live="polite"
            className={`pointer-events-none absolute inset-x-4 z-20 flex justify-center text-center transition-all duration-200 ${
              hudVisible && !screenLocked
                ? 'bottom-28'
                : subtitleElevated
                  ? 'bottom-16'
                  : 'bottom-6'
            }`}
          >
            <div className="max-w-2xl space-y-1">
              {activeCues.map((cue) => (
                <p
                  key={cue.id}
                  className={`inline-block whitespace-pre-line rounded-lg bg-black/65 px-3 py-1 font-semibold leading-snug text-white [text-shadow:0_2px_6px_rgba(0,0,0,0.95)] ${
                    subtitleSize === 'sm'
                      ? 'text-xs sm:text-sm'
                      : subtitleSize === 'lg'
                        ? 'text-lg sm:text-2xl'
                        : 'text-sm sm:text-lg'
                  }`}
                >
                  {cue.text}
                </p>
              ))}
            </div>
          </div>
        )}

        {/* In-Player Feedback Toast */}
        {toastMsg && (
          <div className="pointer-events-none absolute top-20 left-1/2 z-40 -translate-x-1/2 rounded-full border border-white/15 bg-black/80 px-4 py-1.5 text-xs font-medium text-white shadow-xl backdrop-blur-md">
            {toastMsg}
          </div>
        )}

        {/* Screen Lock Floating Unlock Button */}
        {screenLocked && lockHintVisible && (
          <button
            type="button"
            data-hud-interactive="true"
            onClick={() => {
              setScreenLocked(false);
              setLockHintVisible(false);
              setHudVisible(true);
              showPlayerToast('Screen unlocked');
            }}
            aria-label="Unlock video controls"
            className="absolute bottom-7 left-5 z-40 flex items-center gap-2 rounded-full border border-white/25 bg-black/75 px-4 py-2.5 text-xs font-semibold text-white shadow-xl backdrop-blur-md hover:bg-black/90"
          >
            <Lock className="h-4 w-4 text-sky-400" />
            <span>Tap to Unlock</span>
          </button>
        )}

        {/* Full MX-Style Player Controls HUD */}
        {!screenLocked && hudVisible && (
          <>
            {/* Top Bar + Floating Quick Pills */}
            <div
              data-hud-interactive="true"
              className="absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-black/85 via-black/45 to-transparent px-3 pt-3 pb-6 sm:px-5"
            >
              {/* Primary Top Header Row */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close video player"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white hover:bg-white/15"
                  >
                    <ArrowLeft className="h-5 w-5" />
                  </button>
                  <p className="truncate text-sm font-semibold tracking-tight text-white sm:text-base">
                    {displayTitle}
                  </p>
                  {(videoDims.w > 0 && videoDims.h > 0) || activeCodecInfo ? (
                    <span className="shrink-0 rounded-md border border-white/20 bg-black/50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-sky-300">
                      {videoDims.w > 0 && videoDims.h > 0
                        ? Math.max(videoDims.w, videoDims.h) >= 3800 || Math.min(videoDims.w, videoDims.h) >= 2100
                          ? '4K'
                          : Math.max(videoDims.w, videoDims.h) >= 2500
                            ? '2K'
                            : `${Math.min(videoDims.w, videoDims.h)}p`
                        : 'VIDEO'}
                      {activeCodecInfo
                        ? ` · ${activeCodecInfo.label.split(' ')[0]}`
                        : hwAccelStatus?.hardwareAccelerated && decoderMode !== 'SW'
                          ? ' · HW'
                          : ''}
                    </span>
                  ) : null}
                </div>

                <div className="flex shrink-0 items-center gap-1 sm:gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCast()}
                    aria-label="Cast video"
                    title="Cast / Screen Mirror"
                    className="flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15"
                  >
                    <Cast className="h-5 w-5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveSheet('audio')}
                    aria-label="Audio & Equalizer"
                    title="Audio Track & Equalizer"
                    className="flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15"
                  >
                    <Music className="h-5 w-5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveSheet('subtitles')}
                    aria-label="Subtitles & upload subtitle file"
                    title="Subtitles (.srt, .vtt, .ass)"
                    className={`relative flex h-10 w-10 items-center justify-center rounded-full transition-colors ${
                      activeSubtitleTrack
                        ? 'bg-sky-500/25 text-sky-300'
                        : 'text-white hover:bg-white/15'
                    }`}
                  >
                    <Captions className="h-5 w-5" />
                    {activeSubtitleTrack && (
                      <span className="absolute top-2 right-2 h-1.5 w-1.5 rounded-full bg-sky-400" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleCycleDecoder}
                    aria-label={`Decoder mode ${decoderMode}`}
                    title="Switch Decoder (HW / HW+ / SW)"
                    className="flex h-9 min-w-[40px] items-center justify-center rounded-lg px-2 font-mono text-xs font-bold tracking-wider text-white hover:bg-white/15"
                  >
                    {decoderMode}
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveSheet('menu')}
                    aria-label="More video options"
                    title="More Options"
                    className="flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15"
                  >
                    <MoreVertical className="h-5 w-5" />
                  </button>
                </div>
              </div>

              {/* Floating Circular Quick Tools Row (Matching Screenshot Layout) */}
              <div className="mt-2.5 flex items-center gap-2.5 overflow-x-auto no-scrollbar px-1">
                <button
                  type="button"
                  onClick={() => setActiveSheet('audio')}
                  aria-label="Equalizer & Sound Adjustments"
                  title="Equalizer & Display"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md hover:bg-white/20"
                >
                  <SlidersHorizontal className="h-4.5 w-4.5" />
                </button>

                <button
                  type="button"
                  onClick={() => setActiveSheet('speed')}
                  aria-label={`Playback speed ${speed}x`}
                  title="Playback Speed (tap to pick)"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/55 font-mono text-xs font-bold text-white backdrop-blur-md hover:bg-white/20"
                >
                  {speed}X
                </button>

                <button
                  type="button"
                  onClick={handleCaptureScreenshot}
                  aria-label="Capture video screenshot"
                  title="Screenshot Frame"
                  className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md hover:bg-white/20"
                >
                  <Camera className="h-4.5 w-4.5" />
                  <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-rose-500" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setBackgroundAudioMode(true);
                    showPlayerToast('Playing audio in background');
                  }}
                  aria-label="Play audio in background"
                  title="Background / Audio-Only Play"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md hover:bg-white/20"
                >
                  <Headphones className="h-4.5 w-4.5" />
                </button>

                <button
                  type="button"
                  onClick={() => void handleToggleRotation()}
                  aria-label="Rotate screen orientation"
                  title={`Rotate (${rotationMode})`}
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full backdrop-blur-md transition-colors ${
                    rotationMode !== 'auto'
                      ? 'bg-sky-500/35 text-sky-300'
                      : 'bg-black/55 text-white hover:bg-white/20'
                  }`}
                >
                  <RotateCw className="h-4.5 w-4.5" />
                </button>

                {quickToolsExpanded && (
                  <>
                    <button
                      type="button"
                      onClick={() => setActiveSheet('subtitles')}
                      aria-label="Upload or choose subtitles"
                      title="Upload Subtitles (.srt, .vtt, .ass)"
                      className={`flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold backdrop-blur-md transition-colors ${
                        activeSubtitleTrack
                          ? 'bg-sky-500/30 text-sky-200 border border-sky-400/40'
                          : 'bg-black/55 text-white hover:bg-white/20'
                      }`}
                    >
                      <Captions className="h-4 w-4" />
                      <span>{activeSubtitleTrack ? 'CC On' : 'Subtitles'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setLoopVideo((l) => {
                          const next = !l;
                          showPlayerToast(next ? 'Loop: On' : 'Loop: Off');
                          return next;
                        });
                      }}
                      aria-label="Toggle loop"
                      title="Loop Video"
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full backdrop-blur-md transition-colors ${
                        loopVideo
                          ? 'bg-sky-500/35 text-sky-300'
                          : 'bg-black/55 text-white hover:bg-white/20'
                      }`}
                    >
                      <Repeat className="h-4 w-4" />
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => setQuickToolsExpanded((v) => !v)}
                  aria-label={quickToolsExpanded ? 'Collapse quick tools' : 'Expand quick tools'}
                  className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md hover:bg-white/20"
                >
                  <ChevronRight
                    className={`h-4 w-4 transition-transform ${
                      quickToolsExpanded ? 'rotate-180' : ''
                    }`}
                  />
                  {!quickToolsExpanded && (
                    <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-rose-500" />
                  )}
                </button>
              </div>
            </div>

            {/* Bottom Scrubber & Transport Controls */}
            <div
              data-hud-interactive="true"
              className="absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-4 pt-8 pb-4 sm:px-6"
            >
              {/* Time + Sky-Blue Scrubber */}
              <div className="flex items-center gap-3">
                <span className="w-12 shrink-0 font-mono text-xs font-medium tabular-nums text-white">
                  {formatDuration(effectiveTime)}
                </span>
                <div className="flex-1">
                  <SteadyScrubber
                    value={Math.min(effectiveTime, effectiveDuration || 1)}
                    min={0}
                    max={effectiveDuration > 0 ? effectiveDuration : 1}
                    step={0.25}
                    ariaLabel="Video progress"
                    accentColor={accentColor}
                    onChange={(nextTime) => {
                      if (videoRef.current) {
                        videoRef.current.currentTime = nextTime;
                      }
                      setCurrentTime(nextTime);
                      scheduleHudAutoHide();
                    }}
                  />
                </div>
                <span className="w-12 shrink-0 text-right font-mono text-xs font-medium tabular-nums text-white">
                  {formatDuration(effectiveDuration)}
                </span>
              </div>

              {/* Bottom Controls: Lock | Prev / Play-Pause / Next | Fit & PiP */}
              <div className="mt-2.5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setScreenLocked(true);
                      setLockHintVisible(true);
                      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
                      hudTimerRef.current = window.setTimeout(() => setLockHintVisible(false), 1800);
                    }}
                    aria-label="Lock screen controls"
                    title="Lock Screen"
                    className="flex h-11 w-11 items-center justify-center rounded-full text-white hover:bg-white/15"
                  >
                    <Unlock className="h-5 w-5" />
                  </button>
                </div>

                <div className="flex items-center gap-5 sm:gap-8">
                  <button
                    type="button"
                    onClick={handlePrevVideo}
                    aria-label={videoPlaylist.length > 1 ? 'Previous video' : 'Rewind 10 seconds'}
                    className="flex h-11 w-11 items-center justify-center rounded-full text-white hover:bg-white/15"
                  >
                    <SkipBack className="h-6 w-6 fill-white" />
                  </button>

                  <button
                    type="button"
                    onClick={togglePlayPause}
                    aria-label={isPlaying ? 'Pause video' : 'Play video'}
                    className="flex h-13 w-13 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 transition-colors"
                  >
                    {isPlaying ? (
                      <Pause className="h-7 w-7 fill-white" />
                    ) : (
                      <Play className="ml-0.5 h-7 w-7 fill-white" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleNextVideo}
                    aria-label={videoPlaylist.length > 1 ? 'Next video' : 'Forward 10 seconds'}
                    className="flex h-11 w-11 items-center justify-center rounded-full text-white hover:bg-white/15"
                  >
                    <SkipForward className="h-6 w-6 fill-white" />
                  </button>
                </div>

                <div className="flex items-center gap-1 sm:gap-2">
                  <button
                    type="button"
                    onClick={handleCycleAspect}
                    aria-label={`Aspect ratio ${aspectMode}`}
                    title={`Screen Fit: ${aspectMode.toUpperCase()}`}
                    className="flex h-11 items-center gap-1 rounded-full px-2.5 text-white hover:bg-white/15"
                  >
                    <Maximize className="h-5 w-5" />
                    <span className="hidden font-mono text-[10px] uppercase sm:inline">
                      {aspectMode}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleTogglePiP()}
                    aria-label="Picture in Picture"
                    title="Picture-in-Picture / Mini Window"
                    className="flex h-11 w-11 items-center justify-center rounded-full text-white hover:bg-white/15"
                  >
                    <PictureInPicture2 className="h-5 w-5" />
                  </button>
                </div>
              </div>
            </div>
          </>
        )}

        {/* Subtitles Management & Upload Sheet */}
        {activeSheet === 'subtitles' && (
          <div
            data-hud-interactive="true"
            className="absolute inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4"
            onClick={() => setActiveSheet(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="steady-scroll max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-zinc-800 bg-[#141418] p-5 text-zinc-100 sm:rounded-2xl"
            >
              <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                <div className="flex items-center gap-2">
                  <Captions className="h-5 w-5 text-sky-400" />
                  <h3 className="font-display text-base font-semibold text-white">Subtitles</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSheet(null)}
                  aria-label="Close subtitles"
                  className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-800 hover:text-white"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="mt-4 space-y-4">
                <button
                  type="button"
                  onClick={() => subtitleInputRef.current?.click()}
                  className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 text-sm font-semibold text-zinc-950 hover:bg-sky-400 transition-colors"
                >
                  <Upload className="h-4 w-4" />
                  <span>Upload Subtitle (.srt, .vtt, .ass, .ssa)</span>
                </button>

                <div className="space-y-1.5">
                  <p className="font-mono text-[11px] uppercase tracking-wider text-zinc-400">
                    Subtitle Tracks
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveSubtitleId(null)}
                    className={`flex min-h-[44px] w-full items-center justify-between rounded-xl border px-3.5 text-sm ${
                      activeSubtitleId === null
                        ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-900'
                    }`}
                  >
                    <span>Off (No subtitles)</span>
                    {activeSubtitleId === null && <Check className="h-4 w-4 text-sky-400" />}
                  </button>

                  {allSubtitles.map((sub) => {
                    const selected = activeSubtitleId === sub.id;
                    const isUploaded = !sub.id.startsWith('dev:');
                    return (
                      <div
                        key={sub.id}
                        className={`flex min-h-[46px] items-center gap-2 rounded-xl border px-3 py-1.5 ${
                          selected
                            ? 'border-sky-500/50 bg-sky-500/15 text-sky-100'
                            : 'border-zinc-800 bg-zinc-950 text-zinc-200'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setActiveSubtitleId(sub.id)}
                          className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">{sub.label}</p>
                            <p className="font-mono text-[10px] uppercase text-zinc-400">
                              {sub.format} · {isUploaded ? 'Uploaded' : 'Device folder'}
                            </p>
                          </div>
                          {selected && <Check className="h-4 w-4 shrink-0 text-sky-400" />}
                        </button>
                        {isUploaded && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteUploadedSubtitle(sub.id)}
                            aria-label={`Delete ${sub.label}`}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Subtitle Timing Sync & Styling */}
                <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-zinc-300">Timing Sync</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSubtitleDelaySec((d) => Number((d - 0.5).toFixed(1)))}
                        className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 font-mono text-xs text-zinc-200 hover:bg-zinc-800"
                      >
                        -0.5s
                      </button>
                      <button
                        type="button"
                        onClick={() => setSubtitleDelaySec(0)}
                        className="min-w-[54px] rounded-lg px-2 py-1 text-center font-mono text-xs text-sky-300"
                      >
                        {subtitleDelaySec >= 0 ? `+${subtitleDelaySec}s` : `${subtitleDelaySec}s`}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSubtitleDelaySec((d) => Number((d + 0.5).toFixed(1)))}
                        className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 font-mono text-xs text-zinc-200 hover:bg-zinc-800"
                      >
                        +0.5s
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-zinc-300">Text Size</span>
                    <div className="flex items-center gap-1">
                      {(['sm', 'md', 'lg'] as const).map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => setSubtitleSize(sz)}
                          className={`rounded-lg px-2.5 py-1 text-xs font-medium uppercase ${
                            subtitleSize === sz
                              ? 'bg-sky-500 text-zinc-950'
                              : 'border border-zinc-800 bg-zinc-900 text-zinc-300'
                          }`}
                        >
                          {sz}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSubtitleElevated((v) => !v)}
                    className="flex w-full items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-200"
                  >
                    <span>Position</span>
                    <span className="font-mono text-sky-300">
                      {subtitleElevated ? 'Elevated' : 'Bottom'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Speed Picker Sheet */}
        {activeSheet === 'speed' && (
          <div
            data-hud-interactive="true"
            className="absolute inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4"
            onClick={() => setActiveSheet(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-t-3xl border border-zinc-800 bg-[#141418] p-5 text-zinc-100 sm:rounded-2xl"
            >
              <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                <h3 className="font-display text-base font-semibold text-white">Playback Speed</h3>
                <button
                  type="button"
                  onClick={() => setActiveSheet(null)}
                  className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-800"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="mt-4 grid grid-cols-4 gap-2">
                {PLAYBACK_SPEEDS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      setSpeed(s);
                      setActiveSheet(null);
                    }}
                    className={`min-h-[44px] rounded-xl font-mono text-xs font-bold transition-colors ${
                      Math.abs(speed - s) < 0.01
                        ? 'bg-sky-500 text-zinc-950'
                        : 'border border-zinc-800 bg-zinc-950 text-zinc-200 hover:bg-zinc-800'
                    }`}
                  >
                    {s}×
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Audio, Boost, Equalizer & Brightness Sheet */}
        {activeSheet === 'audio' && (
          <div
            data-hud-interactive="true"
            className="absolute inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4"
            onClick={() => setActiveSheet(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="steady-scroll max-h-[85dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-3xl border border-zinc-800 bg-[#141418] p-5 text-zinc-100 sm:rounded-2xl"
            >
              <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="h-5 w-5 text-sky-400" />
                  <h3 className="font-display text-base font-semibold text-white">
                    Audio, Equalizer &amp; Display
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSheet(null)}
                  className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-800"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5">
                <div className="flex items-center gap-3">
                  <Sun className="h-4 w-4 shrink-0 text-amber-400" />
                  <SteadyScrubber
                    value={brightness}
                    min={0.15}
                    max={1}
                    step={0.01}
                    ariaLabel="Screen Brightness"
                    accentColor="#fbbf24"
                    onChange={setBrightness}
                  />
                  <span className="w-11 text-right font-mono text-xs text-zinc-300">
                    {Math.round(brightness * 100)}%
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <Volume2 className="h-4 w-4 shrink-0 text-sky-400" />
                  <SteadyScrubber
                    value={volume}
                    min={0}
                    max={1}
                    step={0.01}
                    ariaLabel="Volume"
                    accentColor={accentColor}
                    onChange={(v) => {
                      setMuted(v === 0);
                      setVolume(v);
                    }}
                  />
                  <span className="w-11 text-right font-mono text-xs text-zinc-300">
                    {Math.round(volume * 100)}%
                  </span>
                </div>

                {decoderMode === 'HW+' && (
                  <div className="flex items-center gap-3">
                    <span className="shrink-0 font-mono text-[10px] font-bold text-emerald-400">
                      BOOST
                    </span>
                    <SteadyScrubber
                      value={audioBoost}
                      min={1}
                      max={2}
                      step={0.05}
                      ariaLabel="HW+ Volume Boost"
                      accentColor="#34d399"
                      onChange={setAudioBoost}
                    />
                    <span className="w-11 text-right font-mono text-xs text-emerald-300">
                      {Math.round(audioBoost * 100)}%
                    </span>
                  </div>
                )}
              </div>

              <div>
                <p className="mb-2 font-mono text-[11px] uppercase tracking-wider text-zinc-400">
                  Equalizer Presets
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {(Object.keys(EQ_PRESETS) as EqPresetId[]).map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setEqPreset(id)}
                      className={`min-h-[42px] rounded-xl border px-3 text-xs font-medium ${
                        eqPreset === id
                          ? 'border-sky-500/60 bg-sky-500/20 text-sky-200'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-900'
                      }`}
                    >
                      {EQ_PRESETS[id].label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="mb-2 font-mono text-[11px] uppercase tracking-wider text-zinc-400">
                  Decoder Mode
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {(['HW', 'HW+', 'SW'] as DecoderMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => applyDecoderModeChange(mode)}
                      className={`min-h-[42px] rounded-xl border font-mono text-xs font-bold ${
                        decoderMode === mode
                          ? 'border-sky-500/60 bg-sky-500/20 text-sky-200'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-900'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
                {hwAccelStatus && (
                  <p className="mt-2 font-mono text-[10px] text-zinc-400">
                    Surface HW Accel:{' '}
                    <span className={hwAccelStatus.hardwareAccelerated ? 'text-emerald-300' : 'text-amber-300'}>
                      {hwAccelStatus.hardwareAccelerated ? 'Active' : 'Standard'}
                    </span>
                    {hwAccelStatus.supports4kHardwareDecoding ? ' · 4K HW Decoder Ready' : ''}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 3-Dot More Options Menu */}
        {activeSheet === 'menu' && (
          <div
            data-hud-interactive="true"
            className="absolute inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4"
            onClick={() => setActiveSheet(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="steady-scroll max-h-[85dvh] w-full max-w-sm space-y-1.5 overflow-y-auto rounded-t-3xl border border-zinc-800 bg-[#141418] p-4 text-zinc-100 sm:rounded-2xl"
            >
              <div className="mb-2 flex items-center justify-between border-b border-zinc-800 pb-2.5 px-1">
                <p className="truncate text-sm font-semibold text-white">{displayTitle}</p>
                <button
                  type="button"
                  onClick={() => setActiveSheet(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setActiveSheet('subtitles')}
                className="flex min-h-[46px] w-full items-center justify-between rounded-xl px-3 text-sm hover:bg-zinc-800"
              >
                <span className="flex items-center gap-3">
                  <Captions className="h-4 w-4 text-sky-400" />
                  <span>Subtitles &amp; Upload (.srt / .vtt / .ass)</span>
                </span>
                <span className="font-mono text-xs text-sky-300">
                  {activeSubtitleTrack ? 'On' : 'Off'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveSheet('audio')}
                className="flex min-h-[46px] w-full items-center justify-between rounded-xl px-3 text-sm hover:bg-zinc-800"
              >
                <span className="flex items-center gap-3">
                  <SlidersHorizontal className="h-4 w-4 text-amber-400" />
                  <span>Equalizer &amp; Volume Boost</span>
                </span>
                <span className="font-mono text-xs text-zinc-400">{EQ_PRESETS[eqPreset].label}</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveSheet('speed')}
                className="flex min-h-[46px] w-full items-center justify-between rounded-xl px-3 text-sm hover:bg-zinc-800"
              >
                <span className="flex items-center gap-3">
                  <Play className="h-4 w-4 text-emerald-400" />
                  <span>Playback Speed</span>
                </span>
                <span className="font-mono text-xs text-zinc-400">{speed}×</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setLoopVideo((l) => !l);
                  setActiveSheet(null);
                }}
                className="flex min-h-[46px] w-full items-center justify-between rounded-xl px-3 text-sm hover:bg-zinc-800"
              >
                <span className="flex items-center gap-3">
                  <Repeat className="h-4 w-4 text-violet-400" />
                  <span>Loop Playback</span>
                </span>
                <span className="font-mono text-xs text-zinc-400">{loopVideo ? 'On' : 'Off'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveSheet(null);
                  handleCaptureScreenshot();
                }}
                className="flex min-h-[46px] w-full items-center gap-3 rounded-xl px-3 text-sm hover:bg-zinc-800"
              >
                <Camera className="h-4 w-4 text-rose-400" />
                <span>Capture Frame Screenshot</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveSheet(null);
                  setBackgroundAudioMode(true);
                }}
                className="flex min-h-[46px] w-full items-center gap-3 rounded-xl px-3 text-sm hover:bg-zinc-800"
              >
                <Headphones className="h-4 w-4 text-sky-400" />
                <span>Background Audio-Only Play</span>
              </button>

              {entry.nativePath && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveSheet(null);
                    void openNativeVideoExternal(entry.nativePath!);
                  }}
                  className="flex min-h-[46px] w-full items-center gap-3 rounded-xl px-3 text-sm hover:bg-zinc-800"
                >
                  <ExternalLink className="h-4 w-4 text-sky-400" />
                  <span>Open in System Video Player</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setActiveSheet('info')}
                className="flex min-h-[46px] w-full items-center gap-3 rounded-xl px-3 text-sm hover:bg-zinc-800"
              >
                <Smartphone className="h-4 w-4 text-zinc-400" />
                <span>Video File Details</span>
              </button>
            </div>
          </div>
        )}

        {/* Video Info Sheet */}
        {activeSheet === 'info' && (
          <div
            data-hud-interactive="true"
            className="absolute inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4"
            onClick={() => setActiveSheet(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="steady-scroll max-h-[85dvh] w-full max-w-sm space-y-3 overflow-y-auto rounded-t-3xl border border-zinc-800 bg-[#141418] p-5 text-zinc-100 sm:rounded-2xl"
            >
              <div className="flex items-center justify-between border-b border-zinc-800 pb-2.5">
                <h3 className="font-display text-base font-semibold text-white">File Info</h3>
                <button
                  type="button"
                  onClick={() => setActiveSheet(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-2 text-xs">
                <p className="text-zinc-400">
                  Name: <span className="text-zinc-100">{entry.name}</span>
                </p>
                <p className="text-zinc-400">
                  Folder:{' '}
                  <span className="text-zinc-100">{entry.folderPath || 'Internal Storage'}</span>
                </p>
                <p className="text-zinc-400">
                  Size: <span className="font-mono text-zinc-100">{formatBytes(entry.size)}</span>
                </p>
                <p className="text-zinc-400">
                  Duration:{' '}
                  <span className="font-mono text-zinc-100">
                    {formatDuration(effectiveDuration)}
                  </span>
                </p>
                <p className="text-zinc-400">
                  Resolution:{' '}
                  <span className="font-mono text-zinc-100">
                    {videoRef.current?.videoWidth || videoDims.w || 0} ×{' '}
                    {videoRef.current?.videoHeight || videoDims.h || 0}
                  </span>
                </p>
                <p className="text-zinc-400">
                  Hardware Surface:{' '}
                  <span
                    className={`font-mono ${
                      hwAccelStatus?.hardwareAccelerated && decoderMode !== 'SW'
                        ? 'text-emerald-300'
                        : 'text-zinc-200'
                    }`}
                  >
                    {decoderMode === 'SW' || activeCodecInfo
                      ? activeCodecInfo?.pipeline === 'SW-Remux'
                        ? 'Universal Remux Engine'
                        : 'Universal Software Decoder (FFmpeg)'
                      : hwAccelStatus?.hardwareAccelerated
                        ? 'Hardware Accelerated'
                        : 'Standard Compositing'}
                  </span>
                </p>
                {activeCodecInfo && (
                  <p className="text-zinc-400">
                    Active Video Codec:{' '}
                    <span className="font-mono text-sky-300">{activeCodecInfo.label}</span>
                  </p>
                )}
                <p className="text-zinc-400">
                  Media Controller:{' '}
                  <span className="font-mono text-sky-300">
                    {mediaControllerStatus?.preferHardwareDecoder !== false && decoderMode !== 'SW'
                      ? 'High-Res HW Decoder Priority'
                      : 'Software Fallback'}
                  </span>
                </p>
                {(mediaControllerStatus?.preferred4kDecoder || hwAccelStatus?.preferredDecoder) && (
                  <p className="text-zinc-400">
                    4K HW Decoder:{' '}
                    <span className="font-mono text-zinc-200">
                      {mediaControllerStatus?.preferred4kDecoder || hwAccelStatus?.preferredDecoder}
                    </span>
                  </p>
                )}
                <div className="mt-3 space-y-2 border-t border-zinc-800 pt-3">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    Supported Video Codecs
                  </p>
                  {UNIVERSAL_CODEC_FAMILIES.map((group) => (
                    <div key={group.title} className="space-y-0.5">
                      <p className="text-[11px] font-semibold text-zinc-200">{group.title}</p>
                      <p className="text-[11px] leading-relaxed text-zinc-400">
                        {group.codecs.join(', ')}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Hidden Subtitle File Picker */}
        <input
          ref={subtitleInputRef}
          type="file"
          multiple
          accept=".srt,.vtt,.ass,.ssa,text/vtt,application/x-subrip,text/plain"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              void handleUploadSubtitles(e.target.files);
            }
            e.target.value = '';
          }}
        />
      </div>

      {/* Floating Background Audio-Only Mini Bar when minimized */}
      {backgroundAudioMode && (
        <div
          role="region"
          aria-label="Video playing in background audio mode"
          className="fixed bottom-16 right-4 left-4 z-50 mx-auto flex max-w-md items-center gap-3 rounded-2xl border bg-[#12141a]/95 px-3.5 py-2.5 text-white shadow-2xl backdrop-blur-md"
          style={{ borderColor: accentColor }}
        >
          <button
            type="button"
            onClick={() => setBackgroundAudioMode(false)}
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
          >
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
              style={{ backgroundColor: 'rgba(255,255,255,0.08)', color: accentColor }}
            >
              <Headphones className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-white">{displayTitle}</p>
              <p className="font-mono text-[10px]" style={{ color: accentColor }}>
                Background Audio · {formatDuration(effectiveTime)} / {formatDuration(effectiveDuration)}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={togglePlayPause}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-zinc-950"
            style={{ backgroundColor: accentColor }}
          >
            {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={() => setBackgroundAudioMode(false)}
            aria-label="Restore video screen"
            title="Restore Video"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-zinc-700 text-zinc-200 hover:bg-zinc-800"
          >
            <Minimize2 className="h-4 w-4 rotate-180" />
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close background video"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </>
  );
};
