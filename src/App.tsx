import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FileCode2,
  FileText,
  FolderOpen,
  HardDrive,
  Lock,
  Music,
  Pause,
  Play,
  ShieldCheck,
  SkipForward,
  Wallpaper,
} from 'lucide-react';
import {
  AiVoiceReaderProfile,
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
  DEFAULT_PERMISSIONS,
  DEFAULT_WALLPAPER_CONFIG,
  StoredFallbackFile,
  StoredTrackRecord,
  deleteFallbackFile,
  deletePdfState,
  deletePlaylist as dbDeletePlaylist,
  deleteTrackRecord,
  deleteUniverseImage,
  deleteWallpaper as dbDeleteWallpaper,
  loadActivePdfTheme,
  loadActiveVoiceReaderId,
  loadAllTrackRecords,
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
  saveActivePdfTheme,
  saveActiveVoiceReaderId,
  saveCustomVoiceReaders,
  saveTtsServerUrl,
  saveFallbackFile,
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
} from './lib/storage';
import {
  DEFAULT_GESTURE_LOCK_SETTINGS,
  hashGesturePattern,
  isEntryInLockedFolder,
  normalizeFolderPath,
} from './lib/gestureSecurity';
import { DEFAULT_AI_VOICE_READERS } from './lib/voiceReaders';
import {
  createSubfolderInHandle,
  deleteEntryFromHandle,
  fallbackRecordsToEntries,
  fileListToEntries,
  findFolderCoverEntry,
  isAudiobookDuration,
  observeDirectoryHandle,
  probeAudioDuration,
  queryDirectoryPermissionState,
  renameEntryInHandle,
  resolveEntryFile,
  scanDirectoryHandle,
  verifyDirectoryPermission,
  writeUploadedFilesToDirectory,
} from './lib/fileSystem';
import {
  checkNativeStoragePermissions,
  createNativeFolder,
  deleteNativeFile,
  isNativeAndroidStorageAvailable,
  renameNativeFile,
  requestNativeStorageAccess,
  scanNativeInternalStorage,
} from './lib/nativeStorage';
import { parseAudioFileTags } from './lib/id3';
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
import { ArtworkEditorModal } from './components/ArtworkEditorModal';
import { GestureLockModal, GestureLockModalMode } from './components/GestureLockModal';
import { GestureSecurityModal } from './components/GestureSecurityModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import {
  blobToLockScreenDataUrl,
  clearAndroidMediaNotification,
  isNativeMediaAvailable,
  subscribeNativeMediaActions,
  syncAndroidMediaNotification,
  syncNativePositionNow,
  updateAndroidMediaPosition,
} from './lib/mediaNotification';

