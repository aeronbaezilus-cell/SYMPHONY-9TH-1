import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FileCode2,
  FileText,
  FolderOpen,
  HardDrive,
  Lock,
  Maximize2,
  Monitor,
  Music,
  Pause,
  Play,
  Repeat,
  ShieldCheck,
  Shuffle,
  SkipBack,
  SkipForward,
  Smartphone,
  Volume2,
  Wallpaper,
} from 'lucide-react';
import {
  AiVoiceReaderProfile,
  AmbientAudioConfig,
  AudioEngineSettings,
  AudiobookBookmark,
  DeviceFileEntry,
  GestureLockSettings,
  MainWorkspace,
  PdfDocState,
  PdfThemeId,
  PermissionState,
  SavedLinkItem,
  TrackMetadata,
  UserPlaylist,
  WallpaperConfig,
  WallpaperItem,
} from './types';
import {
  CURRENT_META_PARSER_VERSION,
  DEFAULT_AMBIENT_AUDIO_CONFIG,
  DEFAULT_PERMISSIONS,
  DEFAULT_WALLPAPER_CONFIG,
  StoredTrackRecord,
  clearAllUploadedLibraryData,
  deleteFallbackFile,
  deletePdfState,
  deletePlaylist as dbDeletePlaylist,
  deleteTrackRecord,
  deleteUniverseImage,
  deleteWallpaper as dbDeleteWallpaper,
  exportLibraryBackup,
  importLibraryBackup,
  loadActivePdfTheme,
  loadActiveVoiceReaderId,
  loadAllTrackRecords,
  loadAmbientAudioConfig,
  loadCachedLibrarySnapshot,
  loadCustomVoiceReaders,
  loadFallbackFiles,
  loadGestureLockSettings,
  loadPdfStates,
  loadPermissions,
  loadPlaylists,
  loadRootDirectoryHandle,
  loadSavedLinks,
  loadTtsServerUrl,
  loadUniverseImages,
  loadWallpaperConfig,
  loadWallpapers,
  requestPersistentStorage,
  saveActivePdfTheme,
  saveActiveVoiceReaderId,
  saveAmbientAudioConfig,
  saveCachedLibrarySnapshot,
  saveCustomVoiceReaders,
  saveTtsServerUrl,
  saveFallbackFilesBatch,
  saveGestureLockSettings,
  savePdfState,
  savePermissions,
  savePlaylist,
  saveRootDirectoryHandle,
  saveSavedLinks,
  saveTrackRecord,
  saveUniverseImage,
  saveWallpaper,
  saveWallpaperConfig,
  trackMetadataFromRecord,
  updateFallbackFileData,
} from './lib/storage';
import {
  DEFAULT_GESTURE_LOCK_SETTINGS,
  hashGesturePattern,
  isEntryInLockedFolder,
  normalizeFolderPath,
} from './lib/gestureSecurity';
import { DEFAULT_AI_VOICE_READERS } from './lib/voiceReaders';
import {
  categorizeFile,
  createSubfolderInHandle,
  deleteEntryFromHandle,
  fallbackRecordsToEntries,
  fileListToEntriesAsync,
  findFolderCoverEntry,
  formatDuration,
  getExtension,
  materializeFileBlob,
  observeDirectoryHandle,
  probeAudioDuration,
  queryDirectoryPermissionState,
  renameEntryInHandle,
  resolveEntryFile,
  scanDirectoryHandle,
  verifyDirectoryPermission,
  writeBytesToFileHandle,
  writeUploadedFilesToDirectory,
} from './lib/fileSystem';
import {
  checkNativeStoragePermissions,
  createNativeFolder,
  dataUrlToBlob,
  deleteNativeFile,
  getNativeAudioMetadata,
  getNativeVideoMetadata,
  isNativeAndroidStorageAvailable,
  renameNativeFile,
  requestNativeOverlayPermission,
  requestNativeStorageAccess,
  requestVideoHardwareAcceleration,
  saveNativeDownloadFile,
  scanNativeInternalStorage,
  writeNativeAudioFilePreservingDate,
} from './lib/nativeStorage';
import { extractVideoThumbnailAndMeta } from './lib/videoThumbnail';
import {
  getCachedUniversalAudio,
  isMidiExtension,
  isTrackerModuleExtension,
  prepareUniversalAudioPlayback,
  probeUniversalAudioMetaAndTags,
  shouldPreferUniversalAudioDecode,
} from './lib/universalAudioEngine';
import {
  loadAudioEngineSettings,
  resumeAudioDspIfAttached,
  saveAudioEngineSettings,
  syncAudioDsp,
} from './lib/audioDsp';
import {
  buildUpdatedAudioFileBuffer,
  parseAudioFileTags,
  prepareCoverBytesForEmbedding,
} from './lib/id3';
import { compareFolderPaths, compareNatural } from './lib/sorting';
import { DEFAULT_PDF_THEME, PDF_THEME_PRESETS, generatePdfThumbnail } from './lib/pdfEngine';
import { WallpaperPalette, extractWallpaperPalette } from './lib/artworkPalette';
import { WallpaperLayer } from './components/WallpaperLayer';
import { PermissionsSheet } from './components/PermissionsSheet';
import { AudioWorkspace } from './components/AudioWorkspace';
import { PdfWorkspace } from './components/PdfWorkspace';
import { PdfReaderModal } from './components/PdfReaderModal';
import { FilesWorkspace } from './components/FilesWorkspace';
import { WallpaperStudio } from './components/WallpaperStudio';
import { ArtworkEditorModal, ArtworkSaveResult } from './components/ArtworkEditorModal';
import { GestureLockModal, GestureLockModalMode } from './components/GestureLockModal';
import { GestureSecurityModal } from './components/GestureSecurityModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SteadyScrubber } from './components/SteadyScrubber';
import { useDeviceDimension } from './hooks/useDeviceDimension';
import {
  blobToLockScreenDataUrl,
  clearAndroidMediaNotification,
  configureNativeMediaController,
  getCachedLockScreenArtworkDataUrl,
  getNativeSystemVolume,
  setNativeAudioFocusConfig,
  setNativeFloatingOverlay,
  subscribeNativeMediaActions,
  subscribeNativeSystemVolume,
  syncAndroidMediaNotification,
  updateAndroidMediaPosition,
} from './lib/mediaNotification';