export default function App() {
  const [workspace, setWorkspace] = useState<MainWorkspace>('audio');
  const [entries, setEntries] = useState<DeviceFileEntry[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [rootHandle, setRootHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const [permissions, setPermissions] = useState<PermissionState>(DEFAULT_PERMISSIONS);
  const [permissionsOpen, setPermissionsOpen] = useState(false);

  // Audio metadata, playlists, and cover URL cache
  const [trackRecords, setTrackRecords] = useState<Record<string, StoredTrackRecord>>({});
  const [coverUrls, setCoverUrls] = useState<Record<string, string>>({});
  const [playlists, setPlaylists] = useState<UserPlaylist[]>([]);

  // Audio player state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const currentObjectUrlRef = useRef<string | null>(null);
  const [queueIds, setQueueIds] = useState<string[]>([]);
  const [currentTrackId, setCurrentTrackId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [shuffle, setShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'off' | 'all' | 'one'>('off');
  const [volume, setVolume] = useState(0.95);
  const [audiobookSpeed, setAudiobookSpeed] = useState<number>(() => {
    try {
      const saved = parseFloat(localStorage.getItem('symphony_audiobook_speed_v1') || '1');
      return Number.isFinite(saved) && saved >= 0.5 && saved <= 3 ? saved : 1;
    } catch {
      return 1;
    }
  });
  const trackRecordsRef = useRef<Record<string, StoredTrackRecord>>({});
  trackRecordsRef.current = trackRecords;
  const audioEntriesRef = useRef<DeviceFileEntry[]>([]);
  const pendingSeekRef = useRef<number | null>(null);
  const lastProgressSavedAtRef = useRef<number>(0);
  const preservedOriginalDatesRef = useRef<Record<string, number>>({});
  const pendingNativeScanRef = useRef(false);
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
  const toggleFavoriteRef = useRef<(id: string) => Promise<void>>(async () => {});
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

  const activeWallpaper = useMemo(
    () => wallpapers.find((w) => w.id === wallpaperConfig.activeWallpaperId) || null,
    [wallpapers, wallpaperConfig.activeWallpaperId]
  );

  // Extract adaptive color palette whenever background wallpaper changes
  useEffect(() => {
    let cancelled = false;
    if (!activeWallpaper || wallpaperConfig.scope === 'off') {
      setWallpaperPalette(null);
      return;
    }
    void extractWallpaperPalette(activeWallpaper).then((pal) => {
      if (!cancelled) setWallpaperPalette(pal);
    });
    return () => {
      cancelled = true;
    };
  }, [activeWallpaper, wallpaperConfig.scope]);

  // Manage cover Blob -> Object URL lifecycle
  const coverUrlsRef = useRef<Record<string, string>>({});
  useEffect(() => {
    const next: Record<string, string> = {};
    for (const [id, rec] of Object.entries(trackRecords)) {
      if (rec.coverBlob) {
        if (coverUrlsRef.current[id]) {
          next[id] = coverUrlsRef.current[id];
        } else {
          next[id] = URL.createObjectURL(rec.coverBlob);
        }
      }
    }
    // Revoke removed URLs
    for (const [id, url] of Object.entries(coverUrlsRef.current)) {
      if (!next[id]) URL.revokeObjectURL(url);
    }
    coverUrlsRef.current = next;
    setCoverUrls(next);
  }, [trackRecords]);

  // Initial Hydrate from IndexedDB
  useEffect(() => {
    let cancelled = false;
    // Ask the WebView to treat our storage as persistent so uploads are not evicted
    try {
      void navigator.storage?.persist?.();
    } catch {
      // ignore
    }
    void (async () => {
      const [
        perms,
        records,
        pls,
        wps,
        wpCfg,
        pdfs,
        pdfTheme,
        uniImgs,
        links,
        customReaders,
        activeReaderId,
        savedHandle,
        fallbackFiles,
        gestureCfg,
        savedTtsUrl,
      ] = await Promise.all([
        loadPermissions(),
        loadAllTrackRecords(),
        loadPlaylists(),
        loadWallpapers(),
        loadWallpaperConfig(),
        loadPdfStates(),
        loadActivePdfTheme(),
        loadUniverseImages(),
        loadSavedLinks(),
        loadCustomVoiceReaders(),
        loadActiveVoiceReaderId(),
        loadRootDirectoryHandle(),
        loadFallbackFiles(),
        loadGestureLockSettings(),
        loadTtsServerUrl(),
      ]);

      if (cancelled) return;
      setPermissions(perms);
      setTrackRecords(records);
      setPlaylists(pls);
      setWallpapers(wps);
      setWallpaperConfig(wpCfg);
      setPdfStates(pdfs);
      setActivePdfTheme(pdfTheme);
      setUniverseImages(uniImgs);
      setSavedLinks(links);
      setCustomVoiceReaders(customReaders);
      setActiveVoiceReaderId(activeReaderId);
      setGestureLockSettings(gestureCfg);
      setTtsServerUrl(savedTtsUrl);

      let hydratedFromFs = false;
      const fallbackConverted =
        fallbackFiles.length > 0 ? fallbackRecordsToEntries(fallbackFiles) : null;

      if (isNativeAndroidStorageAvailable()) {
        const permStatus = await checkNativeStoragePermissions();
        if (permStatus.granted || permStatus.allFilesGranted) {
          const nativeScan = await scanNativeInternalStorage();
          if (!cancelled && nativeScan) {
            const combined = (
              fallbackConverted
                ? [...nativeScan.entries, ...fallbackConverted.entries]
                : nativeScan.entries
            ).sort((a, b) => {
              const fCmp = compareFolderPaths(a.folderPath, b.folderPath);
              if (fCmp !== 0) return fCmp;
              return compareNatural(a.name, b.name);
            });
            const combinedFolders = Array.from(
              new Set([...nativeScan.folders, ...(fallbackConverted?.folders || [])])
            ).sort(compareFolderPaths);
            setEntries(combined);
            setFolders(combinedFolders);
            setNativeStorageConnected(true);
            hydratedFromFs = true;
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
              const combined = (
                fallbackConverted
                  ? [...scanned.entries, ...fallbackConverted.entries]
                  : scanned.entries
              ).sort((a, b) => {
                const fCmp = compareFolderPaths(a.folderPath, b.folderPath);
                if (fCmp !== 0) return fCmp;
                return compareNatural(a.name, b.name);
              });
              const combinedFolders = Array.from(
                new Set([...scanned.folders, ...(fallbackConverted?.folders || [])])
              ).sort(compareFolderPaths);
              setEntries(combined);
              setFolders(combinedFolders);
              setNeedsReconnect(false);
              hydratedFromFs = true;
            }
          } else {
            setNeedsReconnect(true);
          }
        } catch {
          setNeedsReconnect(true);
        }
      }

      if (!hydratedFromFs && fallbackConverted && !cancelled) {
        setEntries(fallbackConverted.entries);
        setFolders(fallbackConverted.folders);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Background lazy metadata/cover art extraction for ALL audio + thumbnails for PDFs
  // Uses refs instead of putting trackRecords/pdfStates in deps so saving a track never cancels remaining tracks!
  const scannedMetaIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    let cancelled = false;

    const unparsedAudio = audioEntries.filter((e) => {
      if (scannedMetaIdsRef.current.has(e.id)) return false;
      const rec = trackRecordsRef.current[e.id];
      if (!rec) return true;
      if ((rec.metaParserVersion ?? 0) < CURRENT_META_PARSER_VERSION) return true;
      if (!rec.duration || rec.duration <= 0) return true;
      if (!rec.hasCustomCover && !rec.coverBlob) return true;
      return false;
    });

    const unparsedPdfs = pdfEntries.filter(
      (e) => !scannedMetaIdsRef.current.has(e.id) && !pdfStatesRef.current[e.id]?.thumbnailUrl
    );

    if (unparsedAudio.length === 0 && unparsedPdfs.length === 0) return;

    const imagesByFolder = new Map<string, DeviceFileEntry[]>();
    for (const img of imageEntries) {
      const arr = imagesByFolder.get(img.folderPath) || [];
      arr.push(img);
      imagesByFolder.set(img.folderPath, arr);
    }

    void (async () => {
      // Process ALL unparsed audio tracks in concurrent batches of 4
      const BATCH_SIZE = 4;
      for (let i = 0; i < unparsedAudio.length; i += BATCH_SIZE) {
        if (cancelled) return;
        const batch = unparsedAudio.slice(i, i + BATCH_SIZE);
        const batchUpdates: Record<string, StoredTrackRecord> = {};

        await Promise.all(
          batch.map(async (entry) => {
            if (cancelled) return;
            const file = await resolveEntryFile(entry);
            if (!file || cancelled) return;

            const [parsed, probedDur] = await Promise.all([
              parseAudioFileTags(file),
              probeAudioDuration(file),
            ]);
            if (cancelled) return;

            const existing = trackRecordsRef.current[entry.id];
            const finalDuration = probedDur > 0 ? probedDur : existing?.duration || 0;

            let coverBlob = existing?.hasCustomCover
              ? existing.coverBlob
              : parsed.coverBlob || existing?.coverBlob;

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

            // Keep song's real filesystem date instead of artificial import Date.now()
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
              title: existing?.title || parsed.title || entry.name.replace(/\.[^.]+$/, ''),
              artist:
                existing?.artist && existing.artist !== '<unknown>'
                  ? existing.artist
                  : parsed.artist || '<unknown>',
              album:
                existing?.album ||
                parsed.album ||
                entry.folderPath.split('/').pop() ||
                '',
              genre: existing?.genre ? existing.genre : parsed.genre || '',
              year: existing?.year ?? parsed.year,
              duration: finalDuration,
              coverBlob,
              hasCustomCover: existing?.hasCustomCover || false,
              playCount: existing?.playCount || 0,
              lastPlayedAt: existing?.lastPlayedAt || 0,
              addedAt: restoredAddedAt,
              originalFileDate,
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
  }, [audioEntries, pdfEntries, imageEntries, metaRescanTick]);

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
          const nativeScan = await scanNativeInternalStorage();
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
            setEntries(merged);
            setFolders(nativeScan.folders);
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
        const isSameRoot = lastScannedHandleRef.current === target;
        lastScannedHandleRef.current = target;

        const prevEntries = entriesRef.current;
        const prevFsEntries = prevEntries.filter((e) => e.id.startsWith('fs:'));
        const prevFsIds = new Set(prevFsEntries.map((e) => e.id));
        const localEntries = prevEntries.filter((e) => !e.id.startsWith('fs:'));
        const nextIds = new Set(scanned.entries.map((e) => e.id));

        const removedFsEntries = isSameRoot
          ? prevFsEntries.filter((e) => !nextIds.has(e.id))
          : [];
        const addedFsEntries = isSameRoot
          ? scanned.entries.filter((e) => !prevFsIds.has(e.id))
          : [];

        const mergedEntries =
          localEntries.length > 0 ? [...scanned.entries, ...localEntries] : scanned.entries;

        setEntries((prev) => {
          const prevSig = prev.map((e) => `${e.id}:${e.size}:${e.lastModified}`).join('|');
          const nextSig = mergedEntries
            .map((e) => `${e.id}:${e.size}:${e.lastModified}`)
            .join('|');
          return prevSig === nextSig ? prev : mergedEntries;
        });
        setFolders(scanned.folders);
        setNeedsReconnect(false);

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
    }, 1500);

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
          const nativeScan = await scanNativeInternalStorage();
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
            const nextPerms: PermissionState = {
              musicAndAudio: true,
              photosAndVideos: true,
              allFilesAccess: true,
              realTimeSyncEnabled: true,
            };
            setPermissions(nextPerms);
            await savePermissions(nextPerms);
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
          const nextPerms: PermissionState = {
            musicAndAudio: true,
            photosAndVideos: true,
            allFilesAccess: true,
            realTimeSyncEnabled: true,
          };
          setPermissions(nextPerms);
          await savePermissions(nextPerms);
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

  // Auto-complete native internal storage scan as soon as user returns from Android permission prompt
  useEffect(() => {
    if (!isNativeAndroidStorageAvailable()) return;
    const onResume = () => {
      if (document.visibilityState === 'hidden') return;
      if (pendingNativeScanRef.current || nativeStorageConnected) {
        void (async () => {
          const perm = await checkNativeStoragePermissions();
          if (perm.granted || perm.allFilesGranted) {
            pendingNativeScanRef.current = false;
            const nativeScan = await scanNativeInternalStorage();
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
            }
          }
        })();
      }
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
      const nativeScan = await scanNativeInternalStorage();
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
        const nextPerms: PermissionState = {
          musicAndAudio: true,
          photosAndVideos: true,
          allFilesAccess: true,
          realTimeSyncEnabled: true,
        };
        setPermissions(nextPerms);
        await savePermissions(nextPerms);
        setPermissionsOpen(false);
        showToast(`Connected Internal Storage (${nativeScan.entries.length} files)`);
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

  // Level newly uploaded/imported audio files > 15 min immediately as Audiobooks + extract original art & dates
  const inspectAndLevelUploadedAudio = useCallback(
    async (uploadedEntries: DeviceFileEntry[]) => {
      const audioOnly = uploadedEntries.filter((e) => e.category === 'audio');
      if (audioOnly.length === 0) return;

      let leveledAudiobookCount = 0;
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
        };
        await saveTrackRecord(updated);
        scannedMetaIdsRef.current.add(entry.id);
        trackRecordsRef.current = { ...trackRecordsRef.current, [entry.id]: updated };
        setTrackRecords((prev) => ({ ...prev, [entry.id]: updated }));

        if (isAudiobookDuration(finalDur)) {
          leveledAudiobookCount += 1;
          lastAudiobookTitle = title;
        }
      }

      if (leveledAudiobookCount === 1) {
        showToast(`"${lastAudiobookTitle}" (>15 min) leveled as Audiobook`);
      } else if (leveledAudiobookCount > 1) {
        showToast(`${leveledAudiobookCount} uploaded files (>15 min) leveled as Audiobooks`);
      }
    },
    [showToast]
  );

  // Save picked files to local storage; report instead of silently losing them
  const saveFallbackFilesSafely = async (records: StoredFallbackFile[], patch?: (i: number) => Partial<StoredFallbackFile>) => {
    let failed = 0;
    for (let i = 0; i < records.length; i++) {
      try {
        await saveFallbackFile({ ...records[i], ...(patch ? patch(i) : {}) });
      } catch {
        failed += 1;
      }
    }
    if (failed > 0) {
      showToast(`${failed} file(s) could not be saved for next launch (storage full?)`);
    }
  };

  // Mobile fallback folder picker (keeps all nested folders & internal folder order)
  const handlePickFallbackDirectory = async (files: FileList) => {
    const { entries: nextEntries, folders: nextFolders, fallbackRecords } =
      fileListToEntries(files);
    await saveFallbackFilesSafely(fallbackRecords);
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
        ? `Added ${audioCount} song(s) across ${nextFolders.length || 1} folder(s) in folder order`
        : `Loaded ${nextEntries.length} files with original dates`
    );
    void inspectAndLevelUploadedAudio(nextEntries);
  };

  const handlePickMultipleFiles = async (files: FileList, targetFolder?: string) => {
    const cleanTarget = targetFolder && targetFolder !== 'Internal Storage' ? targetFolder : '';
    const { entries: rawEntries, folders: rawFolders, fallbackRecords } = fileListToEntries(files);

    const nextEntries: DeviceFileEntry[] = rawEntries.map((e) => {
      const resolvedFolder = e.folderPath
        ? cleanTarget
          ? `${cleanTarget}/${e.folderPath}`
          : e.folderPath
        : cleanTarget;
      const resolvedRel = resolvedFolder ? `${resolvedFolder}/${e.name}` : e.name;
      return {
        ...e,
        id: resolvedFolder ? `local:${resolvedRel}:${e.size}` : e.id,
        folderPath: resolvedFolder,
        relativePath: resolvedRel,
      };
    });

    const folderSet = new Set<string>(rawFolders);
    for (const e of nextEntries) {
      if (e.folderPath) {
        let acc = '';
        for (const seg of e.folderPath.split('/').filter(Boolean)) {
          acc = acc ? `${acc}/${seg}` : seg;
          folderSet.add(acc);
        }
      }
    }
    const nextFolders = Array.from(folderSet).sort(compareFolderPaths);

    await saveFallbackFilesSafely(fallbackRecords, (i) => ({
      id: nextEntries[i].id,
      folderPath: nextEntries[i].folderPath,
      relativePath: nextEntries[i].relativePath,
    }));

    const now = Date.now();
    for (const e of nextEntries) {
      const originalDate = e.lastModified > 0 ? e.lastModified : now;
      if (e.category === 'audio' && !trackRecordsRef.current[e.id]) {
        const rec: StoredTrackRecord = {
          id: e.id,
          title: e.name.replace(/\.[^.]+$/, ''),
          artist: '<unknown>',
          album: e.folderPath.split('/').pop() || '',
          genre: '',
          duration: 0,
          playCount: 0,
          lastPlayedAt: 0,
          addedAt: originalDate,
          originalFileDate: originalDate,
          isFavorite: false,
        };
        void saveTrackRecord(rec);
        trackRecordsRef.current = { ...trackRecordsRef.current, [e.id]: rec };
        setTrackRecords((prev) => (prev[e.id] ? prev : { ...prev, [e.id]: rec }));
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
      cleanTarget
        ? `Uploaded ${nextEntries.length} file(s) inside "${cleanTarget}"`
        : `Imported ${nextEntries.length} file(s) keeping folders & dates`
    );
    void inspectAndLevelUploadedAudio(nextEntries);
  };

  const handleTogglePermission = (key: keyof PermissionState) => {
    const next = { ...permissions, [key]: !permissions[key] };
    setPermissions(next);
    void savePermissions(next);
  };

  const persistAudiobookProgress = useCallback(
    (trackId: string | null, posSec: number, durSec: number, forceCompleted = false) => {
      if (!trackId) return;
      const existing = trackRecordsRef.current[trackId];
      const knownDur = durSec > 0 ? durSec : existing?.duration || 0;
      if (!isAudiobookDuration(knownDur)) return;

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

  // Audio playback controls
  const playTrackById = useCallback(
    async (
      trackId: string,
      queueListIds?: string[],
      options?: { startAtSec?: number; restart?: boolean }
    ) => {
      const target = audioEntries.find((e) => e.id === trackId);
      if (!target) return;

      // Save outgoing audiobook progress before switching tracks
      if (currentTrackIdRef.current && audioRef.current) {
        const outgoingId = currentTrackIdRef.current;
        const outDur = Number.isFinite(audioRef.current.duration)
          ? audioRef.current.duration
          : trackRecordsRef.current[outgoingId]?.duration || 0;
        persistAudiobookProgress(outgoingId, audioRef.current.currentTime || 0, outDur);
      }

      const file = await resolveEntryFile(target);
      if (!file) {
        showToast('Unable to read audio file.');
        return;
      }

      if (queueListIds && queueListIds.length > 0) {
        setQueueIds(queueListIds);
      } else if (!queueIds.includes(trackId)) {
        setQueueIds((prev) => [...prev, trackId]);
      }

      if (!audioRef.current) {
        audioRef.current = new Audio();
      }
      const audio = audioRef.current;
      if (currentObjectUrlRef.current) {
        URL.revokeObjectURL(currentObjectUrlRef.current);
      }
      const url = URL.createObjectURL(file);
      currentObjectUrlRef.current = url;

      const prev = trackRecordsRef.current[trackId];
      const knownDur = prev?.duration || 0;
      let resumeTarget: number | null = null;
      if (options?.restart) {
        resumeTarget = 0;
      } else if (typeof options?.startAtSec === 'number') {
        resumeTarget = Math.max(0, options.startAtSec);
      } else if (
        isAudiobookDuration(knownDur) &&
        !prev?.completed &&
        (prev?.resumePositionSec || 0) > 5 &&
        (prev?.resumePositionSec || 0) < knownDur - 5
      ) {
        resumeTarget = prev!.resumePositionSec!;
      }
      pendingSeekRef.current = resumeTarget;

      audio.src = url;
      audio.volume = volume;
      audio.playbackRate = isAudiobookDuration(knownDur) ? audiobookSpeed : 1;
      setCurrentTrackId(trackId);

      try {
        await audio.play();
        if (pendingSeekRef.current !== null && audio.readyState >= 1) {
          audio.currentTime = pendingSeekRef.current;
          setCurrentTime(pendingSeekRef.current);
          pendingSeekRef.current = null;
        }
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }

      // Update play stats
      const updated: StoredTrackRecord = {
        ...prev,
        id: trackId,
        title: prev?.title || target.name.replace(/\.[^.]+$/, ''),
        artist: prev?.artist || '<unknown>',
        album: prev?.album || target.folderPath.split('/').pop() || '',
        genre: prev?.genre || '',
        year: prev?.year,
        duration: knownDur,
        coverBlob: prev?.coverBlob,
        hasCustomCover: prev?.hasCustomCover,
        playCount: (prev?.playCount || 0) + 1,
        lastPlayedAt: Date.now(),
        addedAt: prev?.addedAt || target.lastModified,
        isFavorite: prev?.isFavorite || false,
        resumePositionSec: options?.restart ? 0 : prev?.resumePositionSec || 0,
        completed: options?.restart ? false : prev?.completed || false,
        bookmarks: prev?.bookmarks,
      };
      await saveTrackRecord(updated);
      setTrackRecords((r) => ({ ...r, [trackId]: updated }));
    },
    [audioEntries, queueIds, volume, audiobookSpeed, showToast, persistAudiobookProgress]
  );

  // Sync HTMLAudioElement playbackRate whenever audiobook speed or current track changes
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const activeDur =
      duration > 0
        ? duration
        : (currentTrackId ? trackRecords[currentTrackId]?.duration : 0) || 0;
    const isBook = isAudiobookDuration(activeDur);
    audio.playbackRate = isBook ? audiobookSpeed : 1;
    if ('preservesPitch' in audio) {
      audio.preservesPitch = true;
    }
  }, [currentTrackId, duration, trackRecords, audiobookSpeed]);

  const handleNextTrack = useCallback(() => {
    if (queueIds.length === 0) return;
    if (repeatMode === 'one' && currentTrackId) {
      if (audioRef.current) {
        audioRef.current.currentTime = 0;
        void audioRef.current.play();
      }
      return;
    }
    if (shuffle && queueIds.length > 1) {
      const others = queueIds.filter((id) => id !== currentTrackId);
      const nextId = others[Math.floor(Math.random() * others.length)];
      void playTrackById(nextId);
      return;
    }
    const idx = currentTrackId ? queueIds.indexOf(currentTrackId) : -1;
    const nextIdx = idx + 1;
    if (nextIdx < queueIds.length) {
      void playTrackById(queueIds[nextIdx]);
    } else if (repeatMode === 'all' && queueIds.length > 0) {
      void playTrackById(queueIds[0]);
    } else {
      setIsPlaying(false);
    }
  }, [queueIds, currentTrackId, shuffle, repeatMode, playTrackById]);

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

  // Attach HTMLAudioElement listeners
  const lastMediaPosSyncRef = useRef(0);
  useEffect(() => {
    if (!audioRef.current) audioRef.current = new Audio();
    const audio = audioRef.current;

    const onTime = () => {
      const pos = audio.currentTime || 0;
      setCurrentTime(pos);
      const now = Date.now();
      if (now - lastMediaPosSyncRef.current >= 950) {
        lastMediaPosSyncRef.current = now;
        updateAndroidMediaPosition(
          Number.isFinite(audio.duration) ? audio.duration : 0,
          pos,
          !audio.paused
        );
      }
      if (currentTrackIdRef.current && now - lastProgressSavedAtRef.current >= 3000) {
        lastProgressSavedAtRef.current = now;
        const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
        persistAudiobookProgress(currentTrackIdRef.current, pos, dur);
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
      updateAndroidMediaPosition(dur, audio.currentTime || 0, !audio.paused);
    };
    const onPlay = () => setIsPlaying(true);
    const onPause = () => {
      setIsPlaying(false);
      if (currentTrackIdRef.current) {
        const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
        persistAudiobookProgress(currentTrackIdRef.current, audio.currentTime || 0, dur);
      }
    };
    const onEnded = () => {
      if (currentTrackIdRef.current) {
        const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
        persistAudiobookProgress(currentTrackIdRef.current, dur, dur, true);
      }
      handleNextTrack();
    };

    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('loadedmetadata', onDur);
    audio.addEventListener('durationchange', onDur);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);

    return () => {
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('loadedmetadata', onDur);
      audio.removeEventListener('durationchange', onDur);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnded);
    };
  }, [handleNextTrack, persistAudiobookProgress]);

  // Wire full Android Media Notification + Lock Screen controls (Web MediaSession + Capacitor Native)
  useEffect(() => {
    const onSeekTo = (sec: number) => {
      if (!audioRef.current) return;
      const dur = Number.isFinite(audioRef.current.duration) ? audioRef.current.duration : duration;
      const clamped = Math.max(0, dur > 0 ? Math.min(dur, sec) : sec);
      audioRef.current.currentTime = clamped;
      setCurrentTime(clamped);
      updateAndroidMediaPosition(dur, clamped, !audioRef.current.paused);
      syncNativePositionNow(clamped, dur, !audioRef.current.paused);
    };

    const onStop = () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
      setIsPlaying(false);
      setCurrentTime(0);
    };

    if (!isNativeMediaAvailable() && 'mediaSession' in navigator) {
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

      safeSetHandler('play', () => void audioRef.current?.play());
      safeSetHandler('pause', () => audioRef.current?.pause());
      safeSetHandler('previoustrack', handlePrevTrack);
      safeSetHandler('nexttrack', handleNextTrack);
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
      onPlay: () => void audioRef.current?.play(),
      onPause: () => audioRef.current?.pause(),
      onPrev: handlePrevTrack,
      onNext: handleNextTrack,
      onSeekTo,
      onStop,
      onFavorite: () => {
        const id = currentTrackIdRef.current;
        if (id) void toggleFavoriteRef.current(id);
      },
      onClose: () => {
        onStop();
        void clearAndroidMediaNotification();
      },
    });

    return () => {
      unsubscribeNative();
    };
  }, [handlePrevTrack, handleNextTrack, duration]);

  // Reactive Android Media Notification & Lock Screen Full-Art Sync
  const activeCoverBlob = currentTrackId ? trackRecords[currentTrackId]?.coverBlob : undefined;
  const activeTrackTitle = currentTrackId
    ? trackRecords[currentTrackId]?.title ||
      audioEntries.find((e) => e.id === currentTrackId)?.name.replace(/\.[^.]+$/, '') ||
      'Symphony No. 9'
    : '';
  const activeTrackArtist = currentTrackId
    ? trackRecords[currentTrackId]?.artist || '<unknown>'
    : '';
  const activeTrackAlbum = currentTrackId ? trackRecords[currentTrackId]?.album || '' : '';
  const activeTrackIsFavorite = currentTrackId
    ? Boolean(trackRecords[currentTrackId]?.isFavorite)
    : false;
  const lastNotifiedCoverRef = useRef<{ trackId: string; hasCover: boolean } | null>(null);

  useEffect(() => {
    if (!currentTrackId) {
      void clearAndroidMediaNotification();
      return;
    }

    let cancelled = false;
    const sync = async () => {
      const dataUrl = activeCoverBlob ? await blobToLockScreenDataUrl(activeCoverBlob) : null;
      if (cancelled) return;
      // Only ship the cover to the native service when it actually changed
      const prevCover = lastNotifiedCoverRef.current;
      const artworkChanged =
        !prevCover || prevCover.trackId !== currentTrackId || prevCover.hasCover !== Boolean(dataUrl);
      lastNotifiedCoverRef.current = { trackId: currentTrackId, hasCover: Boolean(dataUrl) };
      await syncAndroidMediaNotification({
        isFavorite: activeTrackIsFavorite,
        artworkChanged,
        title: activeTrackTitle,
        artist: activeTrackArtist,
        album: activeTrackAlbum,
        isPlaying,
        durationSec: duration || audioRef.current?.duration || 0,
        positionSec: audioRef.current?.currentTime || 0,
        artworkDataUrl: dataUrl,
      });
    };

    void sync();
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
    isPlaying,
    duration,
  ]);

  const handleTogglePlayPause = () => {
    const audio = audioRef.current;
    if (!audio || !currentTrackId) {
      if (audioEntries.length > 0) {
        void playTrackById(
          audioEntries[0].id,
          audioEntries.map((e) => e.id)
        );
      }
      return;
    }
    if (audio.paused) void audio.play();
    else audio.pause();
  };

  const handleSeek = (sec: number) => {
    setCurrentTime(sec);
    if (audioRef.current) {
      audioRef.current.currentTime = sec;
      syncNativePositionNow(
        sec,
        Number.isFinite(audioRef.current.duration) ? audioRef.current.duration : 0,
        !audioRef.current.paused
      );
    }
  };

  const handleVolumeChange = (vol: number) => {
    setVolume(vol);
    if (audioRef.current) audioRef.current.volume = vol;
  };

  const handleToggleFavorite = async (trackId: string) => {
    const entry = audioEntries.find((e) => e.id === trackId);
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
    await saveTrackRecord(updated);
    trackRecordsRef.current = { ...trackRecordsRef.current, [trackId]: updated };
    setTrackRecords((r) => ({ ...r, [trackId]: updated }));
  };
  toggleFavoriteRef.current = handleToggleFavorite;

  const handleSaveTrackMetadata = async (
    entryId: string,
    updates: {
      title: string;
      artist: string;
      album: string;
      genre?: string;
      year?: number;
      coverBlob?: Blob | null;
    }
  ) => {
    const entry = audioEntries.find((e) => e.id === entryId);
    const prev = trackRecordsRef.current[entryId];
    const nextCover =
      updates.coverBlob === null
        ? undefined
        : updates.coverBlob !== undefined
          ? updates.coverBlob
          : prev?.coverBlob;

    const updated: StoredTrackRecord = {
      ...prev,
      id: entryId,
      title: updates.title,
      artist: updates.artist,
      album: updates.album,
      genre: updates.genre !== undefined ? updates.genre : prev?.genre || '',
      year: 'year' in updates ? updates.year : prev?.year,
      duration: prev?.duration || 0,
      coverBlob: nextCover,
      hasCustomCover: updates.coverBlob === null ? false : Boolean(nextCover),
      playCount: prev?.playCount || 0,
      lastPlayedAt: prev?.lastPlayedAt || 0,
      addedAt: prev?.addedAt || entry?.lastModified || Date.now(),
      isFavorite: prev?.isFavorite || false,
    };
    await saveTrackRecord(updated);
    setTrackRecords((r) => ({ ...r, [entryId]: updated }));
    showToast('Updated audio artwork & tags');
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
      blob: file,
    };
    await saveWallpaper(item);
    setWallpapers((prev) => [item, ...prev]);
    const nextCfg: WallpaperConfig = {
      ...wallpaperConfig,
      activeWallpaperId: item.id,
      scope: wallpaperConfig.scope === 'off' ? 'global' : wallpaperConfig.scope,
    };
    setWallpaperConfig(nextCfg);
    await saveWallpaperConfig(nextCfg);
    showToast(`Applied "${file.name}" wallpaper`);
  };

  const handleUpdateWallpaperConfig = (next: WallpaperConfig) => {
    setWallpaperConfig(next);
    void saveWallpaperConfig(next);
  };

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
    if (rootHandle) {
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

  const handleUploadToFolder = async (folderPath: string, files: FileList) => {
    const cleanTarget = folderPath && folderPath !== 'Internal Storage' ? folderPath : '';
    // Capture each uploaded file's original filesystem modified timestamp before copying
    for (const f of Array.from(files)) {
      if (f.lastModified > 0) {
        preservedOriginalDatesRef.current[f.name] = f.lastModified;
      }
    }
    if (rootHandle) {
      const count = await writeUploadedFilesToDirectory(rootHandle, cleanTarget, files);
      if (count > 0) {
        await syncLiveDirectory();
        showToast(`Saved ${count} file(s) inside "${cleanTarget || rootHandle.name}"`);
        return;
      }
    }
    // Fallback local store — preserve both target folder and any nested webkitRelativePath folders
    const { entries: added, fallbackRecords } = fileListToEntries(files);
    const patchedEntries = added.map((e) => {
      const resolvedFolder = e.folderPath
        ? cleanTarget
          ? `${cleanTarget}/${e.folderPath}`
          : e.folderPath
        : cleanTarget;
      const resolvedRel = resolvedFolder ? `${resolvedFolder}/${e.name}` : e.name;
      return {
        ...e,
        id: resolvedFolder ? `local:${resolvedRel}:${e.size}` : e.id,
        folderPath: resolvedFolder,
        relativePath: resolvedRel,
      };
    });
    const newFolderSet = new Set<string>();
    for (const e of patchedEntries) {
      if (e.folderPath) {
        let acc = '';
        for (const seg of e.folderPath.split('/').filter(Boolean)) {
          acc = acc ? `${acc}/${seg}` : seg;
          newFolderSet.add(acc);
        }
      }
    }
    await saveFallbackFilesSafely(fallbackRecords, (i) => ({
      id: patchedEntries[i].id,
      folderPath: patchedEntries[i].folderPath,
      relativePath: patchedEntries[i].relativePath,
    }));
    setEntries((prev) => {
      const map = new Map(prev.map((p) => [p.id, p]));
      for (const e of patchedEntries) map.set(e.id, e);
      return Array.from(map.values()).sort((a, b) => {
        const fCmp = compareFolderPaths(a.folderPath, b.folderPath);
        if (fCmp !== 0) return fCmp;
        return compareNatural(a.name, b.name);
      });
    });
    if (newFolderSet.size > 0) {
      setFolders((prev) =>
        Array.from(new Set([...prev, ...Array.from(newFolderSet)])).sort(compareFolderPaths)
      );
    }
    showToast(`Added ${added.length} file(s) inside "${cleanTarget || 'Internal Storage'}"`);
    void inspectAndLevelUploadedAudio(patchedEntries);
  };

  const handleUploadAudioFromWorkspace = async (files: FileList, targetFolder?: string) => {
    const cleanTarget = targetFolder && targetFolder !== 'Internal Storage' ? targetFolder : '';
    for (const f of Array.from(files)) {
      if (f.lastModified > 0) {
        preservedOriginalDatesRef.current[f.name] = f.lastModified;
      }
    }
    if (rootHandle) {
      const count = await writeUploadedFilesToDirectory(rootHandle, cleanTarget, files);
      if (count > 0) {
        await syncLiveDirectory();
        showToast(
          cleanTarget
            ? `Uploaded ${count} file(s) inside "${cleanTarget}"`
            : `Uploaded ${count} file(s) — keeping folders, dates & art`
        );
        return;
      }
    }
    await handlePickMultipleFiles(files, cleanTarget || undefined);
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
    Boolean(activeWallpaper) &&
    wallpaperConfig.scope !== 'off' &&
    (wallpaperConfig.scope === 'global' ||
      (wallpaperConfig.scope === 'audio' && workspace === 'audio') ||
      (wallpaperConfig.scope === 'pdf' && workspace === 'pdf'));

  const visibleWallpaperPalette = isWallpaperVisible ? wallpaperPalette : null;

  return (
    <div className="relative flex h-dvh w-full overflow-hidden bg-[#09090b] text-zinc-100">
      {/* 4K GIF / Photo Wallpaper Layer */}
      <WallpaperLayer
        wallpaper={activeWallpaper}
        config={wallpaperConfig}
        activeWorkspace={workspace}
      />

      {/* Desktop Side Navigation Rail */}
      <aside
        className={`relative z-20 hidden w-60 shrink-0 flex-col justify-between border-r border-zinc-800/70 p-4 backdrop-blur-md transition-colors duration-500 lg:flex ${
          visibleWallpaperPalette ? '' : isWallpaperVisible ? 'bg-black/40' : 'bg-[#09090b]/95'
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

      {/* Main Content Area */}
      <main className="relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Reconnect Banner after Page Reload if FileSystemHandle needs user gesture */}
        {needsReconnect && rootHandle && (
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-950/50 px-4 py-2 backdrop-blur-md lg:hidden">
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
              onOpenPermissions={() => setPermissionsOpen(true)}
              onScanPhoneSongs={handleScanPhoneSongs}
              onScanFallbackDirectory={handlePickFallbackDirectory}
              scanningPhone={syncing}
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
              }}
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
              gestureLockEnabled={isGestureLockActive}
              onOpenGestureSecurity={handleOpenGestureSecurity}
              onExportStandaloneHtml={() => void handleExportStandaloneHtml()}
            />
          )}

          {workspace === 'pdf' && (
            <PdfWorkspace
              pdfEntries={pdfEntries}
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
            />
          )}

          {workspace === 'files' && (
            <FilesWorkspace
              allEntries={entries}
              folders={folders}
              trackMetaMap={trackMetaMap}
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
              onOpenAudio={(entry) => {
                setWorkspace('audio');
                void playTrackById(
                  entry.id,
                  audioEntries.map((e) => e.id)
                );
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
            />
          )}

          {workspace === 'wallpapers' && (
            <WallpaperStudio
              wallpapers={wallpapers}
              config={wallpaperConfig}
              deviceMediaFiles={entries}
              onAddWallpaperFile={handleAddWallpaperFile}
              onUpdateConfig={handleUpdateWallpaperConfig}
              onDeleteWallpaper={handleDeleteWallpaper}
            />
          )}
        </div>

        {/* Compact Mini-Player when outside Audio workspace or browsing */}
        {currentAudioMeta && workspace !== 'audio' && (
          <div
            className={`relative z-20 flex h-14 shrink-0 items-center justify-between gap-3 border-t border-zinc-800/80 px-4 backdrop-blur-md transition-colors duration-500 ${
              visibleWallpaperPalette ? '' : isWallpaperVisible ? 'bg-black/45' : 'bg-[#121216]/95'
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
                onClick={handleNextTrack}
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
        )}

        {/* Mobile Bottom Tab Bar (56px compact <= 15% sticky cap) */}
        <nav
          aria-label="Primary workspaces"
          className={`relative z-30 grid h-14 shrink-0 grid-cols-4 border-t border-zinc-800/80 backdrop-blur-md transition-colors duration-500 lg:hidden ${
            visibleWallpaperPalette ? '' : isWallpaperVisible ? 'bg-black/45' : 'bg-[#09090b]/95'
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