export default function App() {
  const {
    layoutMode,
    setLayoutMode,
    dimension: deviceDimension,
    isPcDimension,
  } = useDeviceDimension();
  const [workspace, setWorkspace] = useState<MainWorkspace>(() => {
    try {
      const saved = localStorage.getItem('symphony_active_workspace_v1') as MainWorkspace | null;
      if (saved === 'audio' || saved === 'pdf' || saved === 'files' || saved === 'wallpapers') {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'audio';
  });
  const [entries, setEntries] = useState<DeviceFileEntry[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [rootHandle, setRootHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [libraryHydrating, setLibraryHydrating] = useState(true);

  const [permissions, setPermissions] = useState<PermissionState>(DEFAULT_PERMISSIONS);
  const [permissionsOpen, setPermissionsOpen] = useState(false);

  // Audio metadata, playlists, and cover URL cache
  const [trackRecords, setTrackRecords] = useState<Record<string, StoredTrackRecord>>({});
  const [coverUrls, setCoverUrls] = useState<Record<string, string>>({});
  const [playlists, setPlaylists] = useState<UserPlaylist[]>([]);
  const playlistsHydratedRef = useRef(false);

  // Audio player state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const currentObjectUrlRef = useRef<string | null>(null);
  const playSeqRef = useRef(0);
  const universalAudioAbortRef = useRef<AbortController | null>(null);
  const universalAudioAttemptedRef = useRef<Set<string>>(new Set());
  const [queueIds, setQueueIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('symphony_queue_ids_v1');
      const parsed = raw ? (JSON.parse(raw) as unknown) : null;
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const [currentTrackId, setCurrentTrackId] = useState<string | null>(null);
  const restoredTrackIdRef = useRef<string | null>(
    (() => {
      try {
        return localStorage.getItem('symphony_last_track_id_v1');
      } catch {
        return null;
      }
    })()
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [shuffle, setShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'off' | 'all' | 'one'>('off');
  const [volume, setVolume] = useState(0.95);
  const volumeRef = useRef(0.95);
  volumeRef.current = volume;
  const [audiobookSpeed, setAudiobookSpeed] = useState<number>(() => {
    try {
      const saved = parseFloat(localStorage.getItem('symphony_audiobook_speed_v1') || '1');
      return Number.isFinite(saved) && saved >= 0.5 && saved <= 3 ? saved : 1;
    } catch {
      return 1;
    }
  });
  const audiobookSpeedRef = useRef(1);
  audiobookSpeedRef.current = audiobookSpeed;

  // Audio Engine Settings (Play speed/pitch, Focus, Gapless, Fade-in/out, Decoder, Equalizer, Mute guards)
  const [audioSettings, setAudioSettings] = useState<AudioEngineSettings>(() =>
    loadAudioEngineSettings()
  );
  const audioSettingsRef = useRef<AudioEngineSettings>(audioSettings);
  audioSettingsRef.current = audioSettings;
  const nativeSystemMutedRef = useRef(false);
  const focusDuckRef = useRef(false);
  const pausedByMuteRef = useRef(false);
  const pausedByFocusRef = useRef(false);
  const fadeRafRef = useRef<number | null>(null);
  const fadingOutRef = useRef(false);
  const gaplessPreloadRef = useRef<{
    trackId: string;
    srcUrl: string;
    isObjectUrl: boolean;
  } | null>(null);
  const gaplessPreloadingIdRef = useRef<string | null>(null);
  const gaplessTriggeredIdRef = useRef<string | null>(null);

  // Concurrent Background Ambience Song Engine (mixes underneath audiobooks or any audio)
  const ambientAudioRef = useRef<HTMLAudioElement | null>(null);
  const ambientObjectUrlRef = useRef<string | null>(null);
  const ambientLoadedTrackIdRef = useRef<string | null>(null);
  const [ambientAudioConfig, setAmbientAudioConfig] = useState<AmbientAudioConfig>(() =>
    loadAmbientAudioConfig()
  );
  const ambientAudioConfigRef = useRef<AmbientAudioConfig>(DEFAULT_AMBIENT_AUDIO_CONFIG);
  ambientAudioConfigRef.current = ambientAudioConfig;
  const [isAmbientPlaying, setIsAmbientPlaying] = useState(false);

  const trackRecordsRef = useRef<Record<string, StoredTrackRecord>>({});
  trackRecordsRef.current = trackRecords;
  const audioEntriesRef = useRef<DeviceFileEntry[]>([]);
  const pendingSeekRef = useRef<number | null>(null);
  const lastProgressSavedAtRef = useRef<number>(0);
  const preservedOriginalDatesRef = useRef<Record<string, number>>({});
  const pendingNativeScanRef = useRef(false);
  const pendingOverlayRequestRef = useRef(false);
  const [nativeStorageConnected, setNativeStorageConnected] = useState(false);
  const [metaRescanTick, setMetaRescanTick] = useState(0);

  // Artwork Editor state
  const [artworkEntry, setArtworkEntry] = useState<DeviceFileEntry | null>(null);
  const [assignImageEntry, setAssignImageEntry] = useState<DeviceFileEntry | null>(null);

  // Wallpapers state
  const [wallpapers, setWallpapers] = useState<WallpaperItem[]>([]);
  const [wallpaperConfig, setWallpaperConfig] = useState<WallpaperConfig>(DEFAULT_WALLPAPER_CONFIG);
  const [wallpaperPalette, setWallpaperPalette] = useState<WallpaperPalette | null>(null);

  // PDF & Universe Theme state
  const [pdfStates, setPdfStates] = useState<Record<string, PdfDocState>>({});
  const pdfStatesRef = useRef<Record<string, PdfDocState>>({});
  pdfStatesRef.current = pdfStates;
  const [activePdfTheme, setActivePdfTheme] = useState<PdfThemeId>(DEFAULT_PDF_THEME);
  const [universeImages, setUniverseImages] = useState<Record<string, string>>({});
  const [generatingThemeId, setGeneratingThemeId] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [openPdfEntry, setOpenPdfEntry] = useState<DeviceFileEntry | null>(null);
  const [savedLinks, setSavedLinks] = useState<SavedLinkItem[]>([]);
  const [customVoiceReaders, setCustomVoiceReaders] = useState<AiVoiceReaderProfile[]>([]);
  const [activeVoiceReaderId, setActiveVoiceReaderId] = useState<string>('builtin:kore-audiobook');
  const [ttsServerUrl, setTtsServerUrl] = useState<string>('');
  const [pdfSoundEnabled, setPdfSoundEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('kurodeck_pdf_sound') !== '0';
    } catch {
      return true;
    }
  });

  const allVoiceReaders = useMemo(
    () => [...customVoiceReaders, ...DEFAULT_AI_VOICE_READERS],
    [customVoiceReaders]
  );

  // Sleep Timer state (runs across workspaces so audio pauses even if browsing PDFs/Files)
  const [sleepTimerEndsAt, setSleepTimerEndsAt] = useState<number | null>(null);
  const [sleepTimerRemainingSec, setSleepTimerRemainingSec] = useState<number | null>(null);

  // Gesture Lock & Sensitive Folders Security state
  const [gestureLockSettings, setGestureLockSettings] = useState<GestureLockSettings>(
    DEFAULT_GESTURE_LOCK_SETTINGS
  );
  const [gestureSecurityOpen, setGestureSecurityOpen] = useState(false);
  const [securityUnlockedUntil, setSecurityUnlockedUntil] = useState<number | null>(null);
  const [securityNowMs, setSecurityNowMs] = useState<number>(() => Date.now());
  const [gesturePrompt, setGesturePrompt] = useState<{
    open: boolean;
    mode: GestureLockModalMode;
    title?: string;
    subtitle?: string;
    onVerified?: () => void;
    onPatternDone?: (pattern: number[]) => void;
  }>({ open: false, mode: 'unlock' });

  const isGestureLockActive = Boolean(
    gestureLockSettings.enabled && gestureLockSettings.patternHash
  );
  const isSecurityUnlocked =
    !isGestureLockActive ||
    (securityUnlockedUntil !== null && securityUnlockedUntil > securityNowMs);

  // THE RECONING OF ALL THINGS — real-time storage reconciliation telemetry & live refs
  const [reconciledDeletionsCount, setReconciledDeletionsCount] = useState(0);
  const [nativeObserverActive, setNativeObserverActive] = useState(false);
  const entriesRef = useRef<DeviceFileEntry[]>([]);
  entriesRef.current = entries;
  const currentTrackIdRef = useRef<string | null>(null);
  currentTrackIdRef.current = currentTrackId;
  const openPdfEntryRef = useRef<DeviceFileEntry | null>(null);
  openPdfEntryRef.current = openPdfEntry;
  const artworkEntryRef = useRef<DeviceFileEntry | null>(null);
  artworkEntryRef.current = artworkEntry;
  const assignImageEntryRef = useRef<DeviceFileEntry | null>(null);
  assignImageEntryRef.current = assignImageEntry;
  const lastScannedHandleRef = useRef<FileSystemDirectoryHandle | null>(null);
  const syncInFlightRef = useRef(false);

  // Toast feedback (non-blocking)
  const [toast, setToast] = useState<string | null>(null);
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 2800);
  }, []);

  useEffect(() => {
    if (!sleepTimerEndsAt) {
      setSleepTimerRemainingSec(null);
      return;
    }
    const tick = () => {
      const diffSec = Math.ceil((sleepTimerEndsAt - Date.now()) / 1000);
      if (diffSec <= 0) {
        setSleepTimerEndsAt(null);
        setSleepTimerRemainingSec(null);
        if (audioRef.current && !audioRef.current.paused) {
          audioRef.current.pause();
        }
        if (ambientAudioRef.current && !ambientAudioRef.current.paused) {
          ambientAudioRef.current.pause();
        }
        if (ambientAudioConfigRef.current.playMode === 'always' && ambientAudioConfigRef.current.enabled) {
          const stopped = { ...ambientAudioConfigRef.current, enabled: false };
          setAmbientAudioConfig(stopped);
          saveAmbientAudioConfig(stopped);
        }
        setIsPlaying(false);
        showToast('Sleep timer ended — playback paused');
        return;
      }
      setSleepTimerRemainingSec(diffSec);
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [sleepTimerEndsAt, showToast]);

  const handleStartSleepTimer = useCallback(
    (minutes: number) => {
      const safeMins = Math.max(1, Math.min(480, Math.round(minutes)));
      setSleepTimerEndsAt(Date.now() + safeMins * 60 * 1000);
      setSleepTimerRemainingSec(safeMins * 60);
      showToast(`Sleep timer set for ${safeMins} min`);
    },
    [showToast]
  );

  const handleExtendSleepTimer = useCallback(
    (extraMinutes: number) => {
      setSleepTimerEndsAt((prev) => {
        const base = prev && prev > Date.now() ? prev : Date.now();
        return base + extraMinutes * 60 * 1000;
      });
      showToast(`Added +${extraMinutes} min to sleep timer`);
    },
    [showToast]
  );

  const handleCancelSleepTimer = useCallback(() => {
    setSleepTimerEndsAt(null);
    setSleepTimerRemainingSec(null);
    showToast('Sleep timer cancelled');
  }, [showToast]);

  // Auto-lock countdown & tab-hide re-lock for Gesture Security
  useEffect(() => {
    if (!isGestureLockActive || securityUnlockedUntil === null) return;
    const interval = setInterval(() => {
      const now = Date.now();
      setSecurityNowMs(now);
      if (now >= securityUnlockedUntil) {
        setSecurityUnlockedUntil(null);
      }
    }, 5000);
    return () => clearInterval(interval);
  }, [isGestureLockActive, securityUnlockedUntil]);

  useEffect(() => {
    if (!isGestureLockActive) return;
    const onVisChange = () => {
      if (document.visibilityState === 'hidden' && gestureLockSettings.autoLockMinutes === 0) {
        setSecurityUnlockedUntil(null);
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    return () => document.removeEventListener('visibilitychange', onVisChange);
  }, [isGestureLockActive, gestureLockSettings.autoLockMinutes]);

  const markSecurityUnlocked = useCallback(
    (minsOverride?: number) => {
      const mins =
        minsOverride !== undefined ? minsOverride : gestureLockSettings.autoLockMinutes;
      const durationMs = mins > 0 ? mins * 60 * 1000 : 2 * 60 * 1000;
      const now = Date.now();
      setSecurityNowMs(now);
      setSecurityUnlockedUntil(now + durationMs);
    },
    [gestureLockSettings.autoLockMinutes]
  );

  const lockSecurityNow = useCallback(() => {
    const activePdf = openPdfEntryRef.current;
    if (activePdf) {
      const now = Date.now();
      setPdfStates((prev) => {
        const curr = prev[activePdf.id];
        if (!curr) return prev;
        const merged = { ...curr, lastLeftAt: now };
        void savePdfState(merged);
        return { ...prev, [activePdf.id]: merged };
      });
    }
    setSecurityUnlockedUntil(null);
    setOpenPdfEntry(null);
    showToast('Gesture vault locked');
  }, [showToast]);

  const updateGestureSettings = useCallback((next: GestureLockSettings) => {
    setGestureLockSettings(next);
    void saveGestureLockSettings(next);
  }, []);

  const requestSecurityUnlock = useCallback(
    (
      title: string,
      subtitle: string,
      onVerified: () => void,
      mode: GestureLockModalMode = 'unlock'
    ) => {
      setGesturePrompt({
        open: true,
        mode,
        title,
        subtitle,
        onVerified,
      });
    },
    []
  );

  const openPatternSetupModal = useCallback(
    (mode: 'setup' | 'change', afterSaved?: () => void) => {
      setGesturePrompt({
        open: true,
        mode,
        title: mode === 'setup' ? 'Create Finger Gesture' : 'Change Finger Gesture',
        subtitle: 'Draw a pattern connecting at least 4 dots',
        onPatternDone: async (pattern) => {
          const { hash, salt } = await hashGesturePattern(pattern);
          setGestureLockSettings((prev) => {
            const next: GestureLockSettings = {
              ...prev,
              enabled: true,
              patternHash: hash,
              patternSalt: salt,
              patternLength: pattern.length,
            };
            void saveGestureLockSettings(next);
            return next;
          });
          markSecurityUnlocked(Math.max(1, gestureLockSettings.autoLockMinutes));
          setGesturePrompt({ open: false, mode: 'unlock' });
          showToast('Finger gesture lock saved');
          afterSaved?.();
        },
      });
    },
    [gestureLockSettings.autoLockMinutes, markSecurityUnlocked, showToast]
  );

  const handleOpenGestureSecurity = useCallback(() => {
    if (isGestureLockActive && !isSecurityUnlocked) {
      requestSecurityUnlock(
        'Gesture Security Settings',
        'Draw your finger gesture to access security settings',
        () => setGestureSecurityOpen(true),
        'verify'
      );
      return;
    }
    setGestureSecurityOpen(true);
  }, [isGestureLockActive, isSecurityUnlocked, requestSecurityUnlock]);

  const handleToggleEnableGestureLock = useCallback(() => {
    if (gestureLockSettings.enabled) {
      if (gestureLockSettings.patternHash) {
        setGestureSecurityOpen(false);
        requestSecurityUnlock(
          'Disable Gesture Lock',
          'Draw your current finger gesture to turn off lock',
          () => {
            updateGestureSettings({ ...gestureLockSettings, enabled: false });
            setSecurityUnlockedUntil(null);
            setGestureSecurityOpen(true);
            showToast('Gesture lock disabled');
          },
          'verify'
        );
      } else {
        updateGestureSettings({ ...gestureLockSettings, enabled: false });
      }
      return;
    }

    if (!gestureLockSettings.patternHash) {
      setGestureSecurityOpen(false);
      openPatternSetupModal('setup', () => setGestureSecurityOpen(true));
      return;
    }

    updateGestureSettings({ ...gestureLockSettings, enabled: true });
    markSecurityUnlocked();
    showToast('Gesture lock enabled');
  }, [
    gestureLockSettings,
    markSecurityUnlocked,
    openPatternSetupModal,
    requestSecurityUnlock,
    showToast,
    updateGestureSettings,
  ]);

  const handleRequestChangePattern = useCallback(() => {
    if (gestureLockSettings.enabled && gestureLockSettings.patternHash && !isSecurityUnlocked) {
      setGestureSecurityOpen(false);
      requestSecurityUnlock(
        'Verify Current Gesture',
        'Draw your current finger gesture first',
        () => openPatternSetupModal('change', () => setGestureSecurityOpen(true)),
        'verify'
      );
      return;
    }
    setGestureSecurityOpen(false);
    openPatternSetupModal('change', () => setGestureSecurityOpen(true));
  }, [
    gestureLockSettings.enabled,
    gestureLockSettings.patternHash,
    isSecurityUnlocked,
    openPatternSetupModal,
    requestSecurityUnlock,
  ]);

  const handleToggleFolderLock = useCallback(
    (rawFolderPath: string) => {
      const clean = normalizeFolderPath(rawFolderPath);
      if (!clean) return;
      const exists = gestureLockSettings.lockedFolderPaths.some(
        (p) => normalizeFolderPath(p).toLowerCase() === clean.toLowerCase()
      );

      if (exists && isGestureLockActive && !isSecurityUnlocked) {
        requestSecurityUnlock(
          'Unlock Folder Protection',
          `Draw your finger gesture to unprotect "${clean}"`,
          () => {
            const nextPaths = gestureLockSettings.lockedFolderPaths.filter(
              (p) => normalizeFolderPath(p).toLowerCase() !== clean.toLowerCase()
            );
            updateGestureSettings({
              ...gestureLockSettings,
              lockedFolderPaths: nextPaths,
            });
            showToast(`Removed lock from "${clean}"`);
          },
          'verify'
        );
        return;
      }

      if (exists) {
        const nextPaths = gestureLockSettings.lockedFolderPaths.filter(
          (p) => normalizeFolderPath(p).toLowerCase() !== clean.toLowerCase()
        );
        updateGestureSettings({ ...gestureLockSettings, lockedFolderPaths: nextPaths });
        showToast(`Unprotected "${clean}"`);
      } else {
        const nextPaths = [...gestureLockSettings.lockedFolderPaths, clean];
        updateGestureSettings({
          ...gestureLockSettings,
          lockSensitiveFolders: true,
          lockedFolderPaths: nextPaths,
        });
        if (!gestureLockSettings.patternHash) {
          openPatternSetupModal('setup');
        } else {
          showToast(`Marked "${clean}" as sensitive`);
        }
      }
    },
    [
      gestureLockSettings,
      isGestureLockActive,
      isSecurityUnlocked,
      openPatternSetupModal,
      requestSecurityUnlock,
      showToast,
      updateGestureSettings,
    ]
  );

  const openPdfImmediate = useCallback((entry: DeviceFileEntry) => {
    setPdfStates((prev) => {
      const curr = prev[entry.id] || {
        id: entry.id,
        starred: false,
        lastOpenedAt: Date.now(),
        addedAt: entry.lastModified || Date.now(),
        currentPage: 1,
        totalPages: 0,
        zoom: 1,
      };
      const next = {
        ...curr,
        addedAt: curr.addedAt || entry.lastModified || Date.now(),
        lastOpenedAt: Date.now(),
      };
      void savePdfState(next);
      return { ...prev, [entry.id]: next };
    });
    setOpenPdfEntry(entry);
  }, []);

  const handleRequestOpenPdf = useCallback(
    (entry: DeviceFileEntry) => {
      const needsLock =
        isGestureLockActive &&
        !isSecurityUnlocked &&
        (gestureLockSettings.lockPdfReader ||
          (gestureLockSettings.lockSensitiveFolders &&
            isEntryInLockedFolder(entry, gestureLockSettings.lockedFolderPaths)));

      if (needsLock) {
        requestSecurityUnlock(
          'PDF Reader Protected',
          `Draw your finger gesture to open "${entry.name.replace(/\.pdf$/i, '')}"`,
          () => openPdfImmediate(entry)
        );
        return;
      }
      openPdfImmediate(entry);
    },
    [
      gestureLockSettings.lockPdfReader,
      gestureLockSettings.lockSensitiveFolders,
      gestureLockSettings.lockedFolderPaths,
      isGestureLockActive,
      isSecurityUnlocked,
      openPdfImmediate,
      requestSecurityUnlock,
    ]
  );

  const handleExportStandaloneHtml = useCallback(async () => {
    const urlsToTry = ['/api/download-html', '/symphony-no-9.html'];
    for (const endpoint of urlsToTry) {
      try {
        const res = await fetch(endpoint);
        if (res.ok) {
          const htmlText = await res.text();
          if (htmlText.includes('<div id="root">')) {
            const blob = new Blob([htmlText], { type: 'text/html;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'symphony-no-9.html';
            a.style.display = 'none';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 10000);
            showToast('Downloading symphony-no-9.html');
            return;
          }
        }
      } catch {
        // try next endpoint
      }
    }
    showToast('Run "npm run build:html" to refresh standalone HTML bundle');
  }, [showToast]);

  // Derive categorized lists
  const audioEntries = useMemo(
    () => entries.filter((e) => e.category === 'audio'),
    [entries]
  );
  audioEntriesRef.current = audioEntries;
  const pdfEntries = useMemo(
    () => entries.filter((e) => e.category === 'pdf'),
    [entries]
  );
  const imageEntries = useMemo(
    () => entries.filter((e) => e.category === 'image'),
    [entries]
  );
  const videoEntries = useMemo(
    () => entries.filter((e) => e.category === 'video'),
    [entries]
  );
  const subtitleEntries = useMemo(
    () =>
      entries.filter((e) =>
        ['srt', 'vtt', 'ass', 'ssa'].includes(e.extension.toLowerCase())
      ),
    [entries]
  );

  // Build TrackMetadata map combining records + object URLs
  const trackMetaMap = useMemo(() => {
    const map: Record<string, TrackMetadata> = {};
    for (const entry of audioEntries) {
      const rec = trackRecords[entry.id];
      const baseTitle = entry.name.replace(/\.[^.]+$/, '');
      const meta = trackMetadataFromRecord(entry.id, baseTitle, rec, entry.lastModified);
      if (coverUrls[entry.id]) meta.coverUrl = coverUrls[entry.id];
      map[entry.id] = meta;
    }
    return map;
  }, [audioEntries, trackRecords, coverUrls]);

  // Build TrackMetadata map for uploaded/saved videos (cover thumbnail, resolution, duration)
  const videoMetaMap = useMemo(() => {
    const map: Record<string, TrackMetadata> = {};
    for (const entry of videoEntries) {
      const rec = trackRecords[entry.id];
      const baseTitle = entry.name.replace(/\.[^.]+$/, '');
      const meta = trackMetadataFromRecord(entry.id, baseTitle, rec, entry.lastModified);
      if (coverUrls[entry.id]) meta.coverUrl = coverUrls[entry.id];
      map[entry.id] = meta;
    }
    return map;
  }, [videoEntries, trackRecords, coverUrls]);

  const activeWallpaper = useMemo(
    () => wallpapers.find((w) => w.id === wallpaperConfig.activeWallpaperId) || null,
    [wallpapers, wallpaperConfig.activeWallpaperId]
  );

  const effectiveBackgroundWallpaper = useMemo<WallpaperItem | null>(() => {
    const src = wallpaperConfig.source || 'wallpaper';
    if (src === 'current-song' && currentTrackId) {
      const rec = trackRecords[currentTrackId];
      if (rec?.coverBlob) {
        return {
          id: `song:${currentTrackId}`,
          name: rec.title || 'Playing Song',
          mimeType: rec.coverBlob.type || 'image/jpeg',
          isGif: rec.coverBlob.type === 'image/gif',
          isVideo: false,
          size: rec.coverBlob.size,
          createdAt: 0,
          blob: rec.coverBlob,
        };
      }
    } else if (src === 'pinned-song' && wallpaperConfig.songTrackId) {
      const rec = trackRecords[wallpaperConfig.songTrackId];
      if (rec?.coverBlob) {
        return {
          id: `song:${wallpaperConfig.songTrackId}`,
          name: rec.title || 'Song Background',
          mimeType: rec.coverBlob.type || 'image/jpeg',
          isGif: rec.coverBlob.type === 'image/gif',
          isVideo: false,
          size: rec.coverBlob.size,
          createdAt: 0,
          blob: rec.coverBlob,
        };
      }
    }
    return activeWallpaper;
  }, [
    wallpaperConfig.source,
    wallpaperConfig.songTrackId,
    currentTrackId,
    trackRecords,
    activeWallpaper,
  ]);

  // Extract adaptive color palette whenever background wallpaper changes
  useEffect(() => {
    let cancelled = false;
    if (!effectiveBackgroundWallpaper || wallpaperConfig.scope === 'off') {
      setWallpaperPalette(null);
      return;
    }
    void extractWallpaperPalette(effectiveBackgroundWallpaper).then((pal) => {
      if (!cancelled) setWallpaperPalette(pal);
    });
    return () => {
      cancelled = true;
    };
  }, [effectiveBackgroundWallpaper, wallpaperConfig.scope]);

  // Manage cover Blob -> Object URL lifecycle (invalidate cleanly when coverBlob changes)
  const coverUrlsRef = useRef<Record<string, string>>({});
  const coverBlobRefMap = useRef<Record<string, Blob>>({});
  useEffect(() => {
    const next: Record<string, string> = {};
    const nextBlobs: Record<string, Blob> = {};
    for (const [id, rec] of Object.entries(trackRecords)) {
      if (rec.coverBlob) {
        if (coverUrlsRef.current[id] && coverBlobRefMap.current[id] === rec.coverBlob) {
          next[id] = coverUrlsRef.current[id];
        } else {
          if (coverUrlsRef.current[id]) {
            URL.revokeObjectURL(coverUrlsRef.current[id]);
          }
          next[id] = URL.createObjectURL(rec.coverBlob);
        }
        nextBlobs[id] = rec.coverBlob;
      }
    }
    // Revoke removed URLs
    for (const [id, url] of Object.entries(coverUrlsRef.current)) {
      if (!next[id]) URL.revokeObjectURL(url);
    }
    coverUrlsRef.current = next;
    coverBlobRefMap.current = nextBlobs;
    setCoverUrls(next);
  }, [trackRecords]);

  // Persist active workspace, queue & track selection so reloads keep user session intact
  useEffect(() => {
    try {
      localStorage.setItem('symphony_active_workspace_v1', workspace);
    } catch {
      // ignore
    }
  }, [workspace]);

  useEffect(() => {
    try {
      localStorage.setItem('symphony_queue_ids_v1', JSON.stringify(queueIds.slice(0, 500)));
    } catch {
      // ignore
    }
  }, [queueIds]);

  useEffect(() => {
    try {
      if (currentTrackId) {
        localStorage.setItem('symphony_last_track_id_v1', currentTrackId);
      } else {
        localStorage.removeItem('symphony_last_track_id_v1');
      }
    } catch {
      // ignore
    }
  }, [currentTrackId]);

  // Restore last loaded track (paused) as soon as entries finish hydrating from IndexedDB / native storage
  useEffect(() => {
    if (currentTrackId || !restoredTrackIdRef.current || audioEntries.length === 0) return;
    const targetId = restoredTrackIdRef.current;
    const match = audioEntries.find((e) => e.id === targetId);
    if (!match) return;
    restoredTrackIdRef.current = null;

    const applyRestoredSrc = (srcUrl: string) => {
      if (currentTrackIdRef.current) return;
      if (!audioRef.current) audioRef.current = new Audio();
      const audio = audioRef.current;
      const rec = trackRecordsRef.current[match.id];
      const knownDur = rec?.duration || 0;
      const isBook = Boolean(rec?.isAudiobook);
      const savedPos =
        isBook && !rec?.completed && (rec?.resumePositionSec || 0) > 2
          ? rec!.resumePositionSec!
          : 0;
      pendingSeekRef.current = savedPos > 0 ? savedPos : null;
      audio.src = srcUrl;
      audio.volume = volume;
      audio.playbackRate = isBook ? audiobookSpeed : 1;
      setCurrentTrackId(match.id);
      setIsPlaying(false);
      if (knownDur > 0) setDuration(knownDur);
      if (savedPos > 0) setCurrentTime(savedPos);
    };

    if (shouldPreferUniversalAudioDecode(match)) {
      const cached = getCachedUniversalAudio(match);
      if (cached) {
        const url = URL.createObjectURL(cached.blob);
        if (currentObjectUrlRef.current) URL.revokeObjectURL(currentObjectUrlRef.current);
        currentObjectUrlRef.current = url;
        applyRestoredSrc(url);
        return;
      }
      if (!audioRef.current) audioRef.current = new Audio();
      const audio = audioRef.current;
      audio.pause();
      audio.removeAttribute('src');
      const rec = trackRecordsRef.current[match.id];
      const knownDur = rec?.duration || 0;
      const isBook = Boolean(rec?.isAudiobook);
      const savedPos =
        isBook && !rec?.completed && (rec?.resumePositionSec || 0) > 2
          ? rec!.resumePositionSec!
          : 0;
      pendingSeekRef.current = savedPos > 0 ? savedPos : null;
      setCurrentTrackId(match.id);
      setIsPlaying(false);
      if (knownDur > 0) setDuration(knownDur);
      if (savedPos > 0) setCurrentTime(savedPos);
      return;
    }

    if (match.nativeUrl) {
      applyRestoredSrc(match.nativeUrl);
      return;
    }
    if (match.file) {
      const url = URL.createObjectURL(match.file);
      if (currentObjectUrlRef.current) URL.revokeObjectURL(currentObjectUrlRef.current);
      currentObjectUrlRef.current = url;
      applyRestoredSrc(url);
      return;
    }
    void resolveEntryFile(match).then((file) => {
      if (!file || currentTrackIdRef.current) return;
      if (currentObjectUrlRef.current) URL.revokeObjectURL(currentObjectUrlRef.current);
      const url = URL.createObjectURL(file);
      currentObjectUrlRef.current = url;
      applyRestoredSrc(url);
    });
  }, [audioEntries, currentTrackId, volume, audiobookSpeed]);

  // Initial Hydrate from IndexedDB — instant render from saved content & snapshot, then quiet delta scan
  useEffect(() => {
    let cancelled = false;
    void requestPersistentStorage();

    const safeLoad = <T,>(fn: () => Promise<T>, fallback: T): Promise<T> =>
      fn().catch(() => fallback);

    const mergeAndSortEntries = (
      primary: DeviceFileEntry[],
      fallbackEntries: DeviceFileEntry[]
    ): DeviceFileEntry[] => {
      const combinedMap = new Map<string, DeviceFileEntry>();
      for (const e of primary) {
        if (e.category !== 'video') combinedMap.set(e.id, e);
      }
      for (const e of fallbackEntries) {
        if (!combinedMap.has(e.id)) combinedMap.set(e.id, e);
      }
      return Array.from(combinedMap.values()).sort((a, b) => {
        const fCmp = compareFolderPaths(a.folderPath, b.folderPath);
        if (fCmp !== 0) return fCmp;
        return compareNatural(a.name, b.name);
      });
    };

    void (async () => {
      try {
        // Kick off heavy blob stores right away so they load in parallel without blocking the song list
        const recordsPromise = safeLoad(loadAllTrackRecords, {});
        const wallpapersPromise = safeLoad(loadWallpapers, []);
        const pdfStatesPromise = safeLoad(loadPdfStates, {});
        const uniImgsPromise = safeLoad(loadUniverseImages, {});
        const customReadersPromise = safeLoad(loadCustomVoiceReaders, []);
        const fallbackFilesPromise = safeLoad(loadFallbackFiles, []);

        // Phase 1: Lightweight metadata & cached song list (<25ms)
        const [
          perms,
          pls,
          wpCfg,
          pdfTheme,
          links,
          activeReaderId,
          savedHandle,
          cachedSnapshot,
          gestureCfg,
          savedTtsUrl,
        ] = await Promise.all([
          safeLoad(loadPermissions, DEFAULT_PERMISSIONS),
          safeLoad(loadPlaylists, []),
          safeLoad(loadWallpaperConfig, DEFAULT_WALLPAPER_CONFIG),
          safeLoad(loadActivePdfTheme, DEFAULT_PDF_THEME),
          safeLoad(loadSavedLinks, []),
          safeLoad(loadActiveVoiceReaderId, 'builtin:kore-audiobook'),
          safeLoad(loadRootDirectoryHandle, null),
          safeLoad(loadCachedLibrarySnapshot, null),
          safeLoad(loadGestureLockSettings, DEFAULT_GESTURE_LOCK_SETTINGS),
          safeLoad(loadTtsServerUrl, ''),
        ]);

        if (cancelled) return;
        setPermissions(perms);
        playlistsHydratedRef.current = true;
        setPlaylists(pls);
        setWallpaperConfig(wpCfg);
        setActivePdfTheme(pdfTheme);
        setSavedLinks(links);
        setActiveVoiceReaderId(activeReaderId);
        setGestureLockSettings(gestureCfg);
        setTtsServerUrl(savedTtsUrl);

        // 1. Instant hydration from lightweight cached snapshot
        const cachedEntries = (cachedSnapshot?.entries || []).filter((e) => e.category !== 'video');
        const cachedFolders = cachedSnapshot?.folders || [];
        if (cachedEntries.length > 0) {
          const instantEntries = mergeAndSortEntries(cachedEntries, []);
          const instantFolders = Array.from(new Set(cachedFolders)).sort(compareFolderPaths);
          setEntries(instantEntries);
          setFolders(instantFolders);
          if (cachedSnapshot?.source === 'native') {
            setNativeStorageConnected(true);
          }
          setLibraryHydrating(false);
        }

        // Phase 2: Hydrate heavy blobs (cover art, wallpapers, PDF state, saved uploads)
        const [records, wps, pdfs, uniImgs, customReaders, fallbackFiles] = await Promise.all([
          recordsPromise,
          wallpapersPromise,
          pdfStatesPromise,
          uniImgsPromise,
          customReadersPromise,
          fallbackFilesPromise,
        ]);

        if (cancelled) return;
        trackRecordsRef.current = records;
        setTrackRecords(records);
        setWallpapers(wps);
        setPdfStates(pdfs);
        setUniverseImages(uniImgs);
        setCustomVoiceReaders(customReaders);

        const fallbackConverted =
          fallbackFiles.length > 0 ? fallbackRecordsToEntries(fallbackFiles) : null;
        const fallbackEntryList = fallbackConverted?.entries || [];
        const fallbackFolderList = fallbackConverted?.folders || [];

        if (fallbackEntryList.length > 0) {
          const combined = mergeAndSortEntries(cachedEntries, fallbackEntryList);
          const combinedFolders = Array.from(
            new Set([...cachedFolders, ...fallbackFolderList])
          ).sort(compareFolderPaths);
          setEntries((prev) => {
            const prevSig = prev.map((e) => `${e.id}:${e.size}:${e.lastModified}`).join('|');
            const nextSig = combined.map((e) => `${e.id}:${e.size}:${e.lastModified}`).join('|');
            return prevSig === nextSig ? prev : combined;
          });
          setFolders(combinedFolders);
          setLibraryHydrating(false);
        }

        // 2. Quiet background delta sync on Android Internal Storage (songs only — never auto-uploads videos)
        let hydratedFromFs = false;
        if (isNativeAndroidStorageAvailable()) {
          const permStatus = await checkNativeStoragePermissions();
          if (cancelled) return;

          const effectiveOverlay = Boolean(perms.displayOverOtherApps && permStatus.overlayGranted);
          if (
            permStatus.allFilesGranted !== perms.allFilesAccess ||
            permStatus.granted !== perms.musicAndAudio ||
            effectiveOverlay !== perms.displayOverOtherApps
          ) {
            const syncedPerms: PermissionState = {
              ...perms,
              musicAndAudio: permStatus.granted || perms.musicAndAudio,
              allFilesAccess: permStatus.allFilesGranted || perms.allFilesAccess,
              displayOverOtherApps: effectiveOverlay,
            };
            setPermissions(syncedPerms);
            void savePermissions(syncedPerms);
          }
          void setNativeFloatingOverlay(effectiveOverlay);

          if (permStatus.granted || permStatus.allFilesGranted) {
            setNativeStorageConnected(true);
            if (cachedEntries.length > 0) {
              await new Promise((r) => setTimeout(r, 1400));
              if (cancelled) return;
            }
            const nativeScan = await scanNativeInternalStorage({ includeVideos: false });
            if (!cancelled && nativeScan) {
              const combined = mergeAndSortEntries(nativeScan.entries, fallbackEntryList);
              const combinedFolders = Array.from(
                new Set([...nativeScan.folders, ...fallbackFolderList])
              ).sort(compareFolderPaths);
              const nextSig = combined.map((e) => `${e.id}:${e.size}:${e.lastModified}`).join('|');
              const nextFolderSig = combinedFolders.join('|');
              let changed = false;
              setEntries((prev) => {
                const prevSig = prev.map((e) => `${e.id}:${e.size}:${e.lastModified}`).join('|');
                if (prevSig === nextSig) return prev;
                changed = true;
                return combined;
              });
              setFolders((prev) => (prev.join('|') === nextFolderSig ? prev : combinedFolders));
              hydratedFromFs = true;
              if (changed || cachedEntries.length === 0) {
                void saveCachedLibrarySnapshot(
                  nativeScan.entries,
                  nativeScan.folders,
                  'native',
                  nativeScan.rootName
                );
              }
            }
          }
        }

        if (!hydratedFromFs && savedHandle) {
          setRootHandle(savedHandle);
          try {
            const perm = await queryDirectoryPermissionState(savedHandle, 'readwrite');
            const readPerm =
              perm === 'granted'
                ? 'granted'
                : await queryDirectoryPermissionState(savedHandle, 'read');
            if (readPerm === 'granted') {
              const scanned = await scanDirectoryHandle(savedHandle);
              if (!cancelled) {
                const nonVideoScanned = scanned.entries.filter((e) => e.category !== 'video');
                const combined = mergeAndSortEntries(nonVideoScanned, fallbackEntryList);
                const combinedFolders = Array.from(
                  new Set([...scanned.folders, ...fallbackFolderList])
                ).sort(compareFolderPaths);
                setEntries((prev) => {
                  const prevSig = prev.map((e) => `${e.id}:${e.size}:${e.lastModified}`).join('|');
                  const nextSig = combined.map((e) => `${e.id}:${e.size}:${e.lastModified}`).join('|');
                  return prevSig === nextSig ? prev : combined;
                });
                setFolders(combinedFolders);
                setNeedsReconnect(false);
                void saveCachedLibrarySnapshot(nonVideoScanned, scanned.folders, 'fs', savedHandle.name);
              }
            } else {
              setNeedsReconnect(true);
            }
          } catch {
            setNeedsReconnect(true);
          }
        }
      } finally {
        if (!cancelled) {
          setLibraryHydrating(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Background lazy metadata/cover art extraction for ALL audio + thumbnails for PDFs
  // Uses native Android MediaMetadataRetriever when available so zero multi-MB blobs clog launch
  const scannedMetaIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    let cancelled = false;

    const unparsedAudio = audioEntries.filter((e) => {
      if (scannedMetaIdsRef.current.has(e.id)) return false;
      const rec = trackRecordsRef.current[e.id];
      if (!rec) return true;
      if ((rec.metaParserVersion ?? 0) < CURRENT_META_PARSER_VERSION) return true;
      if (metaRescanTick > 0 && (!rec.duration || rec.duration <= 0 || (!rec.hasCustomCover && !rec.coverBlob))) {
        return true;
      }
      return false;
    });

    const unparsedVideos = videoEntries.filter((e) => {
      if (scannedMetaIdsRef.current.has(e.id)) return false;
      const rec = trackRecordsRef.current[e.id];
      if (!rec) return true;
      if (!rec.coverBlob && !rec.hasCustomCover) return true;
      if (!rec.duration || rec.duration <= 0) return true;
      if (!rec.videoWidth || !rec.videoHeight) return true;
      return false;
    });

    const unparsedPdfs = pdfEntries.filter(
      (e) => !scannedMetaIdsRef.current.has(e.id) && !pdfStatesRef.current[e.id]?.thumbnailUrl
    );

    if (unparsedAudio.length === 0 && unparsedVideos.length === 0 && unparsedPdfs.length === 0) {
      return;
    }

    const imagesByFolder = new Map<string, DeviceFileEntry[]>();
    for (const img of imageEntries) {
      const arr = imagesByFolder.get(img.folderPath) || [];
      arr.push(img);
      imagesByFolder.set(img.folderPath, arr);
    }

    void (async () => {
      // Yield 350ms after mount/scan so first paint & taps stay instant
      await new Promise((r) => setTimeout(r, 350));
      if (cancelled) return;

      const BATCH_SIZE = 3;
      const useNativeRetriever = isNativeAndroidStorageAvailable();

      // Extract cover frames, pixel dimensions, and duration for uploaded videos (1 at a time to protect 4K HW decoders)
      for (let i = 0; i < unparsedVideos.length; i += 1) {
        if (cancelled) return;
        const vBatch = unparsedVideos.slice(i, i + 1);
        const vBatchUpdates: Record<string, StoredTrackRecord> = {};

        await Promise.all(
          vBatch.map(async (vidEntry) => {
            if (cancelled) return;
            const existing = trackRecordsRef.current[vidEntry.id];
            let dur = existing?.duration || 0;
            let vw = existing?.videoWidth || 0;
            let vh = existing?.videoHeight || 0;
            let coverBlob = existing?.coverBlob;

            if (vidEntry.nativePath && useNativeRetriever) {
              const nativeVid = await getNativeVideoMetadata(vidEntry.nativePath);
              if (cancelled) return;
              if (nativeVid) {
                if (nativeVid.durationSec && nativeVid.durationSec > 0) dur = nativeVid.durationSec;
                if (nativeVid.videoWidth && nativeVid.videoWidth > 0) vw = nativeVid.videoWidth;
                if (nativeVid.videoHeight && nativeVid.videoHeight > 0) vh = nativeVid.videoHeight;
                if (!existing?.hasCustomCover && nativeVid.artworkDataUrl) {
                  coverBlob = await dataUrlToBlob(nativeVid.artworkDataUrl);
                }
              }
            }

            if (cancelled) return;
            if (!coverBlob || dur <= 0 || vw <= 0 || vh <= 0) {
              const extracted = await extractVideoThumbnailAndMeta(vidEntry);
              if (cancelled) return;
              if (extracted) {
                if (extracted.duration > 0) dur = extracted.duration;
                if (extracted.videoWidth > 0) vw = extracted.videoWidth;
                if (extracted.videoHeight > 0) vh = extracted.videoHeight;
                if (!coverBlob && !existing?.hasCustomCover && extracted.coverBlob) {
                  coverBlob = extracted.coverBlob;
                }
              }
            }

            if (cancelled) return;
            const updated: StoredTrackRecord = {
              ...existing,
              id: vidEntry.id,
              title: existing?.title || vidEntry.name.replace(/\.[^.]+$/, ''),
              artist: existing?.artist || '',
              album: existing?.album || vidEntry.folderPath.split('/').pop() || '',
              duration: dur,
              videoWidth: vw > 0 ? vw : existing?.videoWidth,
              videoHeight: vh > 0 ? vh : existing?.videoHeight,
              coverBlob: existing?.hasCustomCover ? existing.coverBlob : coverBlob,
              hasCustomCover: existing?.hasCustomCover || false,
              playCount: existing?.playCount || 0,
              lastPlayedAt: existing?.lastPlayedAt || 0,
              addedAt: existing?.addedAt || vidEntry.lastModified || Date.now(),
              originalFileDate: existing?.originalFileDate || vidEntry.lastModified || Date.now(),
              metaParserVersion: CURRENT_META_PARSER_VERSION,
              isFavorite: existing?.isFavorite || false,
              resumePositionSec: existing?.resumePositionSec || 0,
              completed: existing?.completed || false,
              bookmarks: existing?.bookmarks,
            };

            await saveTrackRecord(updated);
            if (!cancelled) {
              scannedMetaIdsRef.current.add(vidEntry.id);
              vBatchUpdates[vidEntry.id] = updated;
            }
          })
        );

        if (!cancelled && Object.keys(vBatchUpdates).length > 0) {
          trackRecordsRef.current = { ...trackRecordsRef.current, ...vBatchUpdates };
          setTrackRecords((prev) => ({ ...prev, ...vBatchUpdates }));
        }
        await new Promise((r) => setTimeout(r, 20));
      }

      for (let i = 0; i < unparsedAudio.length; i += BATCH_SIZE) {
        if (cancelled) return;
        const batch = unparsedAudio.slice(i, i + BATCH_SIZE);
        const batchUpdates: Record<string, StoredTrackRecord> = {};

        await Promise.all(
          batch.map(async (entry) => {
            if (cancelled) return;
            const existing = trackRecordsRef.current[entry.id];

            let parsedTitle: string | undefined;
            let parsedArtist: string | undefined;
            let parsedAlbum: string | undefined;
            let parsedGenre: string | undefined;
            let parsedYear: number | undefined;
            let parsedLyrics: string | undefined;
            let parsedCoverBlob: Blob | undefined;
            let probedDur = existing?.duration || 0;

            if (entry.nativePath && useNativeRetriever) {
              const nativeMeta = await getNativeAudioMetadata(entry.nativePath);
              if (cancelled) return;
              if (nativeMeta) {
                parsedTitle = nativeMeta.title;
                parsedArtist = nativeMeta.artist;
                parsedAlbum = nativeMeta.album;
                parsedGenre = nativeMeta.genre;
                parsedYear = nativeMeta.year;
                if (nativeMeta.durationSec && nativeMeta.durationSec > 0) {
                  probedDur = nativeMeta.durationSec;
                }
                if (!existing?.hasCustomCover && nativeMeta.artworkDataUrl) {
                  parsedCoverBlob = await dataUrlToBlob(nativeMeta.artworkDataUrl);
                }
              }
              if (shouldPreferUniversalAudioDecode(entry) && (probedDur <= 0 || !parsedTitle)) {
                const uniMeta = await probeUniversalAudioMetaAndTags(entry);
                if (cancelled) return;
                if (uniMeta) {
                  if (uniMeta.duration > 0 && probedDur <= 0) probedDur = uniMeta.duration;
                  if (!parsedTitle && uniMeta.title) parsedTitle = uniMeta.title;
                  if (!parsedArtist && uniMeta.artist) parsedArtist = uniMeta.artist;
                  if (!parsedAlbum && uniMeta.album) parsedAlbum = uniMeta.album;
                  if (!parsedGenre && uniMeta.genre) parsedGenre = uniMeta.genre;
                  if (parsedYear === undefined && uniMeta.year !== undefined) parsedYear = uniMeta.year;
                }
              }
            } else {
              const file = await resolveEntryFile(entry);
              if (!file || cancelled) return;
              const needDur = !existing?.duration || existing.duration <= 0;
              const [parsed, dur] = await Promise.all([
                parseAudioFileTags(file),
                needDur ? probeAudioDuration(file) : Promise.resolve(existing.duration || 0),
              ]);
              if (cancelled) return;
              parsedTitle = parsed.title;
              parsedArtist = parsed.artist;
              parsedAlbum = parsed.album;
              parsedGenre = parsed.genre;
              parsedYear = parsed.year;
              parsedLyrics = parsed.lyrics;
              parsedCoverBlob = parsed.coverBlob;
              if (dur > 0) probedDur = dur;

              if (shouldPreferUniversalAudioDecode(entry) && (probedDur <= 0 || !parsedTitle)) {
                const uniMeta = await probeUniversalAudioMetaAndTags(entry, file);
                if (cancelled) return;
                if (uniMeta) {
                  if (uniMeta.duration > 0 && probedDur <= 0) probedDur = uniMeta.duration;
                  if (!parsedTitle && uniMeta.title) parsedTitle = uniMeta.title;
                  if (!parsedArtist && uniMeta.artist) parsedArtist = uniMeta.artist;
                  if (!parsedAlbum && uniMeta.album) parsedAlbum = uniMeta.album;
                  if (!parsedGenre && uniMeta.genre) parsedGenre = uniMeta.genre;
                  if (parsedYear === undefined && uniMeta.year !== undefined) parsedYear = uniMeta.year;
                }
              }
            }

            if (cancelled) return;
            const finalDuration = probedDur > 0 ? probedDur : existing?.duration || 0;

            let coverBlob = existing?.hasCustomCover
              ? existing.coverBlob
              : parsedCoverBlob || existing?.coverBlob;

            // Secondary fallback: cover.jpg / folder.jpg in same directory if track itself has no embedded art
            if (!coverBlob && !existing?.hasCustomCover) {
              const folderCoverEntry = findFolderCoverEntry(
                imagesByFolder.get(entry.folderPath) || []
              );
              if (folderCoverEntry) {
                const imgFile = await resolveEntryFile(folderCoverEntry);
                if (imgFile) coverBlob = imgFile;
              }
            }
            if (cancelled) return;

            const preservedUploadDate = preservedOriginalDatesRef.current[entry.name];
            const originalFileDate =
              preservedUploadDate && preservedUploadDate > 0
                ? preservedUploadDate
                : existing?.originalFileDate && existing.originalFileDate > 0
                  ? existing.originalFileDate
                  : entry.lastModified > 0
                    ? entry.lastModified
                    : existing?.addedAt || Date.now();

            const restoredAddedAt =
              preservedUploadDate && preservedUploadDate > 0
                ? preservedUploadDate
                : existing?.originalFileDate && existing.originalFileDate > 0
                  ? existing.originalFileDate
                  : entry.lastModified > 0 &&
                      (!existing?.addedAt || existing.addedAt > entry.lastModified + 5000)
                    ? entry.lastModified
                    : existing?.addedAt || originalFileDate;

            const updated: StoredTrackRecord = {
              ...existing,
              id: entry.id,
              title: existing?.title || parsedTitle || entry.name.replace(/\.[^.]+$/, ''),
              artist:
                existing?.artist && existing.artist !== '<unknown>'
                  ? existing.artist
                  : parsedArtist || '<unknown>',
              album:
                existing?.album ||
                parsedAlbum ||
                entry.folderPath.split('/').pop() ||
                '',
              genre: existing?.genre ? existing.genre : parsedGenre || '',
              year: existing?.year ?? parsedYear,
              lyrics: existing?.lyrics || parsedLyrics,
              duration: finalDuration,
              coverBlob,
              hasCustomCover: existing?.hasCustomCover || false,
              playCount: existing?.playCount || 0,
              lastPlayedAt: existing?.lastPlayedAt || 0,
              addedAt: restoredAddedAt,
              originalFileDate,
              importedAt:
                existing?.importedAt ??
                (existing ? existing.addedAt || entry.lastModified || Date.now() : Date.now()),
              metaParserVersion: CURRENT_META_PARSER_VERSION,
              isFavorite: existing?.isFavorite || false,
              resumePositionSec: existing?.resumePositionSec || 0,
              completed: existing?.completed || false,
              bookmarks: existing?.bookmarks,
            };

            await saveTrackRecord(updated);
            if (!cancelled) {
              scannedMetaIdsRef.current.add(entry.id);
              batchUpdates[entry.id] = updated;
            }
          })
        );

        if (!cancelled && Object.keys(batchUpdates).length > 0) {
          trackRecordsRef.current = { ...trackRecordsRef.current, ...batchUpdates };
          setTrackRecords((prev) => ({ ...prev, ...batchUpdates }));
        }
        await new Promise((r) => setTimeout(r, 20));
      }

      for (const pdfEntry of unparsedPdfs) {
        if (cancelled) return;
        const file = await resolveEntryFile(pdfEntry);
        if (!file || cancelled) continue;
        const { thumbnailUrl, totalPages } = await generatePdfThumbnail(file);
        if (cancelled) return;
        scannedMetaIdsRef.current.add(pdfEntry.id);
        if (thumbnailUrl || totalPages > 0) {
          const prev = pdfStatesRef.current[pdfEntry.id];
          const nextState: PdfDocState = {
            ...prev,
            id: pdfEntry.id,
            starred: prev?.starred || false,
            lastOpenedAt: prev?.lastOpenedAt || 0,
            addedAt: prev?.addedAt || pdfEntry.lastModified || Date.now(),
            currentPage: prev?.currentPage || 1,
            totalPages: totalPages || prev?.totalPages || 0,
            zoom: prev?.zoom || 1,
            thumbnailUrl: thumbnailUrl || prev?.thumbnailUrl,
          };
          await savePdfState(nextState);
          if (!cancelled) {
            pdfStatesRef.current = { ...pdfStatesRef.current, [pdfEntry.id]: nextState };
            setPdfStates((p) => ({ ...p, [pdfEntry.id]: nextState }));
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [audioEntries, videoEntries, pdfEntries, imageEntries, metaRescanTick]);

  // Purge deleted files simultaneously across player, queues, playlists, PDFs, and IndexedDB
  const purgeDeletedIds = useCallback((deletedIds: string[]) => {
    if (deletedIds.length === 0) return;
    const deletedSet = new Set(deletedIds);

    for (const id of deletedIds) {
      scannedMetaIdsRef.current.delete(id);
      void deleteFallbackFile(id);
      void deleteTrackRecord(id);
      void deletePdfState(id);
    }

    setQueueIds((prev) => prev.filter((id) => !deletedSet.has(id)));

    if (currentTrackIdRef.current && deletedSet.has(currentTrackIdRef.current)) {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      }
      if (currentObjectUrlRef.current) {
        URL.revokeObjectURL(currentObjectUrlRef.current);
        currentObjectUrlRef.current = null;
      }
      setCurrentTrackId(null);
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
    }

    if (ambientAudioConfigRef.current.trackId && deletedSet.has(ambientAudioConfigRef.current.trackId)) {
      if (ambientAudioRef.current) {
        ambientAudioRef.current.pause();
        ambientAudioRef.current.removeAttribute('src');
        ambientAudioRef.current.load();
      }
      if (ambientObjectUrlRef.current) {
        URL.revokeObjectURL(ambientObjectUrlRef.current);
        ambientObjectUrlRef.current = null;
      }
      ambientLoadedTrackIdRef.current = null;
      const cleared = { ...ambientAudioConfigRef.current, enabled: false, trackId: null };
      setAmbientAudioConfig(cleared);
      saveAmbientAudioConfig(cleared);
      setIsAmbientPlaying(false);
    }

    if (openPdfEntryRef.current && deletedSet.has(openPdfEntryRef.current.id)) {
      setOpenPdfEntry(null);
    }
    if (artworkEntryRef.current && deletedSet.has(artworkEntryRef.current.id)) {
      setArtworkEntry(null);
    }
    if (assignImageEntryRef.current && deletedSet.has(assignImageEntryRef.current.id)) {
      setAssignImageEntry(null);
    }

    setTrackRecords((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of deletedIds) {
        if (id in next) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    setPdfStates((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of deletedIds) {
        if (id in next) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    setPlaylists((prev) => {
      let anyChanged = false;
      const next = prev.map((pl) => {
        if (pl.isSmart) return pl;
        const filtered = pl.trackIds.filter((id) => !deletedSet.has(id));
        if (filtered.length !== pl.trackIds.length) {
          anyChanged = true;
          const updated = { ...pl, trackIds: filtered };
          void savePlaylist(updated);
          return updated;
        }
        return pl;
      });
      return anyChanged ? next : prev;
    });
  }, []);

  // Automatically generate & sync the "Recently Added" playlist for tracks imported in the last 7 days
  useEffect(() => {
    if (!playlistsHydratedRef.current) return;
    const RECENTLY_ADDED_PLAYLIST_ID = 'smart:recent-added-7d';
    const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
    const cutoff = Date.now() - SEVEN_DAYS_MS;

    const recentTracks = audioEntries
      .filter((entry) => !trackRecords[entry.id]?.isAudiobook)
      .map((entry) => {
        const rec = trackRecords[entry.id];
        const importTs = rec?.importedAt ?? rec?.addedAt ?? entry.lastModified ?? 0;
        return { id: entry.id, importTs };
      })
      .filter((item) => item.importTs >= cutoff)
      .sort((a, b) => b.importTs - a.importTs);

    const nextIds = recentTracks.map((item) => item.id);

    setPlaylists((prev) => {
      const existingIdx = prev.findIndex((p) => p.id === RECENTLY_ADDED_PLAYLIST_ID);
      if (existingIdx === -1 && nextIds.length === 0) {
        return prev;
      }

      if (existingIdx >= 0) {
        const existing = prev[existingIdx];
        const sameIds =
          existing.trackIds.length === nextIds.length &&
          existing.trackIds.every((id, idx) => id === nextIds[idx]);
        if (sameIds && existing.name === 'Recently Added') {
          return prev;
        }
        const updated: UserPlaylist = {
          ...existing,
          name: 'Recently Added',
          trackIds: nextIds,
          isSmart: true,
          smartRule: { groupBy: 'recent-added', value: '7d' },
        };
        const next = [...prev];
        next[existingIdx] = updated;
        void savePlaylist(updated);
        return next;
      }

      const created: UserPlaylist = {
        id: RECENTLY_ADDED_PLAYLIST_ID,
        name: 'Recently Added',
        trackIds: nextIds,
        createdAt: Date.now(),
        isSmart: true,
        smartRule: { groupBy: 'recent-added', value: '7d' },
      };
      void savePlaylist(created);
      return [created, ...prev];
    });
  }, [audioEntries, trackRecords]);

  // THE RECONING OF ALL THINGS — Real-Time Directory Sync & Simultaneous Deletion Engine
  const syncLiveDirectory = useCallback(
    async (handleOverride?: FileSystemDirectoryHandle) => {
      const target = handleOverride || rootHandle;
      if (syncInFlightRef.current) return;

      // Native Android internal storage sync when linked without FileSystemDirectoryHandle
      if (!target && isNativeAndroidStorageAvailable() && nativeStorageConnected) {
        syncInFlightRef.current = true;
        setSyncing(true);
        try {
          const nativeScan = await scanNativeInternalStorage({ includeVideos: false });
          if (nativeScan) {
            const prevEntries = entriesRef.current;
            const localEntries = prevEntries.filter((e) => !e.id.startsWith('native:'));
            const prevNativeIds = new Set(
              prevEntries.filter((e) => e.id.startsWith('native:')).map((e) => e.id)
            );
            const nextNativeIds = new Set(nativeScan.entries.map((e) => e.id));
            const removedIds = Array.from(prevNativeIds).filter((id) => !nextNativeIds.has(id));
            const merged =
              localEntries.length > 0
                ? [...nativeScan.entries, ...localEntries]
                : nativeScan.entries;
            const localFolders = localEntries.map((e) => e.folderPath).filter(Boolean);
            setEntries(merged);
            setFolders(
              Array.from(new Set([...nativeScan.folders, ...localFolders])).sort(compareFolderPaths)
            );
            void saveCachedLibrarySnapshot(
              nativeScan.entries,
              nativeScan.folders,
              'native',
              nativeScan.rootName
            );
            if (removedIds.length > 0) {
              purgeDeletedIds(removedIds);
              setReconciledDeletionsCount((c) => c + removedIds.length);
            }
          }
        } finally {
          syncInFlightRef.current = false;
          setSyncing(false);
        }
        return;
      }

      if (!target) return;
      syncInFlightRef.current = true;
      setSyncing(true);
      try {
        const scanned = await scanDirectoryHandle(target);
        // Never auto-upload videos during folder scans; keep manually uploaded local videos intact
        const nonVideoScannedEntries = scanned.entries.filter((e) => e.category !== 'video');
        const isSameRoot = lastScannedHandleRef.current === target;
        lastScannedHandleRef.current = target;

        const prevEntries = entriesRef.current;
        const prevFsEntries = prevEntries.filter((e) => e.id.startsWith('fs:'));
        const prevFsIds = new Set(prevFsEntries.map((e) => e.id));
        const localEntries = prevEntries.filter((e) => !e.id.startsWith('fs:'));
        const nextIds = new Set(nonVideoScannedEntries.map((e) => e.id));

        const removedFsEntries = isSameRoot
          ? prevFsEntries.filter((e) => !nextIds.has(e.id))
          : [];
        const addedFsEntries = isSameRoot
          ? nonVideoScannedEntries.filter((e) => !prevFsIds.has(e.id))
          : [];

        const mergedEntries =
          localEntries.length > 0
            ? [...nonVideoScannedEntries, ...localEntries]
            : nonVideoScannedEntries;
        const localFolders = localEntries.map((e) => e.folderPath).filter(Boolean);

        setEntries((prev) => {
          const prevSig = prev.map((e) => `${e.id}:${e.size}:${e.lastModified}`).join('|');
          const nextSig = mergedEntries
            .map((e) => `${e.id}:${e.size}:${e.lastModified}`)
            .join('|');
          return prevSig === nextSig ? prev : mergedEntries;
        });
        setFolders(
          Array.from(new Set([...scanned.folders, ...localFolders])).sort(compareFolderPaths)
        );
        setNeedsReconnect(false);
        void saveCachedLibrarySnapshot(
          nonVideoScannedEntries,
          scanned.folders,
          'fs',
          target.name
        );

        if (addedFsEntries.length > 0) {
          const now = Date.now();
          const newAudio = addedFsEntries.filter((e) => e.category === 'audio');
          const newPdfs = addedFsEntries.filter((e) => e.category === 'pdf');
          if (newAudio.length > 0) {
            setTrackRecords((prev) => {
              const next = { ...prev };
              for (const e of newAudio) {
                if (!next[e.id]) {
                  const fileDate =
                    preservedOriginalDatesRef.current[e.name] ||
                    (e.lastModified > 0 ? e.lastModified : now);
                  const rec: StoredTrackRecord = {
                    id: e.id,
                    title: e.name.replace(/\.[^.]+$/, ''),
                    artist: '<unknown>',
                    album: e.folderPath.split('/').pop() || '',
                    genre: '',
                    duration: 0,
                    playCount: 0,
                    lastPlayedAt: 0,
                    addedAt: fileDate,
                    originalFileDate: fileDate,
                    isFavorite: false,
                  };
                  next[e.id] = rec;
                  void saveTrackRecord(rec);
                }
              }
              return next;
            });
          }
          if (newPdfs.length > 0) {
            setPdfStates((prev) => {
              const next = { ...prev };
              for (const e of newPdfs) {
                if (!next[e.id]) {
                  const st: PdfDocState = {
                    id: e.id,
                    starred: false,
                    lastOpenedAt: 0,
                    addedAt: e.lastModified > 0 ? e.lastModified : now,
                    currentPage: 1,
                    totalPages: 0,
                    zoom: 1,
                  };
                  next[e.id] = st;
                  void savePdfState(st);
                }
              }
              return next;
            });
          }
        }

        if (removedFsEntries.length > 0) {
          purgeDeletedIds(removedFsEntries.map((e) => e.id));
          setReconciledDeletionsCount((c) => c + removedFsEntries.length);
          showToast(
            removedFsEntries.length === 1
              ? `THE RECONING OF ALL THINGS: removed "${removedFsEntries[0].name}"`
              : `THE RECONING OF ALL THINGS: removed ${removedFsEntries.length} deleted files`
          );
        }
      } catch (err) {
        const name = (err as DOMException)?.name;
        if (name === 'NotAllowedError' || name === 'SecurityError') {
          setNeedsReconnect(true);
        }
      } finally {
        syncInFlightRef.current = false;
        setSyncing(false);
      }
    },
    [rootHandle, nativeStorageConnected, purgeDeletedIds, showToast]
  );

  // Automatic real-time FileSystemObserver + 1.5s polling + focus/visibility sync
  useEffect(() => {
    if (!rootHandle || needsReconnect || !permissions.realTimeSyncEnabled) {
      setNativeObserverActive(false);
      return;
    }

    const observer = observeDirectoryHandle(rootHandle, () => {
      void syncLiveDirectory();
    });
    setNativeObserverActive(observer.active);

    const interval = setInterval(() => {
      void syncLiveDirectory();
    }, 6000);

    const onFocus = () => void syncLiveDirectory();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncLiveDirectory();
      }
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      observer.disconnect();
      setNativeObserverActive(false);
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [rootHandle, needsReconnect, permissions.realTimeSyncEnabled, syncLiveDirectory]);

  // One-tap Scan: automatically discover & add all songs on the phone in internal folder order
  const handleScanPhoneSongs = useCallback(
    async (onFallbackFolderTrigger?: () => void) => {
      if (isNativeAndroidStorageAvailable()) {
        setSyncing(true);
        try {
          let permRes = await checkNativeStoragePermissions();
          if (!permRes.granted && !permRes.allFilesGranted) {
            pendingNativeScanRef.current = true;
            permRes = await requestNativeStorageAccess(true);
          }
          const nativeScan = await scanNativeInternalStorage({ includeVideos: false });
          if (nativeScan && (nativeScan.entries.length > 0 || permRes.granted || permRes.allFilesGranted)) {
            const localEntries = entriesRef.current.filter((e) => !e.id.startsWith('native:'));
            const combined = [...nativeScan.entries, ...localEntries].sort((a, b) => {
              const fCmp = compareFolderPaths(a.folderPath, b.folderPath);
              if (fCmp !== 0) return fCmp;
              return compareNatural(a.name, b.name);
            });
            const combinedFolders = Array.from(
              new Set([
                ...nativeScan.folders,
                ...localEntries.map((e) => e.folderPath).filter(Boolean),
              ])
            ).sort(compareFolderPaths);
            setEntries(combined);
            setFolders(combinedFolders);
            setNativeStorageConnected(true);
            pendingNativeScanRef.current = false;
            void saveCachedLibrarySnapshot(
              nativeScan.entries,
              nativeScan.folders,
              'native',
              nativeScan.rootName
            );
            setPermissions((prevPerms) => {
              const nextPerms: PermissionState = {
                ...prevPerms,
                musicAndAudio: true,
                photosAndVideos: true,
                allFilesAccess: true,
                realTimeSyncEnabled: true,
                displayOverOtherApps: Boolean(prevPerms.displayOverOtherApps && permRes.overlayGranted),
              };
              void savePermissions(nextPerms);
              return nextPerms;
            });
            const songCount = combined.filter((e) => e.category === 'audio').length;
            showToast(
              `Scanned ${songCount} song${songCount === 1 ? '' : 's'} across ${combinedFolders.length} folder${combinedFolders.length === 1 ? '' : 's'}`
            );
            return;
          }
          showToast('Allow storage access on your phone — scanning automatically when you return');
        } finally {
          setSyncing(false);
        }
        return;
      }

      if (rootHandle) {
        const ok = await verifyDirectoryPermission(rootHandle, true);
        if (ok) {
          await syncLiveDirectory(rootHandle);
          const songCount = entriesRef.current.filter((e) => e.category === 'audio').length;
          showToast(`Scanned ${songCount} song${songCount === 1 ? '' : 's'} in internal folder order`);
          return;
        }
      }

      if ('showDirectoryPicker' in window) {
        try {
          // @ts-expect-error showDirectoryPicker is standard File System Access API
          const dirHandle: FileSystemDirectoryHandle = await window.showDirectoryPicker({
            id: 'reckoning-all-things-root',
            mode: 'readwrite',
            startIn: 'music',
          });
          setRootHandle(dirHandle);
          await saveRootDirectoryHandle(dirHandle);
          setPermissions((prevPerms) => {
            const nextPerms: PermissionState = {
              ...prevPerms,
              musicAndAudio: true,
              photosAndVideos: true,
              allFilesAccess: true,
              realTimeSyncEnabled: true,
            };
            void savePermissions(nextPerms);
            return nextPerms;
          });
          await syncLiveDirectory(dirHandle);
          const songCount = entriesRef.current.filter((e) => e.category === 'audio').length;
          showToast(
            `Scanned "${dirHandle.name}": ${songCount} song${songCount === 1 ? '' : 's'} in folder order`
          );
          return;
        } catch (err) {
          const errName = (err as Error)?.name;
          if (errName === 'AbortError') return;
        }
      }

      if (onFallbackFolderTrigger) {
        onFallbackFolderTrigger();
      } else {
        setPermissionsOpen(true);
      }
    },
    [rootHandle, syncLiveDirectory, showToast]
  );

  // Auto-complete native internal storage & overlay permissions as soon as user returns from Android settings
  useEffect(() => {
    if (!isNativeAndroidStorageAvailable()) return;
    const onResume = () => {
      if (document.visibilityState === 'hidden') return;
      void (async () => {
        const perm = await checkNativeStoragePermissions();
        const justGrantedOverlay = pendingOverlayRequestRef.current && perm.overlayGranted;
        if (justGrantedOverlay) {
          pendingOverlayRequestRef.current = false;
        }
        setPermissions((prevPerms) => {
          const nextOverlay = justGrantedOverlay
            ? true
            : Boolean(perm.overlayGranted && prevPerms.displayOverOtherApps);
          const nextAllFiles = perm.allFilesGranted || prevPerms.allFilesAccess;
          const nextMusic = perm.granted || prevPerms.musicAndAudio;
          if (
            prevPerms.allFilesAccess === nextAllFiles &&
            prevPerms.musicAndAudio === nextMusic &&
            prevPerms.displayOverOtherApps === nextOverlay
          ) {
            return prevPerms;
          }
          const updated: PermissionState = {
            ...prevPerms,
            musicAndAudio: nextMusic,
            allFilesAccess: nextAllFiles,
            displayOverOtherApps: nextOverlay,
          };
          void savePermissions(updated);
          void setNativeFloatingOverlay(updated.displayOverOtherApps);
          return updated;
        });

        if ((pendingNativeScanRef.current || nativeStorageConnected) && (perm.granted || perm.allFilesGranted)) {
          pendingNativeScanRef.current = false;
          const nativeScan = await scanNativeInternalStorage({ includeVideos: false });
          if (nativeScan) {
            const localEntries = entriesRef.current.filter((e) => !e.id.startsWith('native:'));
            const combined = [...nativeScan.entries, ...localEntries].sort((a, b) => {
              const fCmp = compareFolderPaths(a.folderPath, b.folderPath);
              if (fCmp !== 0) return fCmp;
              return compareNatural(a.name, b.name);
            });
            const combinedFolders = Array.from(
              new Set([
                ...nativeScan.folders,
                ...localEntries.map((e) => e.folderPath).filter(Boolean),
              ])
            ).sort(compareFolderPaths);
            setEntries(combined);
            setFolders(combinedFolders);
            setNativeStorageConnected(true);
            void saveCachedLibrarySnapshot(
              nativeScan.entries,
              nativeScan.folders,
              'native',
              nativeScan.rootName
            );
          }
        }
      })();
    };
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    return () => {
      window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onResume);
    };
  }, [nativeStorageConnected]);

  // Connect live directory via Native Android Plugin OR File System Access API OR Fallback Folder Picker
  const handleConnectLiveFolder = async (onFallbackFolderTrigger?: () => void) => {
    if (isNativeAndroidStorageAvailable()) {
      pendingNativeScanRef.current = true;
      const permRes = await requestNativeStorageAccess(true);
      const nativeScan = await scanNativeInternalStorage({ includeVideos: false });
      if (nativeScan && (nativeScan.entries.length > 0 || permRes.granted || permRes.allFilesGranted)) {
        pendingNativeScanRef.current = false;
        const localEntries = entriesRef.current.filter((e) => !e.id.startsWith('native:'));
        const combined = [...nativeScan.entries, ...localEntries].sort((a, b) => {
          const fCmp = compareFolderPaths(a.folderPath, b.folderPath);
          if (fCmp !== 0) return fCmp;
          return compareNatural(a.name, b.name);
        });
        const combinedFolders = Array.from(
          new Set([
            ...nativeScan.folders,
            ...localEntries.map((e) => e.folderPath).filter(Boolean),
          ])
        ).sort(compareFolderPaths);
        setEntries(combined);
        setFolders(combinedFolders);
        setNativeStorageConnected(true);
        void saveCachedLibrarySnapshot(
          nativeScan.entries,
          nativeScan.folders,
          'native',
          nativeScan.rootName
        );
        const nextPerms: PermissionState = {
          ...permissions,
          musicAndAudio: true,
          photosAndVideos: true,
          allFilesAccess: true,
          realTimeSyncEnabled: true,
        };
        setPermissions(nextPerms);
        await savePermissions(nextPerms);
        setPermissionsOpen(false);
        showToast(`Connected Internal Storage (${nativeScan.entries.length} songs & files)`);
        return;
      }
      showToast('Allow storage permission in Android Settings, then return to auto-scan.');
      return;
    }

    if (!('showDirectoryPicker' in window)) {
      if (onFallbackFolderTrigger) {
        onFallbackFolderTrigger();
      } else {
        showToast('Use "Select Phone Folder" on this browser.');
      }
      return;
    }
    try {
      // @ts-expect-error showDirectoryPicker is standard File System Access API
      const dirHandle: FileSystemDirectoryHandle = await window.showDirectoryPicker({
        id: 'reckoning-all-things-root',
        mode: 'readwrite',
      });
      setRootHandle(dirHandle);
      await saveRootDirectoryHandle(dirHandle);
      const nextPerms: PermissionState = {
        ...permissions,
        musicAndAudio: true,
        photosAndVideos: true,
        allFilesAccess: true,
        realTimeSyncEnabled: true,
      };
      setPermissions(nextPerms);
      await savePermissions(nextPerms);
      await syncLiveDirectory(dirHandle);
      setPermissionsOpen(false);
      showToast(`THE RECONING OF ALL THINGS active on "${dirHandle.name}"`);
    } catch (err) {
      const errName = (err as Error)?.name;
      if (errName === 'AbortError') return;
      if (onFallbackFolderTrigger) {
        onFallbackFolderTrigger();
      } else {
        showToast('Use "Select Phone Folder" to grant storage access.');
      }
    }
  };

  const handleReconnectSavedFolder = async () => {
    if (!rootHandle) return;
    const ok = await verifyDirectoryPermission(rootHandle, true);
    if (ok) {
      await syncLiveDirectory(rootHandle);
      showToast('Reconnected internal storage');
    }
  };

  const handleRescanOriginalArtAndDates = useCallback(() => {
    scannedMetaIdsRef.current.clear();
    setMetaRescanTick((t) => t + 1);
    showToast('Re-scanning all songs for original artwork & file dates...');
  }, [showToast]);

  // Extract original art, dates & duration on newly uploaded/imported audio (and mark audiobooks ONLY when requested manually)
  const inspectAndLevelUploadedAudio = useCallback(
    async (
      uploadedEntries: DeviceFileEntry[],
      options?: { markAsAudiobook?: boolean }
    ) => {
      const audioOnly = uploadedEntries.filter((e) => e.category === 'audio');
      if (audioOnly.length === 0) return;

      const markAsAudiobook = Boolean(options?.markAsAudiobook);
      let addedAudiobookCount = 0;
      let lastAudiobookTitle = '';

      for (const entry of audioOnly) {
        const file = await resolveEntryFile(entry);
        if (!file) continue;
        const [parsed, dur] = await Promise.all([
          parseAudioFileTags(file),
          probeAudioDuration(file),
        ]);
        const existing = trackRecordsRef.current[entry.id];
        const finalDur = dur > 0 ? dur : existing?.duration || 0;
        const title = existing?.title || parsed.title || entry.name.replace(/\.[^.]+$/, '');
        const fileDate =
          preservedOriginalDatesRef.current[entry.name] ||
          existing?.originalFileDate ||
          (entry.lastModified > 0 ? entry.lastModified : existing?.addedAt || Date.now());

        const updated: StoredTrackRecord = {
          ...existing,
          id: entry.id,
          title,
          artist:
            existing?.artist && existing.artist !== '<unknown>'
              ? existing.artist
              : parsed.artist || '<unknown>',
          album:
            existing?.album || parsed.album || entry.folderPath.split('/').pop() || '',
          genre: existing?.genre ? existing.genre : parsed.genre || '',
          year: existing?.year ?? parsed.year,
          duration: finalDur,
          coverBlob: existing?.hasCustomCover
            ? existing.coverBlob
            : parsed.coverBlob || existing?.coverBlob,
          hasCustomCover: existing?.hasCustomCover || false,
          playCount: existing?.playCount || 0,
          lastPlayedAt: existing?.lastPlayedAt || 0,
          addedAt: fileDate,
          originalFileDate: fileDate,
          metaParserVersion: CURRENT_META_PARSER_VERSION,
          isFavorite: existing?.isFavorite || false,
          resumePositionSec: existing?.resumePositionSec || 0,
          completed: existing?.completed || false,
          bookmarks: existing?.bookmarks,
          isAudiobook: markAsAudiobook ? true : Boolean(existing?.isAudiobook),
        };
        await saveTrackRecord(updated);
        scannedMetaIdsRef.current.add(entry.id);
        trackRecordsRef.current = { ...trackRecordsRef.current, [entry.id]: updated };
        setTrackRecords((prev) => ({ ...prev, [entry.id]: updated }));

        if (markAsAudiobook) {
          addedAudiobookCount += 1;
          lastAudiobookTitle = title;
        }
      }

      if (markAsAudiobook) {
        if (addedAudiobookCount === 1) {
          showToast(`Added "${lastAudiobookTitle}" to Audiobooks`);
        } else if (addedAudiobookCount > 1) {
          showToast(`Added ${addedAudiobookCount} files to Audiobooks`);
        }
      }
    },
    [showToast]
  );

  // Mobile fallback folder picker (scans songs/audiobooks/PDFs/art — skips phone videos)
  const handlePickFallbackDirectory = async (files: FileList) => {
    void requestPersistentStorage();
    const nonVideoFiles = Array.from(files).filter(
      (f) => categorizeFile(f.name, f.type) !== 'video'
    );
    for (const f of nonVideoFiles) {
      if (f.lastModified > 0) {
        preservedOriginalDatesRef.current[f.name] = f.lastModified;
      }
    }
    const { entries: nextEntries, folders: nextFolders, fallbackRecords } =
      await fileListToEntriesAsync(nonVideoFiles);
    await saveFallbackFilesBatch(fallbackRecords);
    const scanNow = Date.now();
    const newScanRecs: Record<string, StoredTrackRecord> = {};
    for (const e of nextEntries) {
      if (e.category === 'audio' && !trackRecordsRef.current[e.id]) {
        const origDate = e.lastModified > 0 ? e.lastModified : scanNow;
        const rec: StoredTrackRecord = {
          id: e.id,
          title: e.name.replace(/\.[^.]+$/, ''),
          artist: '<unknown>',
          album: e.folderPath.split('/').pop() || '',
          genre: '',
          duration: 0,
          playCount: 0,
          lastPlayedAt: 0,
          addedAt: origDate,
          originalFileDate: origDate,
          importedAt: scanNow,
          isFavorite: false,
        };
        void saveTrackRecord(rec);
        newScanRecs[e.id] = rec;
      }
    }
    if (Object.keys(newScanRecs).length > 0) {
      trackRecordsRef.current = { ...trackRecordsRef.current, ...newScanRecs };
      setTrackRecords((prev) => ({ ...prev, ...newScanRecs }));
    }
    setEntries((prev) => {
      const map = new Map(prev.map((p) => [p.id, p]));
      for (const e of nextEntries) map.set(e.id, e);
      return Array.from(map.values()).sort((a, b) => {
        const fCmp = compareFolderPaths(a.folderPath, b.folderPath);
        if (fCmp !== 0) return fCmp;
        return compareNatural(a.name, b.name);
      });
    });
    setFolders((prev) => Array.from(new Set([...prev, ...nextFolders])).sort(compareFolderPaths));
    const nextPerms: PermissionState = {
      ...permissions,
      musicAndAudio: true,
      photosAndVideos: true,
      allFilesAccess: true,
      realTimeSyncEnabled: true,
    };
    setPermissions(nextPerms);
    await savePermissions(nextPerms);
    setPermissionsOpen(false);
    const audioCount = nextEntries.filter((e) => e.category === 'audio').length;
    showToast(
      audioCount > 0
        ? `Added ${audioCount} song(s) across ${nextFolders.length || 1} folder(s) — saved permanently`
        : `Saved ${nextEntries.length} non-video files with original dates`
    );
    void inspectAndLevelUploadedAudio(nextEntries);
  };

  const handlePickMultipleFiles = async (
    files: FileList,
    targetFolder?: string,
    options?: { allowVideos?: boolean; markAsAudiobook?: boolean }
  ) => {
    void requestPersistentStorage();
    const allowVideos = Boolean(options?.allowVideos);
    const markAsAudiobook = Boolean(options?.markAsAudiobook);
    const cleanTarget = targetFolder && targetFolder !== 'Internal Storage' ? targetFolder : '';
    const filteredFiles = allowVideos
      ? Array.from(files)
      : Array.from(files).filter((f) => categorizeFile(f.name, f.type) !== 'video');
    if (filteredFiles.length === 0) {
      showToast('Videos are not added automatically — add videos manually in the Videos tab');
      return;
    }
    for (const f of filteredFiles) {
      if (f.lastModified > 0) {
        preservedOriginalDatesRef.current[f.name] = f.lastModified;
      }
    }
    const { entries: nextEntries, folders: nextFolders, fallbackRecords } =
      await fileListToEntriesAsync(filteredFiles, cleanTarget);

    await saveFallbackFilesBatch(fallbackRecords);

    const now = Date.now();
    for (const e of nextEntries) {
      const originalDate = e.lastModified > 0 ? e.lastModified : now;
      if (e.category === 'audio') {
        const existing = trackRecordsRef.current[e.id];
        if (!existing || (markAsAudiobook && !existing.isAudiobook)) {
          const rec: StoredTrackRecord = {
            ...existing,
            id: e.id,
            title: existing?.title || e.name.replace(/\.[^.]+$/, ''),
            artist: existing?.artist || '<unknown>',
            album: existing?.album || e.folderPath.split('/').pop() || '',
            genre: existing?.genre || '',
            duration: existing?.duration || 0,
            playCount: existing?.playCount || 0,
            lastPlayedAt: existing?.lastPlayedAt || 0,
            addedAt: existing?.addedAt || originalDate,
            originalFileDate: existing?.originalFileDate || originalDate,
            importedAt: existing?.importedAt || now,
            isFavorite: existing?.isFavorite || false,
            isAudiobook: markAsAudiobook ? true : Boolean(existing?.isAudiobook),
          };
          void saveTrackRecord(rec);
          trackRecordsRef.current = { ...trackRecordsRef.current, [e.id]: rec };
          setTrackRecords((prev) => ({ ...prev, [e.id]: rec }));
        }
      } else if (e.category === 'pdf' && !pdfStatesRef.current[e.id]) {
        const st: PdfDocState = {
          id: e.id,
          starred: false,
          lastOpenedAt: 0,
          addedAt: originalDate,
          currentPage: 1,
          totalPages: 0,
          zoom: 1,
        };
        void savePdfState(st);
        setPdfStates((prev) => (prev[e.id] ? prev : { ...prev, [e.id]: st }));
      }
    }
    setEntries((prev) => {
      const map = new Map(prev.map((p) => [p.id, p]));
      for (const e of nextEntries) map.set(e.id, e);
      return Array.from(map.values()).sort((a, b) => {
        const fCmp = compareFolderPaths(a.folderPath, b.folderPath);
        if (fCmp !== 0) return fCmp;
        return compareNatural(a.name, b.name);
      });
    });
    setFolders((prev) => Array.from(new Set([...prev, ...nextFolders])).sort(compareFolderPaths));
    const nextPerms: PermissionState = {
      ...permissions,
      musicAndAudio: true,
      allFilesAccess: true,
    };
    setPermissions(nextPerms);
    await savePermissions(nextPerms);
    setPermissionsOpen(false);
    showToast(
      markAsAudiobook
        ? `Added ${nextEntries.filter((e) => e.category === 'audio').length} audiobook(s)`
        : cleanTarget
          ? `Saved ${nextEntries.length} file(s) inside "${cleanTarget}"`
          : `Saved ${nextEntries.length} file(s) keeping folders & dates`
    );
    void inspectAndLevelUploadedAudio(nextEntries, { markAsAudiobook });
  };

  const handleTogglePermission = (key: keyof PermissionState) => {
    const nextVal = !permissions[key];
    if (key === 'allFilesAccess' && nextVal && isNativeAndroidStorageAvailable()) {
      void requestNativeStorageAccess(true);
    }
    const next = { ...permissions, [key]: nextVal };
    setPermissions(next);
    void savePermissions(next);
  };

  const handleToggleDisplayOverOtherApps = async () => {
    if (isNativeAndroidStorageAvailable()) {
      const status = await checkNativeStoragePermissions();
      if (!status.overlayGranted) {
        pendingOverlayRequestRef.current = true;
        await requestNativeOverlayPermission();
        showToast('Enable "Display over other apps" for Symphony No. 9 in Settings');
        return;
      }
    }
    const nextVal = !permissions.displayOverOtherApps;
    const next = { ...permissions, displayOverOtherApps: nextVal };
    setPermissions(next);
    await savePermissions(next);
    await setNativeFloatingOverlay(nextVal);
    showToast(
      nextVal ? 'Floating mini-player enabled over other apps' : 'Floating mini-player disabled'
    );
  };

  const handleClearAllUploadedData = async () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
    }
    if (currentObjectUrlRef.current) {
      URL.revokeObjectURL(currentObjectUrlRef.current);
      currentObjectUrlRef.current = null;
    }
    setIsPlaying(false);
    setCurrentTrackId(null);
    setCurrentTime(0);
    setDuration(0);
    setQueueIds([]);
    setEntries([]);
    setFolders([]);
    setTrackRecords({});
    trackRecordsRef.current = {};
    setPlaylists([]);
    setPdfStates({});
    setWallpapers([]);
    setRootHandle(null);
    setNativeStorageConnected(false);
    scannedMetaIdsRef.current.clear();
    void clearAndroidMediaNotification();
    await clearAllUploadedLibraryData();
    showToast('Deleted all uploaded songs, videos, PDFs, and cached library data');
  };

  const handleExportLibraryBackup = async () => {
    try {
      const json = await exportLibraryBackup();
      const dateStamp = new Date().toISOString().slice(0, 10);
      const fileName = `symphony-no-9-backup-${dateStamp}.json`;

      if (isNativeAndroidStorageAvailable()) {
        const res = await saveNativeDownloadFile(fileName, json, 'application/json');
        if (res.saved) {
          showToast(`Backup saved to ${res.location || fileName}`);
          return;
        }
      }

      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      showToast(`Exported backup (${fileName})`);
    } catch {
      showToast('Could not export library backup');
    }
  };

  const handleImportLibraryBackup = async (file: File) => {
    try {
      const text = await file.text();
      const summary = await importLibraryBackup(text);
      const [
        perms,
        records,
        pls,
        wpCfg,
        pdfs,
        pdfTheme,
        links,
        customReaders,
        activeReaderId,
        gestureCfg,
        savedTtsUrl,
      ] = await Promise.all([
        loadPermissions(),
        loadAllTrackRecords(),
        loadPlaylists(),
        loadWallpaperConfig(),
        loadPdfStates(),
        loadActivePdfTheme(),
        loadSavedLinks(),
        loadCustomVoiceReaders(),
        loadActiveVoiceReaderId(),
        loadGestureLockSettings(),
        loadTtsServerUrl(),
      ]);
      trackRecordsRef.current = records;
      setPermissions(perms);
      setTrackRecords(records);
      setPlaylists(pls);
      setWallpaperConfig(wpCfg);
      setPdfStates(pdfs);
      setActivePdfTheme(pdfTheme);
      setSavedLinks(links);
      setCustomVoiceReaders(customReaders);
      setActiveVoiceReaderId(activeReaderId);
      setGestureLockSettings(gestureCfg);
      setTtsServerUrl(savedTtsUrl);
      showToast(
        `Restored ${summary.playlistsRestored} playlist(s), ${summary.tracksRestored} track(s), and ${summary.pdfsRestored} PDF state(s)`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not restore backup file');
    }
  };

  const persistAudiobookProgress = useCallback(
    (trackId: string | null, posSec: number, durSec: number, forceCompleted = false) => {
      if (!trackId) return;
      const existing = trackRecordsRef.current[trackId];
      if (!existing?.isAudiobook) return;
      const knownDur = durSec > 0 ? durSec : existing?.duration || 0;

      const isNearEnd = forceCompleted || (knownDur > 0 && posSec >= knownDur - 4);
      const nextResume = isNearEnd ? 0 : Math.max(0, Math.floor(posSec));
      const nextCompleted = isNearEnd ? true : false;
      const entry = audioEntriesRef.current.find((e) => e.id === trackId);

      const updated: StoredTrackRecord = {
        ...existing,
        id: trackId,
        title: existing?.title || entry?.name.replace(/\.[^.]+$/, '') || 'Audiobook',
        artist: existing?.artist || '<unknown>',
        album: existing?.album || entry?.folderPath.split('/').pop() || '',
        genre: existing?.genre || '',
        duration: knownDur,
        playCount: existing?.playCount || 0,
        lastPlayedAt: existing?.lastPlayedAt || Date.now(),
        addedAt: existing?.addedAt || entry?.lastModified || Date.now(),
        isFavorite: existing?.isFavorite || false,
        resumePositionSec: nextResume,
        completed: nextCompleted,
        bookmarks: existing?.bookmarks,
      };
      trackRecordsRef.current = { ...trackRecordsRef.current, [trackId]: updated };
      setTrackRecords((prev) => ({ ...prev, [trackId]: updated }));
      void saveTrackRecord(updated);
    },
    []
  );

  const fallbackUniversalDecodeTrack = useCallback(
    async (trackId: string) => {
      if (universalAudioAttemptedRef.current.has(trackId)) return;
      universalAudioAttemptedRef.current.add(trackId);
      const target = audioEntriesRef.current.find((e) => e.id === trackId);
      if (!target) return;

      const mySeq = ++playSeqRef.current;
      universalAudioAbortRef.current?.abort();
      const ac = new AbortController();
      universalAudioAbortRef.current = ac;

      const toastTimer = window.setTimeout(() => {
        if (playSeqRef.current === mySeq && !ac.signal.aborted) {
          showToast('Decoding audio format...');
        }
      }, 350);

      try {
        const decoded = await prepareUniversalAudioPlayback(target, { signal: ac.signal });
        window.clearTimeout(toastTimer);
        if (ac.signal.aborted || playSeqRef.current !== mySeq) return;

        if (!audioRef.current) audioRef.current = new Audio();
        const audio = audioRef.current;
        const blobUrl = URL.createObjectURL(decoded.blob);
        if (currentObjectUrlRef.current) {
          URL.revokeObjectURL(currentObjectUrlRef.current);
        }
        currentObjectUrlRef.current = blobUrl;

        const prev = trackRecordsRef.current[trackId];
        const isBook = Boolean(prev?.isAudiobook);
        audio.src = blobUrl;
        audio.volume = volumeRef.current;
        audio.playbackRate = isBook ? audiobookSpeedRef.current : 1;
        setCurrentTrackId(trackId);
        if (decoded.durationSec > 0) {
          setDuration(decoded.durationSec);
        }

        await audio.play();
        if (playSeqRef.current !== mySeq) return;
        setIsPlaying(true);

        if (
          decoded.durationSec > 0 ||
          decoded.title ||
          decoded.artist ||
          decoded.album ||
          decoded.genre ||
          decoded.year !== undefined
        ) {
          const updated: StoredTrackRecord = {
            ...prev,
            id: trackId,
            title: prev?.title || decoded.title || target.name.replace(/\.[^.]+$/, ''),
            artist:
              prev?.artist && prev.artist !== '<unknown>'
                ? prev.artist
                : decoded.artist || '<unknown>',
            album: prev?.album || decoded.album || target.folderPath.split('/').pop() || '',
            genre: prev?.genre || decoded.genre || '',
            year: prev?.year ?? decoded.year,
            duration:
              prev?.duration && prev.duration > 0 ? prev.duration : decoded.durationSec || 0,
            playCount: prev?.playCount || 1,
            lastPlayedAt: prev?.lastPlayedAt || Date.now(),
            addedAt: prev?.addedAt || target.lastModified || Date.now(),
            isFavorite: prev?.isFavorite || false,
          };
          trackRecordsRef.current = { ...trackRecordsRef.current, [trackId]: updated };
          setTrackRecords((r) => ({ ...r, [trackId]: updated }));
          void saveTrackRecord(updated);
        }
      } catch (err) {
        window.clearTimeout(toastTimer);
        if (ac.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        if (playSeqRef.current === mySeq) {
          setIsPlaying(false);
          showToast(err instanceof Error ? err.message : 'Unable to play this audio format.');
        }
      }
    },
    [showToast]
  );

  const cancelVolumeFade = useCallback(() => {
    if (fadeRafRef.current !== null) {
      cancelAnimationFrame(fadeRafRef.current);
      fadeRafRef.current = null;
    }
    fadingOutRef.current = false;
  }, []);

  const getTargetPlaybackVolume = useCallback(() => {
    const base = Math.min(1, Math.max(0, volumeRef.current));
    return focusDuckRef.current ? base * 0.25 : base;
  }, []);

  const isAudioEffectivelyMuted = useCallback(() => {
    return volumeRef.current <= 0.001 || nativeSystemMutedRef.current;
  }, []);

  const animateAudioVolume = useCallback(
    (fromVol: number, toVol: number, durationMs: number, onComplete?: () => void) => {
      cancelVolumeFade();
      const audio = audioRef.current;
      if (!audio) {
        onComplete?.();
        return;
      }
      const clampedFrom = Math.min(1, Math.max(0, fromVol));
      const clampedTo = Math.min(1, Math.max(0, toVol));
      if (durationMs <= 30 || Math.abs(clampedFrom - clampedTo) < 0.005) {
        audio.volume = clampedTo;
        onComplete?.();
        return;
      }

      audio.volume = clampedFrom;
      const startTime = performance.now();
      const step = (now: number) => {
        const currentAudio = audioRef.current;
        if (!currentAudio) {
          fadeRafRef.current = null;
          fadingOutRef.current = false;
          return;
        }
        const elapsed = now - startTime;
        const progress = Math.min(1, Math.max(0, elapsed / durationMs));
        currentAudio.volume = clampedFrom + (clampedTo - clampedFrom) * progress;
        if (progress < 1) {
          fadeRafRef.current = requestAnimationFrame(step);
        } else {
          fadeRafRef.current = null;
          fadingOutRef.current = false;
          onComplete?.();
        }
      };
      fadeRafRef.current = requestAnimationFrame(step);
    },
    [cancelVolumeFade]
  );

  const playAudioWithFade = useCallback(
    async (options?: { skipFadeIn?: boolean }) => {
      const audio = audioRef.current;
      if (!audio) return;
      if (audioSettingsRef.current.disallowPlayAtZeroVolume && isAudioEffectivelyMuted()) {
        showToast('Volume is 0 — raise volume to play');
        return;
      }
      pausedByMuteRef.current = false;
      pausedByFocusRef.current = false;
      const wasFadingOut = fadingOutRef.current;
      cancelVolumeFade();
      resumeAudioDspIfAttached(audio);
      syncAudioDsp(audio, audioSettingsRef.current);

      const targetVol = getTargetPlaybackVolume();
      const fadeInMs =
        options?.skipFadeIn || !audioSettingsRef.current.fadeInEnabled
          ? 0
          : audioSettingsRef.current.fadeInMs;
      const startVol = wasFadingOut
        ? Math.min(targetVol, audio.volume)
        : fadeInMs > 0 && targetVol > 0
          ? 0
          : targetVol;

      audio.volume = startVol;
      await audio.play();
      if (fadeInMs > 0 && targetVol > startVol) {
        animateAudioVolume(startVol, targetVol, fadeInMs);
      } else {
        audio.volume = targetVol;
      }
    },
    [animateAudioVolume, cancelVolumeFade, getTargetPlaybackVolume, isAudioEffectivelyMuted, showToast]
  );

  const pauseAudioWithFade = useCallback(
    (options?: { immediate?: boolean }) => {
      const audio = audioRef.current;
      if (!audio || audio.paused) return;
      const fadeOutMs =
        options?.immediate || !audioSettingsRef.current.fadeOutEnabled
          ? 0
          : audioSettingsRef.current.fadeOutMs;
      if (fadeOutMs <= 30 || audio.volume <= 0.01) {
        cancelVolumeFade();
        audio.pause();
        audio.volume = getTargetPlaybackVolume();
        return;
      }
      const startVol = audio.volume;
      animateAudioVolume(startVol, 0, fadeOutMs, () => {
        const currentAudio = audioRef.current;
        if (currentAudio && !currentAudio.paused) {
          currentAudio.pause();
        }
        if (currentAudio) {
          currentAudio.volume = getTargetPlaybackVolume();
        }
      });
      // animateAudioVolume calls cancelVolumeFade() before scheduling; mark fade-out active
      fadingOutRef.current = true;
    },
    [animateAudioVolume, cancelVolumeFade, getTargetPlaybackVolume]
  );

  const handleUpdateAudioSettings = useCallback(
    (next: AudioEngineSettings) => {
      audioSettingsRef.current = next;
      setAudioSettings(next);
      saveAudioEngineSettings(next);
      syncAudioDsp(audioRef.current, next);
      void setNativeAudioFocusConfig(next.audioFocusLevel, Boolean(audioRef.current && !audioRef.current.paused));
    },
    []
  );

  useEffect(() => {
    syncAudioDsp(audioRef.current, audioSettings);
    void setNativeAudioFocusConfig(audioSettings.audioFocusLevel, isPlaying);
  }, [audioSettings, isPlaying]);

  useEffect(() => {
    return () => {
      cancelVolumeFade();
      const pre = gaplessPreloadRef.current;
      if (pre?.isObjectUrl) {
        URL.revokeObjectURL(pre.srcUrl);
      }
      gaplessPreloadRef.current = null;
    };
  }, [cancelVolumeFade]);

  // Monitor Android hardware media volume so mute/unmute guards work with physical volume buttons
  useEffect(() => {
    if (!isNativeAndroidStorageAvailable()) return;
    let active = true;
    void getNativeSystemVolume().then((info) => {
      if (active && info.available) {
        nativeSystemMutedRef.current = info.isMuted;
      }
    });
    const unsubscribe = subscribeNativeSystemVolume((info) => {
      if (!active) return;
      nativeSystemMutedRef.current = info.isMuted;
      const mutedNow = volumeRef.current <= 0.001 || info.isMuted;
      const audio = audioRef.current;
      if (mutedNow) {
        if (audioSettingsRef.current.pauseWhenMuted && audio && !audio.paused) {
          pausedByMuteRef.current = true;
          pauseAudioWithFade({ immediate: true });
        }
      } else if (audioSettingsRef.current.resumeWhenUnmuted && pausedByMuteRef.current) {
        if (audio && audio.paused && currentTrackIdRef.current) {
          pausedByMuteRef.current = false;
          void playAudioWithFade();
        }
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [pauseAudioWithFade, playAudioWithFade]);

  // Audio playback controls — instant streaming playback & universal offline codec fallback
  const playTrackById = useCallback(
    async (
      trackId: string,
      queueListIds?: string[],
      options?: { startAtSec?: number; restart?: boolean; gaplessAdvance?: boolean }
    ) => {
      const target = audioEntries.find((e) => e.id === trackId);
      if (!target) return;

      if (audioSettingsRef.current.disallowPlayAtZeroVolume && isAudioEffectivelyMuted()) {
        showToast('Volume is 0 — raise volume to play');
        return;
      }

      const mySeq = ++playSeqRef.current;
      universalAudioAbortRef.current?.abort();
      universalAudioAbortRef.current = null;
      gaplessTriggeredIdRef.current = null;
      pausedByMuteRef.current = false;
      pausedByFocusRef.current = false;

      // Save outgoing audiobook progress before switching tracks
      if (currentTrackIdRef.current && audioRef.current) {
        const outgoingId = currentTrackIdRef.current;
        const outDur = Number.isFinite(audioRef.current.duration)
          ? audioRef.current.duration
          : trackRecordsRef.current[outgoingId]?.duration || 0;
        persistAudiobookProgress(outgoingId, audioRef.current.currentTime || 0, outDur);
      }

      if (queueListIds && queueListIds.length > 0) {
        setQueueIds(queueListIds);
      } else if (!queueIds.includes(trackId)) {
        setQueueIds((prev) => [...prev, trackId]);
      }

      const ext = getExtension(target.name);
      const decoderChoice = audioSettingsRef.current.decoder;
      const needsUniversalFirst =
        decoderChoice === 'ffmpeg'
          ? true
          : decoderChoice === 'system'
            ? isTrackerModuleExtension(ext) || isMidiExtension(ext)
            : shouldPreferUniversalAudioDecode(target);

      let srcUrl: string | null = null;
      let resolvedFileDirect: File | null = null;
      let universalDecoded: Awaited<ReturnType<typeof prepareUniversalAudioPlayback>> | null = null;
      let usedPreload = false;

      if (gaplessPreloadRef.current?.trackId === trackId) {
        srcUrl = gaplessPreloadRef.current.srcUrl;
        usedPreload = true;
        gaplessPreloadRef.current = null;
      } else if (gaplessPreloadRef.current) {
        if (gaplessPreloadRef.current.isObjectUrl) {
          URL.revokeObjectURL(gaplessPreloadRef.current.srcUrl);
        }
        gaplessPreloadRef.current = null;
      }

      if (!usedPreload) {
        if (needsUniversalFirst) {
          universalAudioAttemptedRef.current.add(trackId);
          const ac = new AbortController();
          universalAudioAbortRef.current = ac;
          const toastTimer = window.setTimeout(() => {
            if (playSeqRef.current === mySeq && !ac.signal.aborted) {
              showToast('Decoding audio format...');
            }
          }, 350);
          try {
            universalDecoded = await prepareUniversalAudioPlayback(target, { signal: ac.signal });
          } catch (err) {
            window.clearTimeout(toastTimer);
            if (
              ac.signal.aborted ||
              (err instanceof DOMException && err.name === 'AbortError') ||
              playSeqRef.current !== mySeq
            ) {
              return;
            }
            showToast(err instanceof Error ? err.message : 'Unable to decode audio file.');
            setIsPlaying(false);
            return;
          }
          window.clearTimeout(toastTimer);
          if (ac.signal.aborted || playSeqRef.current !== mySeq) return;
          srcUrl = URL.createObjectURL(universalDecoded.blob);
        } else if (target.nativeUrl) {
          // Stream directly from Android storage URL in 0ms without downloading multi-MB blobs
          srcUrl = target.nativeUrl;
        } else if (target.file) {
          resolvedFileDirect = target.file;
          srcUrl = URL.createObjectURL(target.file);
        } else {
          resolvedFileDirect = await resolveEntryFile(target);
          if (playSeqRef.current !== mySeq) return;
          if (!resolvedFileDirect) {
            showToast('Unable to read audio file.');
            return;
          }
          srcUrl = URL.createObjectURL(resolvedFileDirect);
        }
      }

      if (!srcUrl) return;

      if (!audioRef.current) {
        audioRef.current = new Audio();
      }
      const audio = audioRef.current;
      if (currentObjectUrlRef.current && currentObjectUrlRef.current !== srcUrl) {
        URL.revokeObjectURL(currentObjectUrlRef.current);
        currentObjectUrlRef.current = null;
      }
      if (srcUrl.startsWith('blob:')) {
        currentObjectUrlRef.current = srcUrl;
      }

      const prev = trackRecordsRef.current[trackId];
      const knownDur =
        prev?.duration && prev.duration > 0
          ? prev.duration
          : universalDecoded?.durationSec || 0;
      const isBook = Boolean(prev?.isAudiobook);
      let resumeTarget: number | null = null;
      if (options?.restart) {
        resumeTarget = 0;
      } else if (typeof options?.startAtSec === 'number') {
        resumeTarget = Math.max(0, options.startAtSec);
      } else if (
        isBook &&
        !prev?.completed &&
        (prev?.resumePositionSec || 0) > 5 &&
        (knownDur <= 0 || (prev?.resumePositionSec || 0) < knownDur - 5)
      ) {
        resumeTarget = prev!.resumePositionSec!;
      }
      pendingSeekRef.current = resumeTarget;

      const activeSpeed = isBook ? audiobookSpeed : audioSettingsRef.current.playbackSpeed;
      audio.src = srcUrl;
      audio.playbackRate = activeSpeed;
      if ('preservesPitch' in audio) {
        audio.preservesPitch = audioSettingsRef.current.preservePitch;
      }
      setCurrentTrackId(trackId);
      setDuration(knownDur > 0 ? knownDur : 0);
      setCurrentTime(resumeTarget ?? 0);

      // Immediately post notification right at click time (zero wait for async tag parsing)
      const immediateTitle =
        prev?.title || universalDecoded?.title || target.name.replace(/\.[^.]+$/, '');
      const immediateArtist = prev?.artist || universalDecoded?.artist || '<unknown>';
      const immediateAlbum =
        prev?.album || universalDecoded?.album || target.folderPath.split('/').pop() || '';
      const cachedArt = getCachedLockScreenArtworkDataUrl(prev?.coverBlob);
      const decoderModeCode: 'HW' | 'SW' =
        audioSettingsRef.current.decoder === 'ffmpeg' ? 'SW' : 'HW';
      void configureNativeMediaController({
        preferHardwareDecoder: decoderModeCode === 'HW',
        decoderMode: decoderModeCode,
        isVideo: false,
        title: immediateTitle,
      });
      void requestVideoHardwareAcceleration({
        keepScreenOn: false,
        preferHighRes: true,
      });
      void syncAndroidMediaNotification({
        title: immediateTitle,
        artist: immediateArtist,
        album: immediateAlbum,
        isPlaying: true,
        isFavorite: Boolean(prev?.isFavorite),
        durationSec: knownDur,
        positionSec: resumeTarget ?? 0,
        playbackRate: activeSpeed,
        artworkDataUrl: cachedArt,
      });

      try {
        await playAudioWithFade({ skipFadeIn: Boolean(options?.gaplessAdvance) });
        if (playSeqRef.current !== mySeq) return;
        if (pendingSeekRef.current !== null && audio.readyState >= 1) {
          audio.currentTime = pendingSeekRef.current;
          setCurrentTime(pendingSeekRef.current);
          pendingSeekRef.current = null;
        }
        setIsPlaying(true);
      } catch (playErr) {
        if (playSeqRef.current !== mySeq) return;
        const isAbort = playErr instanceof DOMException && playErr.name === 'AbortError';
        if (!isAbort && !needsUniversalFirst && !universalAudioAttemptedRef.current.has(trackId)) {
          void fallbackUniversalDecodeTrack(trackId);
          return;
        }
        setIsPlaying(false);
      }

      // Extract real album art & duration asynchronously without delaying audio or notification
      let resolvedCover = prev?.coverBlob;
      let resolvedTitle = prev?.title || universalDecoded?.title;
      let resolvedArtist =
        prev?.artist && prev.artist !== '<unknown>'
          ? prev.artist
          : universalDecoded?.artist || prev?.artist;
      let resolvedAlbum = prev?.album || universalDecoded?.album;
      let resolvedGenre = prev?.genre || universalDecoded?.genre;
      let resolvedYear = prev?.year ?? universalDecoded?.year;
      let resolvedLyrics = prev?.lyrics;
      let resolvedDur =
        knownDur > 0
          ? knownDur
          : Number.isFinite(audio.duration) && audio.duration > 0
            ? audio.duration
            : 0;

      const needsFreshMeta = (prev?.metaParserVersion ?? 0) < CURRENT_META_PARSER_VERSION;
      if (!resolvedCover || !resolvedDur || resolvedDur <= 0 || needsFreshMeta || !resolvedLyrics) {
        if (target.nativePath && isNativeAndroidStorageAvailable()) {
          const nativeMeta = await getNativeAudioMetadata(target.nativePath);
          if (nativeMeta) {
            if (!resolvedTitle && nativeMeta.title) resolvedTitle = nativeMeta.title;
            if ((!resolvedArtist || resolvedArtist === '<unknown>') && nativeMeta.artist) {
              resolvedArtist = nativeMeta.artist;
            }
            if (!resolvedAlbum && nativeMeta.album) resolvedAlbum = nativeMeta.album;
            if (!resolvedGenre && nativeMeta.genre) resolvedGenre = nativeMeta.genre;
            if (resolvedYear === undefined && nativeMeta.year !== undefined) {
              resolvedYear = nativeMeta.year;
            }
            if (nativeMeta.durationSec && nativeMeta.durationSec > 0) {
              resolvedDur = nativeMeta.durationSec;
            }
            if ((!resolvedCover || needsFreshMeta) && !prev?.hasCustomCover && nativeMeta.artworkDataUrl) {
              resolvedCover = await dataUrlToBlob(nativeMeta.artworkDataUrl);
            }
          }
          if (!resolvedLyrics && needsFreshMeta) {
            const nativeFile = resolvedFileDirect || (await resolveEntryFile(target));
            if (nativeFile) {
              const pNativeTags = await parseAudioFileTags(nativeFile).catch(() => null);
              if (pNativeTags?.lyrics) resolvedLyrics = pNativeTags.lyrics;
            }
          }
        } else if (!needsUniversalFirst) {
          const fileForTags = resolvedFileDirect || (await resolveEntryFile(target));
          if (fileForTags) {
            const [parsed, probed] = await Promise.all([
              !resolvedCover || needsFreshMeta || !resolvedLyrics
                ? parseAudioFileTags(fileForTags)
                : Promise.resolve({}),
              !resolvedDur || resolvedDur <= 0
                ? probeAudioDuration(fileForTags)
                : Promise.resolve(resolvedDur),
            ]);
            const pTags = parsed as {
              title?: string;
              artist?: string;
              album?: string;
              genre?: string;
              year?: number;
              lyrics?: string;
              coverBlob?: Blob;
            };
            if ((!resolvedCover || needsFreshMeta) && !prev?.hasCustomCover && pTags.coverBlob) {
              resolvedCover = pTags.coverBlob;
            }
            if (probed > 0) resolvedDur = probed;
            if (!resolvedTitle && pTags.title) resolvedTitle = pTags.title;
            if ((!resolvedArtist || resolvedArtist === '<unknown>') && pTags.artist) {
              resolvedArtist = pTags.artist;
            }
            if (!resolvedAlbum && pTags.album) resolvedAlbum = pTags.album;
            if (!resolvedGenre && pTags.genre) resolvedGenre = pTags.genre;
            if (resolvedYear === undefined && pTags.year !== undefined) resolvedYear = pTags.year;
            if (!resolvedLyrics && pTags.lyrics) resolvedLyrics = pTags.lyrics;
          }
        }

        if (!resolvedCover && !prev?.hasCustomCover) {
          const folderImg = findFolderCoverEntry(
            entriesRef.current.filter((e) => e.category === 'image' && e.folderPath === target.folderPath)
          );
          if (folderImg) {
            resolvedCover = (await resolveEntryFile(folderImg)) || undefined;
          }
        }
      }

      if (resolvedDur > 0 && currentTrackIdRef.current === trackId) {
        setDuration(resolvedDur);
      }

      const updated: StoredTrackRecord = {
        ...prev,
        id: trackId,
        title: resolvedTitle || target.name.replace(/\.[^.]+$/, ''),
        artist: resolvedArtist || '<unknown>',
        album: resolvedAlbum || target.folderPath.split('/').pop() || '',
        genre: resolvedGenre || '',
        year: resolvedYear,
        lyrics: resolvedLyrics,
        duration: resolvedDur,
        coverBlob: resolvedCover,
        hasCustomCover: prev?.hasCustomCover,
        metaParserVersion: CURRENT_META_PARSER_VERSION,
        playCount: (prev?.playCount || 0) + 1,
        lastPlayedAt: Date.now(),
        addedAt: prev?.addedAt || target.lastModified,
        isFavorite: prev?.isFavorite || false,
        resumePositionSec: options?.restart ? 0 : prev?.resumePositionSec || 0,
        completed: options?.restart ? false : prev?.completed || false,
        bookmarks: prev?.bookmarks,
      };
      trackRecordsRef.current = { ...trackRecordsRef.current, [trackId]: updated };
      await saveTrackRecord(updated);
      setTrackRecords((r) => ({ ...r, [trackId]: updated }));
    },
    [
      audioEntries,
      queueIds,
      audiobookSpeed,
      showToast,
      persistAudiobookProgress,
      fallbackUniversalDecodeTrack,
      isAudioEffectivelyMuted,
      playAudioWithFade,
    ]
  );
  const playTrackByIdRef = useRef(playTrackById);
  playTrackByIdRef.current = playTrackById;

  // Sync HTMLAudioElement playbackRate & preservesPitch whenever speed/pitch or current track changes
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const isBook = Boolean(currentTrackId && trackRecords[currentTrackId]?.isAudiobook);
    audio.playbackRate = isBook ? audiobookSpeed : audioSettings.playbackSpeed;
    if ('preservesPitch' in audio) {
      audio.preservesPitch = audioSettings.preservePitch;
    }
  }, [
    currentTrackId,
    trackRecords,
    audiobookSpeed,
    audioSettings.playbackSpeed,
    audioSettings.preservePitch,
  ]);

  const handleNextTrack = useCallback(
    (options?: { gaplessAdvance?: boolean }) => {
      if (queueIds.length === 0) return;
      if (repeatMode === 'one' && currentTrackId) {
        if (audioRef.current) {
          audioRef.current.currentTime = 0;
          void playAudioWithFade({ skipFadeIn: options?.gaplessAdvance });
        }
        return;
      }
      if (shuffle && queueIds.length > 1) {
        const others = queueIds.filter((id) => id !== currentTrackId);
        const nextId = others[Math.floor(Math.random() * others.length)];
        void playTrackById(nextId, undefined, { gaplessAdvance: options?.gaplessAdvance });
        return;
      }
      const idx = currentTrackId ? queueIds.indexOf(currentTrackId) : -1;
      const nextIdx = idx + 1;
      if (nextIdx < queueIds.length) {
        void playTrackById(queueIds[nextIdx], undefined, {
          gaplessAdvance: options?.gaplessAdvance,
        });
      } else if (repeatMode === 'all' && queueIds.length > 0) {
        void playTrackById(queueIds[0], undefined, { gaplessAdvance: options?.gaplessAdvance });
      } else {
        setIsPlaying(false);
      }
    },
    [queueIds, currentTrackId, shuffle, repeatMode, playTrackById, playAudioWithFade]
  );

  const handlePrevTrack = useCallback(() => {
    if (audioRef.current && audioRef.current.currentTime > 3) {
      audioRef.current.currentTime = 0;
      return;
    }
    if (queueIds.length === 0) return;
    const idx = currentTrackId ? queueIds.indexOf(currentTrackId) : 0;
    const prevIdx = idx > 0 ? idx - 1 : queueIds.length - 1;
    void playTrackById(queueIds[prevIdx]);
  }, [queueIds, currentTrackId, playTrackById]);

  const preloadNextForGapless = useCallback(
    async (activeId: string) => {
      if (!audioSettingsRef.current.gaplessPlayback || shuffle || repeatMode === 'one') return;
      const idx = queueIds.indexOf(activeId);
      const nextIdx = idx + 1;
      const nextId =
        nextIdx < queueIds.length
          ? queueIds[nextIdx]
          : repeatMode === 'all' && queueIds.length > 0
            ? queueIds[0]
            : null;
      if (!nextId || nextId === activeId) return;
      if (gaplessPreloadRef.current?.trackId === nextId) return;
      if (gaplessPreloadingIdRef.current === nextId) return;

      const entry = audioEntriesRef.current.find((e) => e.id === nextId);
      if (!entry) return;
      const ext = getExtension(entry.name);
      const dec = audioSettingsRef.current.decoder;
      const needsUni =
        dec === 'ffmpeg'
          ? true
          : dec === 'system'
            ? isTrackerModuleExtension(ext) || isMidiExtension(ext)
            : shouldPreferUniversalAudioDecode(entry);
      if (needsUni) return; // Don't steal main thread decoding while playing

      gaplessPreloadingIdRef.current = nextId;
      try {
        let url: string | null = null;
        let isObj = false;
        if (entry.nativeUrl) {
          url = entry.nativeUrl;
        } else if (entry.file) {
          url = URL.createObjectURL(entry.file);
          isObj = true;
        } else {
          const f = await resolveEntryFile(entry);
          if (f) {
            url = URL.createObjectURL(f);
            isObj = true;
          }
        }
        if (!url) return;
        if (gaplessPreloadRef.current?.isObjectUrl) {
          URL.revokeObjectURL(gaplessPreloadRef.current.srcUrl);
        }
        gaplessPreloadRef.current = { trackId: nextId, srcUrl: url, isObjectUrl: isObj };
      } finally {
        if (gaplessPreloadingIdRef.current === nextId) {
          gaplessPreloadingIdRef.current = null;
        }
      }
    },
    [queueIds, repeatMode, shuffle]
  );

  // Attach HTMLAudioElement listeners
  const lastMediaPosSyncRef = useRef(0);
  useEffect(() => {
    if (!audioRef.current) audioRef.current = new Audio();
    const audio = audioRef.current;

    const onTime = () => {
      const pos = audio.currentTime || 0;
      setCurrentTime(pos);
      const now = Date.now();
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      const activeId = currentTrackIdRef.current;
      const isBook = Boolean(activeId && trackRecordsRef.current[activeId]?.isAudiobook);
      const activeSpeed = isBook ? audiobookSpeed : audioSettingsRef.current.playbackSpeed;

      if (now - lastMediaPosSyncRef.current >= 950) {
        lastMediaPosSyncRef.current = now;
        updateAndroidMediaPosition(dur, pos, !audio.paused, activeSpeed);
      }
      if (activeId && now - lastProgressSavedAtRef.current >= 3000) {
        lastProgressSavedAtRef.current = now;
        persistAudiobookProgress(activeId, pos, dur);
      }

      // Gapless preload & near-zero-gap transition
      if (activeId && dur > 1.5 && audioSettingsRef.current.gaplessPlayback && !audio.paused) {
        const remaining = dur - pos;
        if (remaining <= 10) {
          void preloadNextForGapless(activeId);
        }
        if (
          remaining <= 0.055 &&
          remaining >= 0 &&
          gaplessTriggeredIdRef.current !== activeId
        ) {
          gaplessTriggeredIdRef.current = activeId;
          persistAudiobookProgress(activeId, dur, dur, true);
          handleNextTrack({ gaplessAdvance: true });
        }
      }
    };
    const onDur = () => {
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      setDuration(dur);
      if (pendingSeekRef.current !== null && dur > 0) {
        const clamped = Math.min(Math.max(0, pendingSeekRef.current), Math.max(0, dur - 1));
        audio.currentTime = clamped;
        setCurrentTime(clamped);
        pendingSeekRef.current = null;
      }
      const activeId = currentTrackIdRef.current;
      if (activeId && dur > 0) {
        const rec = trackRecordsRef.current[activeId];
        if (!rec || !rec.duration || Math.abs(rec.duration - dur) > 1) {
          const entry = audioEntriesRef.current.find((e) => e.id === activeId);
          const updated: StoredTrackRecord = {
            ...rec,
            id: activeId,
            title: rec?.title || entry?.name.replace(/\.[^.]+$/, '') || 'Track',
            artist: rec?.artist || '<unknown>',
            album: rec?.album || entry?.folderPath.split('/').pop() || '',
            genre: rec?.genre || '',
            duration: dur,
            playCount: rec?.playCount || 0,
            lastPlayedAt: rec?.lastPlayedAt || 0,
            addedAt: rec?.addedAt || entry?.lastModified || Date.now(),
            isFavorite: rec?.isFavorite || false,
          };
          trackRecordsRef.current = { ...trackRecordsRef.current, [activeId]: updated };
          setTrackRecords((prev) => ({ ...prev, [activeId]: updated }));
          void saveTrackRecord(updated);
        }
      }
      const isBook = Boolean(activeId && trackRecordsRef.current[activeId]?.isAudiobook);
      updateAndroidMediaPosition(
        dur,
        audio.currentTime || 0,
        !audio.paused,
        isBook ? audiobookSpeed : audioSettingsRef.current.playbackSpeed
      );
    };
    const onPlay = () => {
      setIsPlaying(true);
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      const isBook = Boolean(
        currentTrackIdRef.current && trackRecordsRef.current[currentTrackIdRef.current]?.isAudiobook
      );
      updateAndroidMediaPosition(
        dur,
        audio.currentTime || 0,
        true,
        isBook ? audiobookSpeed : audioSettingsRef.current.playbackSpeed
      );
    };
    const onPause = () => {
      setIsPlaying(false);
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      const isBook = Boolean(
        currentTrackIdRef.current && trackRecordsRef.current[currentTrackIdRef.current]?.isAudiobook
      );
      updateAndroidMediaPosition(
        dur,
        audio.currentTime || 0,
        false,
        isBook ? audiobookSpeed : audioSettingsRef.current.playbackSpeed
      );
      if (currentTrackIdRef.current) {
        persistAudiobookProgress(currentTrackIdRef.current, audio.currentTime || 0, dur);
      }
    };
    const onEnded = () => {
      const activeId = currentTrackIdRef.current;
      if (activeId && gaplessTriggeredIdRef.current === activeId) {
        return;
      }
      if (activeId) {
        const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
        persistAudiobookProgress(activeId, dur, dur, true);
      }
      handleNextTrack({ gaplessAdvance: audioSettingsRef.current.gaplessPlayback });
    };
    const onError = () => {
      const activeId = currentTrackIdRef.current;
      if (!activeId || !audio.getAttribute('src')) return;
      if (!universalAudioAttemptedRef.current.has(activeId)) {
        void fallbackUniversalDecodeTrack(activeId);
      } else {
        setIsPlaying(false);
      }
    };

    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('loadedmetadata', onDur);
    audio.addEventListener('durationchange', onDur);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    return () => {
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('loadedmetadata', onDur);
      audio.removeEventListener('durationchange', onDur);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
  }, [
    handleNextTrack,
    persistAudiobookProgress,
    audiobookSpeed,
    fallbackUniversalDecodeTrack,
    preloadNextForGapless,
  ]);

  const handleToggleFavorite = useCallback(async (trackId: string) => {
    const entry = audioEntriesRef.current.find((e) => e.id === trackId);
    const prev = trackRecordsRef.current[trackId];
    const updated: StoredTrackRecord = {
      ...prev,
      id: trackId,
      title: prev?.title || entry?.name.replace(/\.[^.]+$/, '') || 'Track',
      artist: prev?.artist || '<unknown>',
      album: prev?.album || '',
      genre: prev?.genre || '',
      year: prev?.year,
      duration: prev?.duration || 0,
      coverBlob: prev?.coverBlob,
      hasCustomCover: prev?.hasCustomCover,
      playCount: prev?.playCount || 0,
      lastPlayedAt: prev?.lastPlayedAt || 0,
      addedAt: prev?.addedAt || entry?.lastModified || Date.now(),
      isFavorite: !(prev?.isFavorite || false),
    };
    trackRecordsRef.current = { ...trackRecordsRef.current, [trackId]: updated };
    setTrackRecords((r) => ({ ...r, [trackId]: updated }));
    await saveTrackRecord(updated);
  }, []);

  // Wire full Android Media Notification + Lock Screen controls (Web MediaSession + Capacitor Native)
  useEffect(() => {
    const onSeekTo = (sec: number) => {
      if (!audioRef.current) return;
      const dur = Number.isFinite(audioRef.current.duration) ? audioRef.current.duration : duration;
      const clamped = Math.max(0, dur > 0 ? Math.min(dur, sec) : sec);
      audioRef.current.currentTime = clamped;
      setCurrentTime(clamped);
      const isBook = Boolean(
        currentTrackIdRef.current && trackRecordsRef.current[currentTrackIdRef.current]?.isAudiobook
      );
      updateAndroidMediaPosition(
        dur,
        clamped,
        !audioRef.current.paused,
        isBook ? audiobookSpeed : audioSettingsRef.current.playbackSpeed
      );
    };

    const onStop = () => {
      cancelVolumeFade();
      pausedByMuteRef.current = false;
      pausedByFocusRef.current = false;
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
        audioRef.current.volume = getTargetPlaybackVolume();
      }
      if (ambientAudioRef.current && !ambientAudioRef.current.paused) {
        ambientAudioRef.current.pause();
      }
      if (ambientAudioConfigRef.current.playMode === 'always' && ambientAudioConfigRef.current.enabled) {
        const pausedCfg = { ...ambientAudioConfigRef.current, enabled: false };
        setAmbientAudioConfig(pausedCfg);
        saveAmbientAudioConfig(pausedCfg);
      }
      setIsPlaying(false);
      setCurrentTime(0);
      void clearAndroidMediaNotification();
    };

    if ('mediaSession' in navigator) {
      const safeSetHandler = (
        action: MediaSessionAction,
        handler: MediaSessionActionHandler | null
      ) => {
        try {
          navigator.mediaSession.setActionHandler(action, handler);
        } catch {
          // unsupported action on older browser
        }
      };

      safeSetHandler('play', () => {
        const audio = audioRef.current;
        if (currentTrackIdRef.current && (!audio || !audio.getAttribute('src'))) {
          void playTrackByIdRef.current(currentTrackIdRef.current);
          return;
        }
        void playAudioWithFade();
      });
      safeSetHandler('pause', () => pauseAudioWithFade());
      safeSetHandler('previoustrack', handlePrevTrack);
      safeSetHandler('nexttrack', () => handleNextTrack());
      safeSetHandler('stop', onStop);
      safeSetHandler('seekbackward', (details) => {
        const offset = details.seekOffset || 10;
        onSeekTo((audioRef.current?.currentTime || 0) - offset);
      });
      safeSetHandler('seekforward', (details) => {
        const offset = details.seekOffset || 10;
        onSeekTo((audioRef.current?.currentTime || 0) + offset);
      });
      safeSetHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') {
          onSeekTo(details.seekTime);
        }
      });
    }

    const unsubscribeNative = subscribeNativeMediaActions({
      onPlay: () => {
        const audio = audioRef.current;
        if (currentTrackIdRef.current && (!audio || !audio.getAttribute('src'))) {
          void playTrackByIdRef.current(currentTrackIdRef.current);
          return;
        }
        void playAudioWithFade();
      },
      onPause: () => pauseAudioWithFade(),
      onPrev: handlePrevTrack,
      onNext: () => handleNextTrack(),
      onFavorite: () => {
        if (currentTrackIdRef.current) {
          void handleToggleFavorite(currentTrackIdRef.current);
        }
      },
      onSeekTo,
      onStop,
      onFocusPause: () => {
        if (audioRef.current && !audioRef.current.paused) {
          pausedByFocusRef.current = true;
          pauseAudioWithFade({ immediate: true });
        }
      },
      onFocusRegain: () => {
        if (
          pausedByFocusRef.current &&
          audioSettingsRef.current.audioFocusLevel >= 4 &&
          audioRef.current?.paused &&
          currentTrackIdRef.current
        ) {
          pausedByFocusRef.current = false;
          void playAudioWithFade();
        }
      },
      onFocusDuck: (ducked) => {
        focusDuckRef.current = ducked;
        if (audioRef.current && !fadingOutRef.current) {
          audioRef.current.volume = getTargetPlaybackVolume();
        }
      },
    });

    return () => {
      unsubscribeNative();
    };
  }, [
    handlePrevTrack,
    handleNextTrack,
    handleToggleFavorite,
    duration,
    audiobookSpeed,
    cancelVolumeFade,
    getTargetPlaybackVolume,
    pauseAudioWithFade,
    playAudioWithFade,
  ]);

  // Reactive Android Media Notification & Lock Screen Full-Art Sync
  const activeCoverBlob = currentTrackId ? trackRecords[currentTrackId]?.coverBlob : undefined;
  const activeTrackIsFavorite = currentTrackId
    ? Boolean(trackRecords[currentTrackId]?.isFavorite)
    : false;
  const activeTrackTitle = currentTrackId
    ? trackRecords[currentTrackId]?.title ||
      audioEntries.find((e) => e.id === currentTrackId)?.name.replace(/\.[^.]+$/, '') ||
      'Symphony No. 9'
    : '';
  const activeTrackArtist = currentTrackId
    ? trackRecords[currentTrackId]?.artist || '<unknown>'
    : '';
  const activeTrackAlbum = currentTrackId ? trackRecords[currentTrackId]?.album || '' : '';
  const activeRecordDuration = currentTrackId ? trackRecords[currentTrackId]?.duration || 0 : 0;

  useEffect(() => {
    if (!currentTrackId) {
      void clearAndroidMediaNotification();
      return;
    }

    let cancelled = false;
    const effectiveDur =
      duration > 0
        ? duration
        : audioRef.current?.duration && Number.isFinite(audioRef.current.duration)
          ? audioRef.current.duration
          : activeRecordDuration;

    const isCurrentBook = Boolean(trackRecords[currentTrackId]?.isAudiobook);
    const activeRate = isCurrentBook ? audiobookSpeed : audioSettings.playbackSpeed;

    const cachedArt = getCachedLockScreenArtworkDataUrl(activeCoverBlob);
    // Fire immediately with cached art (or null) so the notification never lags behind artwork decoding
    void syncAndroidMediaNotification({
      title: activeTrackTitle,
      artist: activeTrackArtist,
      album: activeTrackAlbum,
      isPlaying,
      isFavorite: activeTrackIsFavorite,
      durationSec: effectiveDur,
      positionSec: audioRef.current?.currentTime || 0,
      playbackRate: activeRate,
      artworkDataUrl: cachedArt,
    });

    if (activeCoverBlob && !cachedArt) {
      void (async () => {
        const dataUrl = await blobToLockScreenDataUrl(activeCoverBlob);
        if (cancelled || !dataUrl) return;
        const latestDur =
          duration > 0
            ? duration
            : audioRef.current?.duration && Number.isFinite(audioRef.current.duration)
              ? audioRef.current.duration
              : activeRecordDuration;
        await syncAndroidMediaNotification({
          title: activeTrackTitle,
          artist: activeTrackArtist,
          album: activeTrackAlbum,
          isPlaying,
          isFavorite: activeTrackIsFavorite,
          durationSec: latestDur,
          positionSec: audioRef.current?.currentTime || 0,
          playbackRate: activeRate,
          artworkDataUrl: dataUrl,
        });
      })();
    }

    return () => {
      cancelled = true;
    };
  }, [
    currentTrackId,
    activeTrackTitle,
    activeTrackArtist,
    activeTrackAlbum,
    activeCoverBlob,
    activeTrackIsFavorite,
    activeRecordDuration,
    trackRecords,
    isPlaying,
    duration,
    audiobookSpeed,
    audioSettings.playbackSpeed,
  ]);

  const handleTogglePlayPause = () => {
    const audio = audioRef.current;
    if (!audio || !currentTrackId) {
      const normalSongs = audioEntries.filter((e) => !trackRecordsRef.current[e.id]?.isAudiobook);
      const firstSong = normalSongs[0] || audioEntries[0];
      if (firstSong) {
        const list = (normalSongs.length > 0 ? normalSongs : audioEntries).map((e) => e.id);
        void playTrackById(firstSong.id, list);
      }
      return;
    }
    if (!audio.getAttribute('src')) {
      void playTrackById(currentTrackId);
      return;
    }
    if (audio.paused || fadingOutRef.current) {
      void playAudioWithFade();
    } else {
      pauseAudioWithFade();
    }
  };

  const handleSeek = (sec: number) => {
    setCurrentTime(sec);
    if (audioRef.current) {
      audioRef.current.currentTime = sec;
      const dur = Number.isFinite(audioRef.current.duration)
        ? audioRef.current.duration
        : duration || activeRecordDuration;
      const isBook = Boolean(
        currentTrackIdRef.current && trackRecordsRef.current[currentTrackIdRef.current]?.isAudiobook
      );
      updateAndroidMediaPosition(
        dur,
        sec,
        !audioRef.current.paused,
        isBook ? audiobookSpeed : audioSettingsRef.current.playbackSpeed
      );
    }
  };

  const handleVolumeChange = (vol: number) => {
    cancelVolumeFade();
    const clamped = Math.min(1, Math.max(0, vol));
    volumeRef.current = clamped;
    setVolume(clamped);
    const targetVol = focusDuckRef.current ? clamped * 0.25 : clamped;
    if (audioRef.current) audioRef.current.volume = targetVol;

    const mutedNow = clamped <= 0.001 || nativeSystemMutedRef.current;
    if (mutedNow) {
      if (audioSettingsRef.current.pauseWhenMuted && audioRef.current && !audioRef.current.paused) {
        pausedByMuteRef.current = true;
        pauseAudioWithFade({ immediate: true });
      }
    } else if (audioSettingsRef.current.resumeWhenUnmuted && pausedByMuteRef.current) {
      if (audioRef.current && audioRef.current.paused && currentTrackIdRef.current) {
        pausedByMuteRef.current = false;
        void playAudioWithFade();
      }
    }
  };

  const handleSaveTrackMetadata = async (
    entryId: string,
    updates: {
      title?: string;
      artist?: string;
      album?: string;
      genre?: string;
      year?: number;
      lyrics?: string;
      coverBlob?: Blob | null;
      exportCopy?: boolean;
    }
  ): Promise<ArtworkSaveResult> => {
    const entry =
      entriesRef.current.find((e) => e.id === entryId) ||
      audioEntries.find((e) => e.id === entryId);
    const prev = trackRecordsRef.current[entryId];

    // Lock the song's original date before modifying any file metadata/artwork
    const preservedDate =
      (entry && preservedOriginalDatesRef.current[entry.name]) ||
      (prev?.originalFileDate && prev.originalFileDate > 0 ? prev.originalFileDate : 0) ||
      (prev?.addedAt && prev.addedAt > 0 ? prev.addedAt : 0) ||
      (entry?.lastModified && entry.lastModified > 0 ? entry.lastModified : 0) ||
      Date.now();
    if (entry?.name && preservedDate > 0) {
      preservedOriginalDatesRef.current[entry.name] = preservedDate;
    }

    const nextTitle =
      updates.title !== undefined
        ? updates.title
        : prev?.title || entry?.name.replace(/\.[^.]+$/, '') || '';
    const nextArtist = updates.artist !== undefined ? updates.artist : prev?.artist || '<unknown>';
    const nextAlbum =
      updates.album !== undefined
        ? updates.album
        : prev?.album || entry?.folderPath.split('/').pop() || '';
    const nextGenre = updates.genre !== undefined ? updates.genre : prev?.genre || '';
    const nextYear = 'year' in updates ? updates.year : prev?.year;
    const nextLyrics =
      updates.lyrics !== undefined ? updates.lyrics.trim() || undefined : prev?.lyrics;
    const nextCover =
      updates.coverBlob === null
        ? undefined
        : updates.coverBlob !== undefined
          ? updates.coverBlob
          : prev?.coverBlob;
    const nextHasCustomCover =
      updates.coverBlob === null
        ? false
        : updates.coverBlob !== undefined
          ? true
          : Boolean(prev?.hasCustomCover && nextCover);

    const updated: StoredTrackRecord = {
      ...prev,
      id: entryId,
      title: nextTitle,
      artist: nextArtist,
      album: nextAlbum,
      genre: nextGenre,
      year: nextYear,
      lyrics: nextLyrics,
      duration: prev?.duration || 0,
      coverBlob: nextCover,
      hasCustomCover: nextHasCustomCover,
      metaParserVersion: CURRENT_META_PARSER_VERSION,
      playCount: prev?.playCount || 0,
      lastPlayedAt: prev?.lastPlayedAt || 0,
      addedAt: preservedDate,
      originalFileDate: preservedDate,
      importedAt: prev?.importedAt ?? preservedDate,
      isFavorite: prev?.isFavorite || false,
    };

    trackRecordsRef.current = { ...trackRecordsRef.current, [entryId]: updated };
    await saveTrackRecord(updated);
    setTrackRecords((r) => ({ ...r, [entryId]: updated }));

    let wroteToStorage = false;
    let exportedCopy = false;
    let storageLocation: string | undefined;

    if (entry) {
      const sourceFile = await resolveEntryFile(entry);
      if (sourceFile) {
        let coverBytes: Uint8Array | undefined;
        let coverMime: string | undefined;
        if (updates.coverBlob instanceof Blob) {
          const prepared = await prepareCoverBytesForEmbedding(updates.coverBlob, 2048);
          coverBytes = prepared.bytes;
          coverMime = prepared.mime;
        }

        const built = await buildUpdatedAudioFileBuffer(sourceFile, entry.extension, {
          title: nextTitle || undefined,
          artist: nextArtist && nextArtist !== '<unknown>' ? nextArtist : undefined,
          album: nextAlbum || undefined,
          genre: nextGenre || undefined,
          year: nextYear,
          lyrics: updates.lyrics !== undefined ? updates.lyrics.trim() : nextLyrics,
          coverBytes,
          coverMime,
          removeCover: updates.coverBlob === null,
        });

        if (built) {
          if (entry.nativePath && isNativeAndroidStorageAvailable()) {
            const nativeRes = await writeNativeAudioFilePreservingDate(
              entry.nativePath,
              built.bytes,
              preservedDate
            );
            if (nativeRes.written) {
              wroteToStorage = true;
              storageLocation = entry.relativePath || 'Internal Storage';
              const nextSize = nativeRes.size ?? built.bytes.byteLength;
              setEntries((curr) => {
                const patched = curr.map((item) =>
                  item.id === entryId
                    ? { ...item, size: nextSize, lastModified: preservedDate }
                    : item
                );
                void saveCachedLibrarySnapshot(
                  patched.filter((e) => e.id.startsWith('native:')),
                  folders,
                  'native',
                  'Internal Storage'
                );
                return patched;
              });
            }
          } else if (entry.handle) {
            const ok = await writeBytesToFileHandle(entry.handle, built.bytes);
            if (ok) {
              wroteToStorage = true;
              storageLocation = entry.relativePath || entry.name;
              const copy = new Uint8Array(built.bytes.byteLength);
              copy.set(built.bytes);
              const patchedFile = new File([copy.buffer], entry.name, {
                type: built.mime || entry.mimeType,
                lastModified: preservedDate,
              });
              setEntries((curr) => {
                const patched = curr.map((item) =>
                  item.id === entryId
                    ? {
                        ...item,
                        size: built.bytes.byteLength,
                        lastModified: preservedDate,
                        file: patchedFile,
                      }
                    : item
                );
                void saveCachedLibrarySnapshot(
                  patched.filter((e) => e.id.startsWith('fs:')),
                  folders,
                  'fs',
                  rootHandle?.name
                );
                return patched;
              });
            }
          } else if (entry.id.startsWith('local:')) {
            const copy = new Uint8Array(built.bytes.byteLength);
            copy.set(built.bytes);
            const updatedBlob = new Blob([copy.buffer], {
              type: built.mime || entry.mimeType || 'audio/mpeg',
            });
            const ok = await updateFallbackFileData(entryId, updatedBlob, preservedDate);
            if (ok) {
              wroteToStorage = true;
              storageLocation = 'Local App Storage';
              const patchedFile = new File([updatedBlob], entry.name, {
                type: updatedBlob.type,
                lastModified: preservedDate,
              });
              setEntries((curr) =>
                curr.map((item) =>
                  item.id === entryId
                    ? {
                        ...item,
                        size: updatedBlob.size,
                        lastModified: preservedDate,
                        file: patchedFile,
                      }
                    : item
                )
              );
            }
          }

          if (updates.exportCopy) {
            const copy = new Uint8Array(built.bytes.byteLength);
            copy.set(built.bytes);
            const outBlob = new Blob([copy.buffer], { type: built.mime });
            const dlUrl = URL.createObjectURL(outBlob);
            const a = document.createElement('a');
            a.href = dlUrl;
            a.download = entry.name;
            a.click();
            setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);
            exportedCopy = true;
          }
        }
      }
    }

    showToast(
      wroteToStorage
        ? 'Saved changes to internal storage (song date preserved)'
        : 'Updated artwork, tags & lyrics (song date preserved)'
    );
    return { wroteToStorage, exportedCopy, storageLocation };
  };

  // Wallpaper handlers
  const handleAddWallpaperFile = async (file: File) => {
    const isGif = file.type === 'image/gif' || file.name.toLowerCase().endsWith('.gif');
    const isVideo = file.type.startsWith('video/') || /\.(mp4|webm)$/i.test(file.name);

    let width: number | undefined;
    let height: number | undefined;
    if (!isVideo) {
      try {
        const url = URL.createObjectURL(file);
        const dims = await new Promise<{ w: number; h: number }>((resolve) => {
          const img = new Image();
          img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
          img.onerror = () => resolve({ w: 0, h: 0 });
          img.src = url;
        });
        URL.revokeObjectURL(url);
        if (dims.w > 0) {
          width = dims.w;
          height = dims.h;
        }
      } catch {
        // ignore
      }
    }

    const durableWallpaperBlob = await materializeFileBlob(
      file,
      file.type || (isGif ? 'image/gif' : 'image/jpeg')
    );

    const item: WallpaperItem = {
      id: `wp:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
      name: file.name,
      mimeType: file.type || (isGif ? 'image/gif' : 'image/jpeg'),
      isGif,
      isVideo,
      size: file.size,
      width,
      height,
      createdAt: Date.now(),
      blob: durableWallpaperBlob,
    };
    void requestPersistentStorage();
    await saveWallpaper(item);
    setWallpapers((prev) => [item, ...prev]);
    const nextCfg: WallpaperConfig = {
      ...wallpaperConfig,
      source: 'wallpaper',
      activeWallpaperId: item.id,
      scope: wallpaperConfig.scope === 'off' ? 'global' : wallpaperConfig.scope,
    };
    setWallpaperConfig(nextCfg);
    await saveWallpaperConfig(nextCfg);
    showToast(`Applied "${file.name}" wallpaper`);
  };

  const handleSetSongAsBackground = (trackId: string) => {
    const rec = trackRecordsRef.current[trackId];
    const entry = audioEntriesRef.current.find((e) => e.id === trackId);
    const title = rec?.title || entry?.name.replace(/\.[^.]+$/, '') || 'Song';
    if (!rec?.coverBlob) {
      if (entry) setArtworkEntry(entry);
      showToast(`Add cover art to "${title}" to put it in the background`);
      return;
    }
    const nextCfg: WallpaperConfig = {
      ...wallpaperConfig,
      source: 'pinned-song',
      songTrackId: trackId,
      scope: wallpaperConfig.scope === 'off' ? 'global' : wallpaperConfig.scope,
    };
    setWallpaperConfig(nextCfg);
    void saveWallpaperConfig(nextCfg);
    showToast(`Put "${title}" in the background — customize blur & dim in Settings`);
  };

  const handleUpdateWallpaperConfig = (next: WallpaperConfig) => {
    setWallpaperConfig(next);
    void saveWallpaperConfig(next);
  };

  const handleUpdateAmbientAudioConfig = useCallback((next: AmbientAudioConfig) => {
    setAmbientAudioConfig(next);
    saveAmbientAudioConfig(next);
  }, []);

  const handleSetSongAsAmbience = useCallback(
    (trackId: string) => {
      const rec = trackRecordsRef.current[trackId];
      const entry = audioEntriesRef.current.find((e) => e.id === trackId);
      const title = rec?.title || entry?.name.replace(/\.[^.]+$/, '') || 'Song';
      const next: AmbientAudioConfig = {
        ...ambientAudioConfigRef.current,
        enabled: true,
        trackId,
      };
      setAmbientAudioConfig(next);
      saveAmbientAudioConfig(next);
      const isBookNow = Boolean(
        currentTrackIdRef.current && trackRecordsRef.current[currentTrackIdRef.current]?.isAudiobook
      );
      if (next.playMode === 'always' || (next.playMode === 'with-audiobook' && isBookNow && isPlaying)) {
        showToast(`Playing "${title}" as background ambience`);
      } else if (next.playMode === 'with-audiobook') {
        showToast(`Ambience set: "${title}" — plays whenever an audiobook plays`);
      } else {
        showToast(`Ambience set: "${title}"`);
      }
    },
    [isPlaying, showToast]
  );

  // Sync secondary HTMLAudioElement listeners & cleanup for Background Ambience Song
  useEffect(() => {
    if (!ambientAudioRef.current) ambientAudioRef.current = new Audio();
    const amb = ambientAudioRef.current;
    const onAmbPlay = () => setIsAmbientPlaying(true);
    const onAmbPause = () => setIsAmbientPlaying(false);
    const onAmbEnded = () => {
      if (!amb.loop) setIsAmbientPlaying(false);
    };
    amb.addEventListener('play', onAmbPlay);
    amb.addEventListener('pause', onAmbPause);
    amb.addEventListener('ended', onAmbEnded);
    return () => {
      amb.removeEventListener('play', onAmbPlay);
      amb.removeEventListener('pause', onAmbPause);
      amb.removeEventListener('ended', onAmbEnded);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (ambientAudioRef.current) {
        ambientAudioRef.current.pause();
        ambientAudioRef.current.removeAttribute('src');
      }
      if (ambientObjectUrlRef.current) {
        URL.revokeObjectURL(ambientObjectUrlRef.current);
        ambientObjectUrlRef.current = null;
      }
    };
  }, []);

  // Load/update background ambience track source & play state whenever config or main playback changes
  const isCurrentTrackAudiobook = Boolean(
    currentTrackId && trackRecords[currentTrackId]?.isAudiobook
  );
  const shouldAmbientPlay = Boolean(
    ambientAudioConfig.enabled &&
      ambientAudioConfig.trackId &&
      (ambientAudioConfig.playMode === 'always' ||
        (ambientAudioConfig.playMode === 'while-playing' && isPlaying) ||
        (ambientAudioConfig.playMode === 'with-audiobook' &&
          isPlaying &&
          isCurrentTrackAudiobook))
  );

  useEffect(() => {
    const amb = ambientAudioRef.current;
    if (!amb) return;
    amb.volume = Math.min(1, Math.max(0, ambientAudioConfig.volume));
    amb.loop = ambientAudioConfig.loop;
    amb.playbackRate = ambientAudioConfig.playbackRate;
    if ('preservesPitch' in amb) {
      amb.preservesPitch = true;
    }
  }, [ambientAudioConfig.volume, ambientAudioConfig.loop, ambientAudioConfig.playbackRate]);

  useEffect(() => {
    let cancelled = false;
    if (!ambientAudioRef.current) ambientAudioRef.current = new Audio();
    const amb = ambientAudioRef.current;
    const targetId = ambientAudioConfig.trackId;

    if (!targetId) {
      if (!amb.paused) amb.pause();
      if (ambientLoadedTrackIdRef.current) {
        amb.removeAttribute('src');
        amb.load();
        ambientLoadedTrackIdRef.current = null;
      }
      if (ambientObjectUrlRef.current) {
        URL.revokeObjectURL(ambientObjectUrlRef.current);
        ambientObjectUrlRef.current = null;
      }
      setIsAmbientPlaying(false);
      return;
    }

    const syncPlayState = () => {
      if (cancelled) return;
      amb.volume = Math.min(1, Math.max(0, ambientAudioConfigRef.current.volume));
      amb.loop = ambientAudioConfigRef.current.loop;
      amb.playbackRate = ambientAudioConfigRef.current.playbackRate;
      if (shouldAmbientPlay) {
        if (amb.paused && amb.src) {
          void amb.play().catch(() => {
            if (!cancelled) setIsAmbientPlaying(false);
          });
        }
      } else {
        if (!amb.paused) amb.pause();
      }
    };

    if (ambientLoadedTrackIdRef.current === targetId && amb.src) {
      syncPlayState();
      return () => {
        cancelled = true;
      };
    }

    const match = audioEntries.find((e) => e.id === targetId);
    if (!match) {
      if (!amb.paused) amb.pause();
      return () => {
        cancelled = true;
      };
    }

    const applySrcAndSync = (srcUrl: string, revokePrev: boolean) => {
      if (cancelled) return;
      if (revokePrev && ambientObjectUrlRef.current && ambientObjectUrlRef.current !== srcUrl) {
        URL.revokeObjectURL(ambientObjectUrlRef.current);
        ambientObjectUrlRef.current = srcUrl;
      } else if (!revokePrev && ambientObjectUrlRef.current) {
        URL.revokeObjectURL(ambientObjectUrlRef.current);
        ambientObjectUrlRef.current = null;
      }
      ambientLoadedTrackIdRef.current = targetId;
      amb.src = srcUrl;
      amb.load();
      syncPlayState();
    };

    if (shouldPreferUniversalAudioDecode(match)) {
      void prepareUniversalAudioPlayback(match)
        .then((decoded) => {
          if (cancelled) return;
          const url = URL.createObjectURL(decoded.blob);
          applySrcAndSync(url, true);
        })
        .catch(() => {
          if (!cancelled) setIsAmbientPlaying(false);
        });
    } else if (match.nativeUrl) {
      applySrcAndSync(match.nativeUrl, false);
    } else if (match.file) {
      const url = URL.createObjectURL(match.file);
      applySrcAndSync(url, true);
    } else {
      void resolveEntryFile(match).then((file) => {
        if (!file || cancelled) return;
        const url = URL.createObjectURL(file);
        applySrcAndSync(url, true);
      });
    }

    return () => {
      cancelled = true;
    };
  }, [ambientAudioConfig.trackId, audioEntries, shouldAmbientPlay]);

  const handleDeleteWallpaper = async (id: string) => {
    await dbDeleteWallpaper(id);
    setWallpapers((prev) => prev.filter((w) => w.id !== id));
    if (wallpaperConfig.activeWallpaperId === id) {
      const next = { ...wallpaperConfig, activeWallpaperId: null };
      setWallpaperConfig(next);
      await saveWallpaperConfig(next);
    }
  };

  // File operations (create folder, upload, rename, delete)
  const handleCreateFolder = async (parentPath: string, name: string) => {
    const clean = name.replace(/[\\/]/g, '').trim();
    if (!clean) return;
    const fullPath = parentPath ? `${parentPath}/${clean}` : clean;
    if (rootHandle && !needsReconnect) {
      const ok = await createSubfolderInHandle(rootHandle, parentPath, clean);
      if (ok) {
        await syncLiveDirectory();
        showToast(`Created folder "${clean}"`);
        return;
      }
    } else if (nativeStorageConnected && isNativeAndroidStorageAvailable()) {
      const ok = await createNativeFolder(parentPath, clean);
      if (ok) {
        await syncLiveDirectory();
        showToast(`Created folder "${clean}"`);
        return;
      }
    }
    setFolders((prev) => Array.from(new Set([...prev, fullPath])).sort());
    showToast(`Created folder "${clean}"`);
  };

  const handleUploadToFolder = async (
    folderPath: string,
    files: FileList,
    options?: { allowVideos?: boolean }
  ) => {
    void requestPersistentStorage();
    const allowVideos = options?.allowVideos !== false;
    const cleanTarget = folderPath && folderPath !== 'Internal Storage' ? folderPath : '';
    const fileArr = allowVideos
      ? Array.from(files)
      : Array.from(files).filter((f) => categorizeFile(f.name, f.type) !== 'video');
    if (fileArr.length === 0) {
      showToast('Videos are skipped in folder uploads — add videos manually in the Videos tab');
      return;
    }
    const hasVideoUpload = fileArr.some((f) => categorizeFile(f.name, f.type) === 'video');
    for (const f of fileArr) {
      if (f.lastModified > 0) {
        preservedOriginalDatesRef.current[f.name] = f.lastModified;
      }
    }
    if (rootHandle && !needsReconnect && !hasVideoUpload) {
      const count = await writeUploadedFilesToDirectory(rootHandle, cleanTarget, fileArr);
      if (count > 0) {
        await syncLiveDirectory();
        showToast(`Saved ${count} file(s) inside "${cleanTarget || rootHandle.name}"`);
        return;
      }
    }
    // Save manually uploaded videos & local uploads permanently inside IndexedDB so they persist across launches
    const { entries: patchedEntries, folders: newFolders, fallbackRecords } =
      await fileListToEntriesAsync(fileArr, cleanTarget);
    await saveFallbackFilesBatch(fallbackRecords);
    const now = Date.now();
    const newAudioRecs: Record<string, StoredTrackRecord> = {};
    for (const e of patchedEntries) {
      if (e.category === 'audio' && !trackRecordsRef.current[e.id]) {
        const origDate = e.lastModified > 0 ? e.lastModified : now;
        const rec: StoredTrackRecord = {
          id: e.id,
          title: e.name.replace(/\.[^.]+$/, ''),
          artist: '<unknown>',
          album: e.folderPath.split('/').pop() || '',
          genre: '',
          duration: 0,
          playCount: 0,
          lastPlayedAt: 0,
          addedAt: origDate,
          originalFileDate: origDate,
          importedAt: now,
          isFavorite: false,
        };
        void saveTrackRecord(rec);
        newAudioRecs[e.id] = rec;
      }
    }
    if (Object.keys(newAudioRecs).length > 0) {
      trackRecordsRef.current = { ...trackRecordsRef.current, ...newAudioRecs };
      setTrackRecords((prev) => ({ ...prev, ...newAudioRecs }));
    }
    setEntries((prev) => {
      const map = new Map(prev.map((p) => [p.id, p]));
      for (const e of patchedEntries) map.set(e.id, e);
      return Array.from(map.values()).sort((a, b) => {
        const fCmp = compareFolderPaths(a.folderPath, b.folderPath);
        if (fCmp !== 0) return fCmp;
        return compareNatural(a.name, b.name);
      });
    });
    if (newFolders.length > 0) {
      setFolders((prev) => Array.from(new Set([...prev, ...newFolders])).sort(compareFolderPaths));
    }
    showToast(
      `Saved ${patchedEntries.length} file(s) inside "${cleanTarget || 'Internal Storage'}"`
    );
    void inspectAndLevelUploadedAudio(patchedEntries);
  };

  const handleSetTracksAudiobook = useCallback(
    async (trackIds: string[], isAudiobook: boolean) => {
      if (trackIds.length === 0) return;
      const now = Date.now();
      const updatedMap: Record<string, StoredTrackRecord> = {};
      for (const id of trackIds) {
        const entry = audioEntriesRef.current.find((e) => e.id === id);
        const existing = trackRecordsRef.current[id];
        const updated: StoredTrackRecord = {
          ...existing,
          id,
          title: existing?.title || entry?.name.replace(/\.[^.]+$/, '') || 'Track',
          artist: existing?.artist || '<unknown>',
          album: existing?.album || entry?.folderPath.split('/').pop() || '',
          genre: existing?.genre || '',
          duration: existing?.duration || 0,
          playCount: existing?.playCount || 0,
          lastPlayedAt: existing?.lastPlayedAt || 0,
          addedAt: existing?.addedAt || entry?.lastModified || now,
          isFavorite: existing?.isFavorite || false,
          isAudiobook,
        };
        updatedMap[id] = updated;
        await saveTrackRecord(updated);
      }
      trackRecordsRef.current = { ...trackRecordsRef.current, ...updatedMap };
      setTrackRecords((prev) => ({ ...prev, ...updatedMap }));
      showToast(
        isAudiobook
          ? `Moved ${trackIds.length} ${trackIds.length === 1 ? 'track' : 'tracks'} to Audiobooks`
          : `Moved ${trackIds.length} ${trackIds.length === 1 ? 'audiobook' : 'audiobooks'} back to Songs`
      );
    },
    [showToast]
  );

  const handleUploadAudioFromWorkspace = async (
    files: FileList,
    targetFolder?: string,
    options?: { allowVideos?: boolean; markAsAudiobook?: boolean }
  ) => {
    const allowVideos = Boolean(options?.allowVideos);
    const markAsAudiobook = Boolean(options?.markAsAudiobook);
    const cleanTarget = targetFolder && targetFolder !== 'Internal Storage' ? targetFolder : '';
    const fileArr = allowVideos
      ? Array.from(files)
      : Array.from(files).filter((f) => categorizeFile(f.name, f.type) !== 'video');
    if (fileArr.length === 0) {
      showToast('Only songs are added here — add videos manually in the Videos tab');
      return;
    }
    const hasVideoUpload = fileArr.some((f) => categorizeFile(f.name, f.type) === 'video');
    for (const f of fileArr) {
      if (f.lastModified > 0) {
        preservedOriginalDatesRef.current[f.name] = f.lastModified;
      }
    }
    if (rootHandle && !needsReconnect && !hasVideoUpload) {
      const count = await writeUploadedFilesToDirectory(rootHandle, cleanTarget, fileArr);
      if (count > 0) {
        await syncLiveDirectory();
        if (markAsAudiobook) {
          const uploadedNames = new Set(fileArr.map((f) => f.name));
          const matchedIds = entriesRef.current
            .filter(
              (e) =>
                e.category === 'audio' &&
                uploadedNames.has(e.name) &&
                (!cleanTarget || e.folderPath === cleanTarget || e.folderPath.endsWith(`/${cleanTarget}`))
            )
            .map((e) => e.id);
          if (matchedIds.length > 0) {
            await handleSetTracksAudiobook(matchedIds, true);
            return;
          }
        }
        showToast(
          cleanTarget
            ? `Uploaded ${count} file(s) inside "${cleanTarget}"`
            : `Uploaded ${count} file(s) — keeping folders, dates & art`
        );
        return;
      }
    }
    await handlePickMultipleFiles(files, cleanTarget || undefined, {
      allowVideos,
      markAsAudiobook,
    });
  };

  const handleChangeAudiobookSpeed = (speed: number) => {
    setAudiobookSpeed(speed);
    try {
      localStorage.setItem('symphony_audiobook_speed_v1', String(speed));
    } catch {
      // ignore
    }
    showToast(`Audiobook speed: ${speed}×`);
  };

  const handleResetAudiobookProgress = async (trackId: string) => {
    const existing = trackRecordsRef.current[trackId];
    const entry = audioEntriesRef.current.find((e) => e.id === trackId);
    const updated: StoredTrackRecord = {
      ...existing,
      id: trackId,
      title: existing?.title || entry?.name.replace(/\.[^.]+$/, '') || 'Audiobook',
      artist: existing?.artist || '<unknown>',
      album: existing?.album || entry?.folderPath.split('/').pop() || '',
      genre: existing?.genre || '',
      duration: existing?.duration || 0,
      playCount: existing?.playCount || 0,
      lastPlayedAt: existing?.lastPlayedAt || 0,
      addedAt: existing?.addedAt || entry?.lastModified || Date.now(),
      isFavorite: existing?.isFavorite || false,
      resumePositionSec: 0,
      completed: false,
      bookmarks: existing?.bookmarks,
    };
    await saveTrackRecord(updated);
    setTrackRecords((prev) => ({ ...prev, [trackId]: updated }));
    if (currentTrackId === trackId && audioRef.current) {
      audioRef.current.currentTime = 0;
      setCurrentTime(0);
    }
    showToast('Reset audiobook progress');
  };

  const handleAddAudiobookBookmark = async (
    trackId: string,
    timeSec: number,
    label?: string
  ) => {
    const existing = trackRecordsRef.current[trackId];
    const entry = audioEntriesRef.current.find((e) => e.id === trackId);
    const prevBookmarks = Array.isArray(existing?.bookmarks) ? existing.bookmarks : [];
    const safeTime = Math.max(0, Math.floor(timeSec));
    const bookmark: AudiobookBookmark = {
      id: `abm:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
      timeSec: safeTime,
      label: label?.trim() || `Bookmark #${prevBookmarks.length + 1}`,
      createdAt: Date.now(),
    };
    const nextBookmarks = [bookmark, ...prevBookmarks].sort((a, b) => a.timeSec - b.timeSec);
    const updated: StoredTrackRecord = {
      ...existing,
      id: trackId,
      title: existing?.title || entry?.name.replace(/\.[^.]+$/, '') || 'Audiobook',
      artist: existing?.artist || '<unknown>',
      album: existing?.album || entry?.folderPath.split('/').pop() || '',
      genre: existing?.genre || '',
      duration: existing?.duration || 0,
      playCount: existing?.playCount || 0,
      lastPlayedAt: existing?.lastPlayedAt || 0,
      addedAt: existing?.addedAt || entry?.lastModified || Date.now(),
      isFavorite: existing?.isFavorite || false,
      resumePositionSec: existing?.resumePositionSec || 0,
      completed: existing?.completed || false,
      bookmarks: nextBookmarks,
    };
    await saveTrackRecord(updated);
    setTrackRecords((prev) => ({ ...prev, [trackId]: updated }));
    showToast(`Saved audiobook bookmark`);
  };

  const handleDeleteAudiobookBookmark = async (trackId: string, bookmarkId: string) => {
    const existing = trackRecordsRef.current[trackId];
    if (!existing || !Array.isArray(existing.bookmarks)) return;
    const nextBookmarks = existing.bookmarks.filter((b) => b.id !== bookmarkId);
    const updated: StoredTrackRecord = {
      ...existing,
      bookmarks: nextBookmarks,
    };
    await saveTrackRecord(updated);
    setTrackRecords((prev) => ({ ...prev, [trackId]: updated }));
  };

  const handleRenameFile = async (entry: DeviceFileEntry, newName: string) => {
    const clean = newName.replace(/[\\/]/g, '').trim();
    if (!clean || clean === entry.name) return;
    if (entry.handle && entry.parentHandle) {
      const ok = await renameEntryInHandle(entry, clean);
      if (ok) {
        await syncLiveDirectory();
        showToast(`Renamed to "${clean}"`);
        return;
      }
    } else if (entry.nativePath && isNativeAndroidStorageAvailable()) {
      const ok = await renameNativeFile(entry.nativePath, clean);
      if (ok) {
        await syncLiveDirectory();
        showToast(`Renamed to "${clean}"`);
        return;
      }
    }
    setEntries((prev) =>
      prev.map((e) =>
        e.id === entry.id
          ? {
              ...e,
              name: clean,
              relativePath: e.folderPath ? `${e.folderPath}/${clean}` : clean,
            }
          : e
      )
    );
    showToast(`Renamed to "${clean}"`);
  };

  const handleDeleteFile = async (entry: DeviceFileEntry) => {
    let deletedFromPhone = false;
    if (entry.handle && entry.parentHandle) {
      deletedFromPhone = await deleteEntryFromHandle(entry);
    } else if (entry.nativePath && isNativeAndroidStorageAvailable()) {
      deletedFromPhone = await deleteNativeFile(entry.nativePath);
    }
    setEntries((prev) => prev.filter((e) => e.id !== entry.id));
    purgeDeletedIds([entry.id]);
    setReconciledDeletionsCount((c) => c + 1);
    if (deletedFromPhone) {
      await syncLiveDirectory();
      showToast(`THE RECONING OF ALL THINGS: deleted "${entry.name}" from phone & player`);
    } else {
      showToast(`Deleted "${entry.name}" from player`);
    }
  };

  const handleDeleteFiles = async (entriesToDelete: DeviceFileEntry[]) => {
    if (entriesToDelete.length === 0) return;
    if (entriesToDelete.length === 1) {
      await handleDeleteFile(entriesToDelete[0]);
      return;
    }
    let anyDeletedFromPhone = false;
    const deletedIds: string[] = [];
    for (const entry of entriesToDelete) {
      let deletedFromPhone = false;
      if (entry.handle && entry.parentHandle) {
        deletedFromPhone = await deleteEntryFromHandle(entry);
      } else if (entry.nativePath && isNativeAndroidStorageAvailable()) {
        deletedFromPhone = await deleteNativeFile(entry.nativePath);
      }
      if (deletedFromPhone) anyDeletedFromPhone = true;
      deletedIds.push(entry.id);
    }
    const deletedSet = new Set(deletedIds);
    setEntries((prev) => prev.filter((e) => !deletedSet.has(e.id)));
    purgeDeletedIds(deletedIds);
    setReconciledDeletionsCount((c) => c + deletedIds.length);
    if (anyDeletedFromPhone) {
      await syncLiveDirectory();
    }
    showToast(`Deleted ${deletedIds.length} items`);
  };

  // Universe AI Image Handlers
  const handleGenerateUniverseAiImage = async (
    themeId: PdfThemeId,
    customPrompt?: string
  ) => {
    const preset = PDF_THEME_PRESETS[themeId];
    setGeneratingThemeId(themeId);
    setAiError(null);
    try {
      const res = await fetch('/api/universe-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          themeId,
          label: preset.label,
          prompt: customPrompt || preset.aiPrompt,
          aspectRatio: '16:9',
        }),
      });
      const data = (await res.json()) as { imageDataUrl?: string; error?: string };
      if (!res.ok || !data.imageDataUrl) {
        throw new Error(data.error || `Server error (${res.status})`);
      }
      const next = await saveUniverseImage(themeId, data.imageDataUrl);
      setUniverseImages(next);
      showToast(`Generated ${preset.label} AI backdrop`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to generate AI universe image.';
      setAiError(msg);
      showToast(msg);
    } finally {
      setGeneratingThemeId(null);
    }
  };

  const handleClearUniverseAiImage = (themeId: string) => {
    void deleteUniverseImage(themeId).then((next) => {
      setUniverseImages(next);
      showToast('Restored procedural universe backdrop');
    });
  };

  const currentAudioMeta = currentTrackId ? trackMetaMap[currentTrackId] : null;

  const navItems: { id: MainWorkspace; label: string; icon: React.ReactNode }[] = [
    { id: 'audio', label: 'Audio', icon: <Music className="h-5 w-5" /> },
    { id: 'pdf', label: 'PDFs', icon: <FileText className="h-5 w-5" /> },
    { id: 'files', label: 'Files', icon: <HardDrive className="h-5 w-5" /> },
    { id: 'wallpapers', label: 'Wallpapers', icon: <Wallpaper className="h-5 w-5" /> },
  ];

  const isWallpaperVisible =
    Boolean(effectiveBackgroundWallpaper) &&
    wallpaperConfig.scope !== 'off' &&
    (wallpaperConfig.scope === 'global' ||
      (wallpaperConfig.scope === 'audio' && workspace === 'audio') ||
      (wallpaperConfig.scope === 'pdf' && workspace === 'pdf'));

  const visibleWallpaperPalette = isWallpaperVisible ? wallpaperPalette : null;

  return (
    <div className="relative flex h-dvh w-full overflow-hidden bg-[#09090b] text-zinc-100">
      {/* 4K GIF / Photo / Song Background Wallpaper Layer */}
      <WallpaperLayer
        wallpaper={effectiveBackgroundWallpaper}
        config={wallpaperConfig}
        activeWorkspace={workspace}
      />

      {/* Desktop Side Navigation Rail (PC Dimension) */}
      {isPcDimension && (
      <aside
        className={`relative z-20 flex w-60 shrink-0 flex-col justify-between border-r border-zinc-800/70 p-4 transition-colors duration-300 ${
          visibleWallpaperPalette ? '' : isWallpaperVisible ? 'bg-black/65' : 'bg-[#09090b]'
        }`}
        style={
          visibleWallpaperPalette
            ? {
                backgroundColor: visibleWallpaperPalette.navBg,
                borderColor: visibleWallpaperPalette.subtleBorder,
              }
            : undefined
        }
      >
        <div className="space-y-6">
          <div className="px-2 pt-1">
            <span className="font-display text-xl font-bold tracking-tight text-white">
              Symphony No. 9
            </span>
          </div>

          <nav className="space-y-1">
            {navItems.map((item) => {
              const active = workspace === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setWorkspace(item.id)}
                  className={`flex min-h-[46px] w-full items-center gap-3 rounded-xl px-3.5 text-sm font-medium transition-colors ${
                    active
                      ? visibleWallpaperPalette
                        ? 'text-white'
                        : 'bg-violet-600/20 text-white'
                      : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100'
                  }`}
                  style={
                    active && visibleWallpaperPalette
                      ? { backgroundColor: visibleWallpaperPalette.accentSoftBg }
                      : undefined
                  }
                >
                  <span
                    className={active && !visibleWallpaperPalette ? 'text-violet-400' : ''}
                    style={
                      active && visibleWallpaperPalette
                        ? { color: visibleWallpaperPalette.accentLight }
                        : undefined
                    }
                  >
                    {item.icon}
                  </span>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2 border-t border-zinc-800/80 pt-4">
          {needsReconnect && rootHandle && (
            <button
              type="button"
              onClick={() => void handleReconnectSavedFolder()}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-amber-300 px-3 text-xs font-semibold text-zinc-950 hover:bg-amber-200"
            >
              <FolderOpen className="h-4 w-4" />
              <span>Reconnect "{rootHandle.name}"</span>
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              setLayoutMode(
                layoutMode === 'auto' ? 'android' : layoutMode === 'android' ? 'pc' : 'auto'
              )
            }
            title="Switch between Auto, PC, and Android dimensions"
            className="flex min-h-[42px] w-full items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950 px-3 text-xs font-medium text-zinc-200 hover:bg-zinc-900"
          >
            <span className="flex items-center gap-2">
              {isPcDimension ? (
                <Monitor className="h-4 w-4 text-violet-400" />
              ) : (
                <Smartphone className="h-4 w-4 text-violet-400" />
              )}
              <span>Dimension</span>
            </span>
            <span className="font-mono text-[11px] text-zinc-400">
              {layoutMode === 'auto' ? 'Auto (PC)' : layoutMode === 'pc' ? 'PC' : 'Android'}
            </span>
          </button>
          <button
            type="button"
            onClick={handleOpenGestureSecurity}
            className="flex min-h-[44px] w-full items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950 px-3 text-xs font-medium text-zinc-200 hover:bg-zinc-900"
          >
            <span className="flex items-center gap-2">
              {isGestureLockActive && !isSecurityUnlocked ? (
                <Lock className="h-4 w-4 text-amber-300" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
              )}
              <span>Gesture Security</span>
            </span>
            <span className="font-mono text-[11px] text-amber-300">
              {isGestureLockActive ? (isSecurityUnlocked ? 'Unlocked' : 'Locked') : 'Off'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => void handleExportStandaloneHtml()}
            className="flex min-h-[44px] w-full items-center justify-between rounded-xl border border-cyan-500/30 bg-cyan-950/20 px-3 text-xs font-medium text-cyan-200 hover:bg-cyan-950/35"
          >
            <span className="flex items-center gap-2">
              <FileCode2 className="h-4 w-4 text-cyan-300" />
              <span>Export Standalone HTML</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => setPermissionsOpen(true)}
            className="flex min-h-[44px] w-full items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950 px-3 text-xs font-medium text-zinc-200 hover:bg-zinc-900"
          >
            <span className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-amber-300" />
              <span>Storage & Permissions</span>
            </span>
            <span className="font-mono text-[11px] text-zinc-400">{entries.length}</span>
          </button>
          <PWAInstallButton variant="compact" />
        </div>
      </aside>
      )}

      {/* Main Content Area */}
      <main className="relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Reconnect Banner after Page Reload if FileSystemHandle needs user gesture (Android dimension) */}
        {!isPcDimension && needsReconnect && rootHandle && (
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-950/50 px-4 py-2 backdrop-blur-md">
            <p className="truncate text-xs text-amber-200">
              Tap to resume real-time access to "{rootHandle.name}"
            </p>
            <button
              type="button"
              onClick={() => void handleReconnectSavedFolder()}
              className="min-h-[36px] shrink-0 rounded-lg bg-amber-300 px-3 text-xs font-semibold text-zinc-950"
            >
              Reconnect
            </button>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-hidden">
          {workspace === 'audio' && (
            <AudioWorkspace
              audioEntries={audioEntries}
              folders={folders}
              trackMetaMap={trackMetaMap}
              playlists={playlists}
              queueIds={queueIds}
              currentTrackId={currentTrackId}
              isPlaying={isPlaying}
              currentTime={currentTime}
              duration={duration}
              shuffle={shuffle}
              repeatMode={repeatMode}
              volume={volume}
              hasLiveFolder={Boolean(rootHandle) || nativeStorageConnected}
              wallpaperActive={isWallpaperVisible}
              wallpaperPalette={visibleWallpaperPalette}
              deviceDimension={deviceDimension}
              deviceLayoutMode={layoutMode}
              onChangeDeviceLayoutMode={setLayoutMode}
              onOpenPermissions={() => setPermissionsOpen(true)}
              onScanPhoneSongs={handleScanPhoneSongs}
              onScanFallbackDirectory={handlePickFallbackDirectory}
              scanningPhone={syncing}
              libraryHydrating={libraryHydrating}
              onRescanOriginalMetadata={handleRescanOriginalArtAndDates}
              onPlayTrack={(id, listIds, options) => void playTrackById(id, listIds, options)}
              onTogglePlayPause={handleTogglePlayPause}
              onPrevTrack={handlePrevTrack}
              onNextTrack={handleNextTrack}
              onSeek={handleSeek}
              audiobookSpeed={audiobookSpeed}
              onChangeAudiobookSpeed={handleChangeAudiobookSpeed}
              onResetAudiobookProgress={(id) => void handleResetAudiobookProgress(id)}
              onAddAudiobookBookmark={(id, sec, label) =>
                void handleAddAudiobookBookmark(id, sec, label)
              }
              onDeleteAudiobookBookmark={(id, bId) =>
                void handleDeleteAudiobookBookmark(id, bId)
              }
              onUploadAudioFiles={handleUploadAudioFromWorkspace}
              onSetTracksAudiobook={handleSetTracksAudiobook}
              wallpaperConfig={wallpaperConfig}
              onUpdateWallpaperConfig={handleUpdateWallpaperConfig}
              onSetSongAsBackground={handleSetSongAsBackground}
              onToggleShuffle={() => setShuffle((s) => !s)}
              onCycleRepeat={() =>
                setRepeatMode((m) => (m === 'off' ? 'all' : m === 'all' ? 'one' : 'off'))
              }
              onChangeVolume={handleVolumeChange}
              onToggleFavorite={(id) => void handleToggleFavorite(id)}
              onAddToQueue={(id, playNext) => {
                setQueueIds((prev) => {
                  const filtered = prev.filter((x) => x !== id);
                  if (playNext && currentTrackId) {
                    const idx = filtered.indexOf(currentTrackId);
                    if (idx >= 0) {
                      const copy = [...filtered];
                      copy.splice(idx + 1, 0, id);
                      return copy;
                    }
                  }
                  return [...filtered, id];
                });
                showToast(playNext ? 'Queued to play next' : 'Added to queue');
              }}
              onAddTracksToQueue={(ids) => {
                if (ids.length === 0) return;
                setQueueIds((prev) => {
                  const existing = new Set(prev);
                  const added = ids.filter((id) => !existing.has(id));
                  return [...prev, ...added];
                });
                showToast(`Added ${ids.length} track(s) to queue`);
              }}
              onRemoveFromQueue={(idx) =>
                setQueueIds((prev) => prev.filter((_, i) => i !== idx))
              }
              onMoveQueueItem={(from, to) =>
                setQueueIds((prev) => {
                  const copy = [...prev];
                  const [item] = copy.splice(from, 1);
                  copy.splice(to, 0, item);
                  return copy;
                })
              }
              onClearQueue={() => setQueueIds([])}
              onOpenArtworkEditor={(entry) => setArtworkEntry(entry)}
              onSaveTrackLyrics={(id, lyrics) => handleSaveTrackMetadata(id, { lyrics })}
              onCreatePlaylist={(name) => {
                const pl: UserPlaylist = {
                  id: `pl:${Date.now()}`,
                  name,
                  trackIds: [],
                  createdAt: Date.now(),
                };
                void savePlaylist(pl);
                setPlaylists((prev) => [...prev, pl]);
              }}
              onCreatePlaylistWithTracks={(name, ids) => {
                const pl: UserPlaylist = {
                  id: `pl:${Date.now()}`,
                  name,
                  trackIds: Array.from(new Set(ids)),
                  createdAt: Date.now(),
                };
                void savePlaylist(pl);
                setPlaylists((prev) => [...prev, pl]);
                showToast(`Created "${name}" with ${pl.trackIds.length} track(s)`);
              }}
              onAddTrackToPlaylist={(playlistId, trackId) => {
                setPlaylists((prev) =>
                  prev.map((pl) => {
                    if (pl.id !== playlistId || pl.trackIds.includes(trackId)) return pl;
                    const updated = { ...pl, trackIds: [...pl.trackIds, trackId] };
                    void savePlaylist(updated);
                    return updated;
                  })
                );
                showToast('Added to playlist');
              }}
              onAddTracksToPlaylist={(playlistId, trackIds) => {
                if (trackIds.length === 0) return;
                setPlaylists((prev) =>
                  prev.map((pl) => {
                    if (pl.id !== playlistId) return pl;
                    const merged = Array.from(new Set([...pl.trackIds, ...trackIds]));
                    const updated = { ...pl, trackIds: merged };
                    void savePlaylist(updated);
                    return updated;
                  })
                );
                showToast(`Added ${trackIds.length} track(s) to playlist`);
              }}
              onRemoveTrackFromPlaylist={(playlistId, trackId) => {
                setPlaylists((prev) =>
                  prev.map((pl) => {
                    if (pl.id !== playlistId) return pl;
                    const updated = {
                      ...pl,
                      trackIds: pl.trackIds.filter((id) => id !== trackId),
                    };
                    void savePlaylist(updated);
                    return updated;
                  })
                );
              }}
              onDeletePlaylist={(id) => {
                void dbDeletePlaylist(id);
                setPlaylists((prev) => prev.filter((p) => p.id !== id));
              }}
              onSaveSmartPlaylists={(items) => {
                if (items.length === 0) return;
                setPlaylists((prev) => {
                  const next = [...prev];
                  for (const item of items) {
                    const existingIdx = next.findIndex(
                      (p) =>
                        p.isSmart &&
                        p.smartRule?.groupBy === item.smartRule.groupBy &&
                        p.smartRule?.value.toLowerCase() === item.smartRule.value.toLowerCase()
                    );
                    if (existingIdx >= 0) {
                      const updated: UserPlaylist = {
                        ...next[existingIdx],
                        name: item.name,
                        trackIds: item.trackIds,
                        smartRule: item.smartRule,
                      };
                      next[existingIdx] = updated;
                      void savePlaylist(updated);
                    } else {
                      const created: UserPlaylist = {
                        id: `smart:${item.smartRule.groupBy}:${Date.now()}:${Math.random()
                          .toString(36)
                          .slice(2, 6)}`,
                        name: item.name,
                        trackIds: item.trackIds,
                        createdAt: Date.now(),
                        isSmart: true,
                        smartRule: item.smartRule,
                      };
                      next.push(created);
                      void savePlaylist(created);
                    }
                  }
                  return next;
                });
                showToast(
                  items.length === 1
                    ? `Saved Smart Playlist "${items[0].name}"`
                    : `Generated ${items.length} Smart Playlists`
                );
              }}
              videoEntries={videoEntries}
              videoMetaMap={videoMetaMap}
              subtitleEntries={subtitleEntries}
              pdfEntries={pdfEntries}
              savedLinks={savedLinks}
              onOpenWorkspace={(ws) => setWorkspace(ws)}
              onSaveLink={(item) => {
                setSavedLinks((prev) => {
                  const exists = prev.some((l) => l.id === item.id);
                  const next = exists
                    ? prev.map((l) => (l.id === item.id ? item : l))
                    : [item, ...prev];
                  void saveSavedLinks(next);
                  return next;
                });
                showToast(`Saved link "${item.title}"`);
              }}
              onDeleteLink={(id) => {
                setSavedLinks((prev) => {
                  const next = prev.filter((l) => l.id !== id);
                  void saveSavedLinks(next);
                  return next;
                });
                showToast('Removed link');
              }}
              onOpenPdf={handleRequestOpenPdf}
              onPauseAudio={() => {
                if (audioRef.current && !audioRef.current.paused) {
                  audioRef.current.pause();
                }
                if (ambientAudioRef.current && !ambientAudioRef.current.paused) {
                  ambientAudioRef.current.pause();
                }
                if (ambientAudioConfigRef.current.playMode === 'always' && ambientAudioConfigRef.current.enabled) {
                  const pausedCfg = { ...ambientAudioConfigRef.current, enabled: false };
                  setAmbientAudioConfig(pausedCfg);
                  saveAmbientAudioConfig(pausedCfg);
                }
              }}
              ambientAudioConfig={ambientAudioConfig}
              isAmbientPlaying={isAmbientPlaying}
              onUpdateAmbientAudioConfig={handleUpdateAmbientAudioConfig}
              onSetSongAsAmbience={handleSetSongAsAmbience}
              sleepTimerRemainingSec={sleepTimerRemainingSec}
              onStartSleepTimer={handleStartSleepTimer}
              onExtendSleepTimer={handleExtendSleepTimer}
              onCancelSleepTimer={handleCancelSleepTimer}
              onClearRecentlyPlayed={() => {
                const updatedEntries: StoredTrackRecord[] = [];
                setTrackRecords((prev) => {
                  const next = { ...prev };
                  for (const [id, rec] of Object.entries(prev)) {
                    if (rec.lastPlayedAt > 0) {
                      const cleared = { ...rec, lastPlayedAt: 0 };
                      next[id] = cleared;
                      updatedEntries.push(cleared);
                    }
                  }
                  return next;
                });
                for (const rec of updatedEntries) {
                  void saveTrackRecord(rec);
                }
                showToast('Cleared recently played history');
              }}
              onDeleteFile={handleDeleteFile}
              onDeleteFiles={handleDeleteFiles}
              gestureLockEnabled={isGestureLockActive}
              onOpenGestureSecurity={handleOpenGestureSecurity}
              onExportStandaloneHtml={() => void handleExportStandaloneHtml()}
              audioSettings={audioSettings}
              onUpdateAudioSettings={handleUpdateAudioSettings}
              onShowToast={showToast}
            />
          )}

          {workspace === 'pdf' && (
            <PdfWorkspace
              pdfEntries={pdfEntries}
              libraryHydrating={libraryHydrating}
              pdfStates={pdfStates}
              activeTheme={activePdfTheme}
              universeImages={universeImages}
              generatingThemeId={generatingThemeId}
              aiError={aiError}
              savedLinks={savedLinks}
              voiceReaders={allVoiceReaders}
              activeVoiceReaderId={activeVoiceReaderId}
              ttsServerUrl={ttsServerUrl}
              onSaveTtsServerUrl={(url) => {
                setTtsServerUrl(url);
                void saveTtsServerUrl(url);
                showToast(url ? 'Saved Cloud TTS Server URL' : 'Restored default Cloud TTS Server');
              }}
              onChangeTheme={(theme) => {
                setActivePdfTheme(theme);
                setAiError(null);
                void saveActivePdfTheme(theme);
              }}
              onGenerateAiImage={handleGenerateUniverseAiImage}
              onClearAiImage={handleClearUniverseAiImage}
              onOpenPdf={handleRequestOpenPdf}
              onToggleStar={(id) => {
                const targetEntry = pdfEntries.find((e) => e.id === id);
                setPdfStates((prev) => {
                  const curr = prev[id];
                  const next: PdfDocState = {
                    ...curr,
                    id,
                    starred: !(curr?.starred || false),
                    lastOpenedAt: curr?.lastOpenedAt || 0,
                    addedAt: curr?.addedAt || targetEntry?.lastModified || Date.now(),
                    currentPage: curr?.currentPage || 1,
                    totalPages: curr?.totalPages || 0,
                    zoom: curr?.zoom || 1,
                  };
                  void savePdfState(next);
                  return { ...prev, [id]: next };
                });
              }}
              onSavePdfMetadata={(id, updates) => {
                const targetEntry = pdfEntries.find((e) => e.id === id);
                setPdfStates((prev) => {
                  const curr = prev[id] || {
                    id,
                    starred: false,
                    lastOpenedAt: 0,
                    addedAt: targetEntry?.lastModified || Date.now(),
                    currentPage: 1,
                    totalPages: 0,
                    zoom: 1,
                  };
                  const next: PdfDocState = {
                    ...curr,
                    author: updates.author,
                    year: updates.year,
                    tags: updates.tags,
                    summaryNotes: updates.summaryNotes,
                    addedAt: curr.addedAt || targetEntry?.lastModified || Date.now(),
                  };
                  void savePdfState(next);
                  return { ...prev, [id]: next };
                });
                showToast('Saved PDF metadata & tags');
              }}
              onSaveLink={(item) => {
                setSavedLinks((prev) => {
                  const exists = prev.some((l) => l.id === item.id);
                  const next = exists
                    ? prev.map((l) => (l.id === item.id ? item : l))
                    : [item, ...prev];
                  void saveSavedLinks(next);
                  return next;
                });
                showToast(`Saved link "${item.title}"`);
              }}
              onDeleteLink={(id) => {
                setSavedLinks((prev) => {
                  const next = prev.filter((l) => l.id !== id);
                  void saveSavedLinks(next);
                  return next;
                });
                showToast('Removed link');
              }}
              onSelectVoiceReader={(id) => {
                setActiveVoiceReaderId(id);
                void saveActiveVoiceReaderId(id);
              }}
              onSaveCustomVoiceReader={(reader) => {
                setCustomVoiceReaders((prev) => {
                  const next = [reader, ...prev.filter((r) => r.id !== reader.id)];
                  void saveCustomVoiceReaders(next);
                  return next;
                });
                showToast(`Saved AI voice reader "${reader.name}"`);
              }}
              onDeleteCustomVoiceReader={(id) => {
                setCustomVoiceReaders((prev) => {
                  const next = prev.filter((r) => r.id !== id);
                  void saveCustomVoiceReaders(next);
                  return next;
                });
                if (activeVoiceReaderId === id) {
                  setActiveVoiceReaderId('builtin:kore-audiobook');
                  void saveActiveVoiceReaderId('builtin:kore-audiobook');
                }
              }}
              onImportPdfFiles={handlePickMultipleFiles}
              onOpenPermissions={() => setPermissionsOpen(true)}
              onDeleteFile={handleDeleteFile}
              wallpaperActive={isWallpaperVisible}
              gestureLockEnabled={isGestureLockActive}
              lockPdfReader={gestureLockSettings.lockPdfReader}
              isSecurityUnlocked={isSecurityUnlocked}
              onOpenSecuritySettings={handleOpenGestureSecurity}
              onLockNow={lockSecurityNow}
              isPcLayout={isPcDimension}
            />
          )}

          {workspace === 'files' && (
            <FilesWorkspace
              allEntries={entries}
              libraryHydrating={libraryHydrating}
              folders={folders}
              trackMetaMap={trackMetaMap}
              videoMetaMap={videoMetaMap}
              pdfStates={pdfStates}
              hasLiveFolder={Boolean(rootHandle)}
              linkedFolderName={rootHandle?.name || null}
              realTimeSyncEnabled={permissions.realTimeSyncEnabled}
              syncing={syncing}
              onOpenPermissions={() => setPermissionsOpen(true)}
              onManualSync={() => syncLiveDirectory()}
              onCreateFolder={handleCreateFolder}
              onUploadToFolder={handleUploadToFolder}
              onRenameFile={handleRenameFile}
              onDeleteFile={handleDeleteFile}
              onDeleteFiles={handleDeleteFiles}
              onOpenAudio={(entry) => {
                setWorkspace('audio');
                void playTrackById(
                  entry.id,
                  audioEntries.map((e) => e.id)
                );
              }}
              onPlayAudioBatch={(trackIds) => {
                if (trackIds.length === 0) return;
                setWorkspace('audio');
                void playTrackById(trackIds[0], trackIds);
              }}
              onOpenPdf={handleRequestOpenPdf}
              onSetAsWallpaper={async (entry) => {
                const file = await resolveEntryFile(entry);
                if (file) {
                  await handleAddWallpaperFile(file);
                  setWorkspace('wallpapers');
                }
              }}
              onAssignImageToTrack={(imgEntry) => setAssignImageEntry(imgEntry)}
              wallpaperActive={isWallpaperVisible}
              wallpaperPalette={visibleWallpaperPalette}
              gestureLockEnabled={isGestureLockActive}
              lockSensitiveFolders={gestureLockSettings.lockSensitiveFolders}
              lockedFolderPaths={gestureLockSettings.lockedFolderPaths}
              isSecurityUnlocked={isSecurityUnlocked}
              onRequestUnlockFolder={(folderPath, onUnlocked) =>
                requestSecurityUnlock(
                  'Sensitive Folder Locked',
                  `Draw your finger gesture to access "${folderPath}"`,
                  onUnlocked
                )
              }
              onToggleFolderSensitive={handleToggleFolderLock}
              onOpenSecuritySettings={handleOpenGestureSecurity}
              onLockNow={lockSecurityNow}
              isPcLayout={isPcDimension}
            />
          )}

          {workspace === 'wallpapers' && (
            <WallpaperStudio
              wallpapers={wallpapers}
              config={wallpaperConfig}
              deviceMediaFiles={entries}
              audioEntries={audioEntries}
              trackMetaMap={trackMetaMap}
              currentTrackId={currentTrackId}
              onAddWallpaperFile={handleAddWallpaperFile}
              onUpdateConfig={handleUpdateWallpaperConfig}
              onDeleteWallpaper={handleDeleteWallpaper}
            />
          )}
        </div>

        {/* Outside-Audio Mini-Player: Full Desktop Dock on PC vs Compact Mobile Bar on Android */}
        {currentAudioMeta && workspace !== 'audio' && (
          isPcDimension ? (
            <div
              className={`relative z-20 grid h-20 shrink-0 grid-cols-12 items-center gap-4 border-t border-zinc-800/80 px-6 backdrop-blur-xl transition-colors duration-200 ${
                visibleWallpaperPalette ? '' : isWallpaperVisible ? 'bg-black/80' : 'bg-[#121216]/95'
              }`}
              style={
                visibleWallpaperPalette
                  ? {
                      backgroundColor: visibleWallpaperPalette.miniBg,
                      borderColor: visibleWallpaperPalette.subtleBorder,
                      color: visibleWallpaperPalette.text,
                    }
                  : undefined
              }
            >
              <button
                type="button"
                onClick={() => setWorkspace('audio')}
                className="col-span-4 flex min-w-0 items-center gap-3 text-left hover:opacity-90"
              >
                <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-zinc-900">
                  {currentAudioMeta.coverUrl ? (
                    <img
                      src={currentAudioMeta.coverUrl}
                      alt={currentAudioMeta.title}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Music className="h-5 w-5 text-zinc-500" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p
                    className="truncate text-sm font-semibold"
                    style={{ color: visibleWallpaperPalette ? visibleWallpaperPalette.text : '#ffffff' }}
                  >
                    {currentAudioMeta.title}
                  </p>
                  <p
                    className="truncate text-xs"
                    style={{
                      color: visibleWallpaperPalette ? visibleWallpaperPalette.mutedText : '#a1a1aa',
                    }}
                  >
                    {currentAudioMeta.artist}
                  </p>
                </div>
              </button>

              <div className="col-span-5 flex flex-col items-center justify-center gap-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShuffle((s) => !s)}
                    aria-label="Toggle shuffle"
                    className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-white/10 ${
                      shuffle ? 'text-violet-400' : 'text-zinc-400'
                    }`}
                    style={
                      shuffle && visibleWallpaperPalette
                        ? { color: visibleWallpaperPalette.accentLight }
                        : undefined
                    }
                  >
                    <Shuffle className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handlePrevTrack}
                    aria-label="Previous track"
                    className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-200 hover:bg-white/10"
                  >
                    <SkipBack className="h-4 w-4 fill-current" />
                  </button>
                  <button
                    type="button"
                    onClick={handleTogglePlayPause}
                    aria-label={isPlaying ? 'Pause' : 'Play'}
                    className={`flex h-9 w-9 items-center justify-center rounded-full transition-transform active:scale-95 ${
                      visibleWallpaperPalette ? '' : 'bg-violet-600 text-white'
                    }`}
                    style={
                      visibleWallpaperPalette
                        ? {
                            backgroundColor: visibleWallpaperPalette.accent,
                            color: visibleWallpaperPalette.accentContrastText,
                          }
                        : undefined
                    }
                  >
                    {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleNextTrack()}
                    aria-label="Next track"
                    className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-200 hover:bg-white/10"
                  >
                    <SkipForward className="h-4 w-4 fill-current" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setRepeatMode((m) => (m === 'off' ? 'all' : m === 'all' ? 'one' : 'off'))
                    }
                    aria-label={`Repeat: ${repeatMode}`}
                    className={`relative flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-white/10 ${
                      repeatMode !== 'off' ? 'text-violet-400' : 'text-zinc-400'
                    }`}
                    style={
                      repeatMode !== 'off' && visibleWallpaperPalette
                        ? { color: visibleWallpaperPalette.accentLight }
                        : undefined
                    }
                  >
                    <Repeat className="h-3.5 w-3.5" />
                    {repeatMode === 'one' && (
                      <span className="absolute right-1 top-1 font-mono text-[8px] font-bold">1</span>
                    )}
                  </button>
                </div>
                <div className="flex w-full max-w-md items-center gap-2">
                  <span className="w-10 text-right font-mono text-[10px] text-zinc-400 tabular-nums">
                    {formatDuration(currentTime)}
                  </span>
                  <div className="flex-1">
                    <SteadyScrubber
                      value={currentTime}
                      max={duration > 0 ? duration : currentAudioMeta.duration || 1}
                      onChange={handleSeek}
                      accentColor={
                        visibleWallpaperPalette ? visibleWallpaperPalette.accentLight : '#8b5cf6'
                      }
                      ariaLabel="Seek audio position"
                    />
                  </div>
                  <span className="w-10 font-mono text-[10px] text-zinc-400 tabular-nums">
                    {formatDuration(duration > 0 ? duration : currentAudioMeta.duration || 0)}
                  </span>
                </div>
              </div>

              <div className="col-span-3 flex items-center justify-end gap-2">
                <Volume2 className="h-4 w-4 shrink-0 text-zinc-400" />
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={volume}
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                  aria-label="Playback volume"
                  className="w-24 accent-violet-400"
                />
                <button
                  type="button"
                  onClick={() => setWorkspace('audio')}
                  aria-label="Open audio player"
                  title="Open Audio Player"
                  className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10 hover:text-white"
                >
                  <Maximize2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ) : (
            <div
              className={`relative z-20 flex h-14 shrink-0 items-center justify-between gap-3 border-t border-zinc-800/80 px-4 transition-colors duration-200 ${
                visibleWallpaperPalette ? '' : isWallpaperVisible ? 'bg-black/75' : 'bg-[#121216]'
              }`}
              style={
                visibleWallpaperPalette
                  ? {
                      backgroundColor: visibleWallpaperPalette.miniBg,
                      borderColor: visibleWallpaperPalette.subtleBorder,
                      color: visibleWallpaperPalette.text,
                    }
                  : undefined
              }
            >
              <button
                type="button"
                onClick={() => setWorkspace('audio')}
                className="flex min-w-0 flex-1 items-center gap-3 text-left"
              >
                <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-zinc-900 flex items-center justify-center">
                  {currentAudioMeta.coverUrl ? (
                    <img
                      src={currentAudioMeta.coverUrl}
                      alt={currentAudioMeta.title}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Music className="h-4 w-4 text-zinc-500" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p
                    className="truncate text-xs font-semibold"
                    style={{ color: visibleWallpaperPalette ? visibleWallpaperPalette.text : '#ffffff' }}
                  >
                    {currentAudioMeta.title}
                  </p>
                  <p
                    className="truncate text-[11px]"
                    style={{
                      color: visibleWallpaperPalette ? visibleWallpaperPalette.mutedText : '#a1a1aa',
                    }}
                  >
                    {currentAudioMeta.artist}
                  </p>
                </div>
              </button>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleTogglePlayPause}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors ${
                    visibleWallpaperPalette ? '' : 'bg-violet-600 text-white'
                  }`}
                  style={
                    visibleWallpaperPalette
                      ? {
                          backgroundColor: visibleWallpaperPalette.accent,
                          color: visibleWallpaperPalette.accentContrastText,
                        }
                      : undefined
                  }
                >
                  {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => handleNextTrack()}
                  aria-label="Next track"
                  className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-300 hover:bg-zinc-800"
                  style={
                    visibleWallpaperPalette
                      ? { color: visibleWallpaperPalette.text }
                      : undefined
                  }
                >
                  <SkipForward className="h-4 w-4" />
                </button>
              </div>
            </div>
          )
        )}

        {/* Android Mobile Bottom Tab Bar (56px compact <= 15% sticky cap) */}
        {!isPcDimension && (
        <nav
          aria-label="Primary workspaces"
          className={`relative z-30 grid h-14 shrink-0 grid-cols-4 border-t border-zinc-800/80 transition-colors duration-200 ${
            visibleWallpaperPalette ? '' : isWallpaperVisible ? 'bg-black/75' : 'bg-[#09090b]'
          }`}
          style={
            visibleWallpaperPalette
              ? {
                  backgroundColor: visibleWallpaperPalette.navBg,
                  borderColor: visibleWallpaperPalette.subtleBorder,
                }
              : undefined
          }
        >
          {navItems.map((item) => {
            const active = workspace === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setWorkspace(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 transition-colors ${
                  active
                    ? visibleWallpaperPalette
                      ? ''
                      : 'text-[#5ea3ff]'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
                style={
                  active && visibleWallpaperPalette
                    ? { color: visibleWallpaperPalette.accentLight }
                    : undefined
                }
              >
                {item.icon}
                <span className="text-[10px] font-medium tracking-tight">{item.label}</span>
              </button>
            );
          })}
        </nav>
        )}
      </main>

      {/* Modals & Sheets */}
      <PermissionsSheet
        open={permissionsOpen}
        onClose={() => setPermissionsOpen(false)}
        permissions={permissions}
        hasLiveFolder={Boolean(rootHandle) || nativeStorageConnected}
        linkedFolderName={
          rootHandle?.name || (nativeStorageConnected ? 'Internal Storage' : null)
        }
        totalFilesCount={entries.length}
        reconciledDeletionsCount={reconciledDeletionsCount}
        nativeObserverActive={nativeObserverActive}
        onTogglePermission={handleTogglePermission}
        onToggleDisplayOverOtherApps={handleToggleDisplayOverOtherApps}
        onConnectLiveFolder={handleConnectLiveFolder}
        onPickFallbackDirectory={handlePickFallbackDirectory}
        onPickMultipleFiles={handlePickMultipleFiles}
        onManualSync={() => syncLiveDirectory()}
        onRescanOriginalMetadata={handleRescanOriginalArtAndDates}
        syncing={syncing}
        gestureLockSettings={gestureLockSettings}
        isSecurityUnlocked={isSecurityUnlocked}
        onOpenGestureSecurity={handleOpenGestureSecurity}
        onExportStandaloneHtml={() => void handleExportStandaloneHtml()}
        onExportBackup={handleExportLibraryBackup}
        onImportBackup={handleImportLibraryBackup}
        onClearAllUploadedData={handleClearAllUploadedData}
      />

      <GestureSecurityModal
        open={gestureSecurityOpen}
        settings={gestureLockSettings}
        folders={folders}
        isUnlocked={isSecurityUnlocked}
        onClose={() => setGestureSecurityOpen(false)}
        onToggleEnableLock={handleToggleEnableGestureLock}
        onRequestChangePattern={handleRequestChangePattern}
        onUpdateSettings={updateGestureSettings}
        onToggleFolderLock={handleToggleFolderLock}
        onLockNow={lockSecurityNow}
        onUnlockSession={() => {
          setGestureSecurityOpen(false);
          requestSecurityUnlock(
            'Unlock Session',
            'Draw your finger gesture to unlock protected areas',
            () => setGestureSecurityOpen(true)
          );
        }}
        onExportStandaloneHtml={() => void handleExportStandaloneHtml()}
      />

      <GestureLockModal
        open={gesturePrompt.open}
        mode={gesturePrompt.mode}
        targetTitle={gesturePrompt.title}
        targetSubtitle={gesturePrompt.subtitle}
        settings={gestureLockSettings}
        onBack={() => setGesturePrompt({ open: false, mode: 'unlock' })}
        onUnlockSuccess={() => {
          const cb = gesturePrompt.onVerified;
          markSecurityUnlocked();
          setGesturePrompt({ open: false, mode: 'unlock' });
          cb?.();
        }}
        onPatternSaved={(pattern) => {
          gesturePrompt.onPatternDone?.(pattern);
        }}
      />

      <ArtworkEditorModal
        open={Boolean(artworkEntry)}
        entry={artworkEntry}
        trackMeta={artworkEntry ? trackMetaMap[artworkEntry.id] || null : null}
        deviceImages={imageEntries}
        onClose={() => setArtworkEntry(null)}
        onSaveMetadata={handleSaveTrackMetadata}
      />

      <PdfReaderModal
        open={Boolean(openPdfEntry)}
        entry={openPdfEntry}
        docState={openPdfEntry ? pdfStates[openPdfEntry.id] || null : null}
        activeTheme={activePdfTheme}
        universeImages={universeImages}
        generatingThemeId={generatingThemeId}
        aiError={aiError}
        soundEnabled={pdfSoundEnabled}
        voiceReaders={allVoiceReaders}
        activeVoiceReaderId={activeVoiceReaderId}
        ttsServerUrl={ttsServerUrl}
        onSelectVoiceReader={(id) => {
          setActiveVoiceReaderId(id);
          void saveActiveVoiceReaderId(id);
        }}
        onToggleSound={() => {
          setPdfSoundEnabled((prev) => {
            const next = !prev;
            try {
              localStorage.setItem('kurodeck_pdf_sound', next ? '1' : '0');
            } catch {
              // ignore
            }
            return next;
          });
        }}
        onClose={() => {
          setOpenPdfEntry(null);
          if (isGestureLockActive && gestureLockSettings.autoLockMinutes === 0) {
            setSecurityUnlockedUntil(null);
          }
        }}
        onChangeTheme={(theme) => {
          setActivePdfTheme(theme);
          setAiError(null);
          void saveActivePdfTheme(theme);
        }}
        onGenerateAiImage={handleGenerateUniverseAiImage}
        onClearAiImage={handleClearUniverseAiImage}
        onUpdateDocState={(id, patch) => {
          setPdfStates((prev) => {
            const curr = prev[id] || {
              id,
              starred: false,
              lastOpenedAt: Date.now(),
              currentPage: 1,
              totalPages: 0,
              zoom: 1,
            };
            const merged = { ...curr, ...patch };
            void savePdfState(merged);
            return { ...prev, [id]: merged };
          });
        }}
      />

      {/* Track Picker Modal when assigning an Image from Files as Song Cover Art */}
      {assignImageEntry && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 sm:items-center sm:p-4"
          onClick={() => setAssignImageEntry(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-3xl border border-zinc-800 bg-[#141418] p-5 sm:rounded-2xl"
          >
            <h3 className="font-display text-base font-semibold text-white">
              Choose Song for "{assignImageEntry.name}"
            </h3>
            {audioEntries.length === 0 ? (
              <p className="mt-2 text-xs text-zinc-400">
                No audio tracks loaded yet.
              </p>
            ) : (
              <div className="steady-scroll mt-3 max-h-72 divide-y divide-zinc-800/80 overflow-y-auto">
                {audioEntries.map((track) => {
                  const meta = trackMetaMap[track.id];
                  return (
                    <button
                      key={track.id}
                      type="button"
                      onClick={async () => {
                        const imgFile = await resolveEntryFile(assignImageEntry);
                        if (!imgFile) return;
                        await handleSaveTrackMetadata(track.id, {
                          title: meta?.title || track.name.replace(/\.[^.]+$/, ''),
                          artist: meta?.artist || '<unknown>',
                          album: meta?.album || '',
                          genre: meta?.genre,
                          year: meta?.year,
                          coverBlob: imgFile,
                        });
                        setAssignImageEntry(null);
                      }}
                      className="flex min-h-[48px] w-full items-center justify-between gap-2 px-2 py-2 text-left hover:bg-zinc-800 rounded-lg"
                    >
                      <span className="truncate text-sm text-zinc-100">
                        {meta?.title || track.name}
                      </span>
                      <span className="shrink-0 text-xs text-zinc-400">
                        {meta?.artist || ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            <button
              type="button"
              onClick={() => setAssignImageEntry(null)}
              className="mt-3 min-h-[44px] w-full rounded-xl border border-zinc-800 text-sm text-zinc-300 hover:bg-zinc-900"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Quiet Toast Feedback */}
      {toast && (
        <div className="pointer-events-none fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-zinc-700/80 bg-zinc-900/95 px-4 py-2 text-xs font-medium text-zinc-100 shadow-lg backdrop-blur-md lg:bottom-6">
          {toast}
        </div>
      )}
    </div>
  );
}
