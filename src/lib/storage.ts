import {
  AiVoiceReaderProfile,
  AmbientAudioConfig,
  AudiobookBookmark,
  DeviceFileEntry,
  FileCategory,
  GestureLockSettings,
  PdfDocState,
  PdfThemeId,
  PermissionState,
  SavedLinkItem,
  TrackMetadata,
  UserPlaylist,
  WallpaperConfig,
  WallpaperItem,
} from '../types';
import { DEFAULT_GESTURE_LOCK_SETTINGS } from './gestureSecurity';
import { normalizePdfThemeId } from './pdfEngine';
import { StoredSubtitleTrack } from './subtitles';

const DB_NAME = 'kurodeck_local_db_v1';
const DB_VERSION = 1;

const STORES = {
  KV: 'kv',
  TRACK_META: 'track_meta',
  WALLPAPERS: 'wallpapers',
  PDF_STATES: 'pdf_states',
  PLAYLISTS: 'playlists',
  FALLBACK_FILES: 'fallback_files',
} as const;

export const CURRENT_META_PARSER_VERSION = 4;

export interface StoredTrackRecord {
  id: string;
  title?: string;
  artist?: string;
  album?: string;
  genre?: string;
  year?: number;
  lyrics?: string;
  duration?: number;
  coverBlob?: Blob;
  hasCustomCover?: boolean;
  playCount: number;
  lastPlayedAt: number;
  addedAt: number;
  originalFileDate?: number;
  metaParserVersion?: number;
  isFavorite: boolean;
  resumePositionSec?: number;
  completed?: boolean;
  bookmarks?: AudiobookBookmark[];
  videoWidth?: number;
  videoHeight?: number;
  importedAt?: number;
  isAudiobook?: boolean;
}

export interface StoredFallbackFile {
  id: string;
  name: string;
  relativePath: string;
  folderPath: string;
  size: number;
  lastModified: number;
  mimeType: string;
  blob: Blob;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.KV)) db.createObjectStore(STORES.KV);
      if (!db.objectStoreNames.contains(STORES.TRACK_META)) db.createObjectStore(STORES.TRACK_META, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORES.WALLPAPERS)) db.createObjectStore(STORES.WALLPAPERS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORES.PDF_STATES)) db.createObjectStore(STORES.PDF_STATES, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORES.PLAYLISTS)) db.createObjectStore(STORES.PLAYLISTS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORES.FALLBACK_FILES)) db.createObjectStore(STORES.FALLBACK_FILES, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function kvGet<T>(key: string): Promise<T | undefined> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.KV, 'readonly');
    const req = tx.objectStore(STORES.KV).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function kvSet<T>(key: string, value: T): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.KV, 'readwrite');
    const req = tx.objectStore(STORES.KV).put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function getAllFromStore<T>(storeName: string): Promise<T[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error);
  });
}

async function putInStore<T>(storeName: string, item: T): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const req = tx.objectStore(storeName).put(item);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function deleteFromStore(storeName: string, key: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const req = tx.objectStore(storeName).delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function clearStore(storeName: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const req = tx.objectStore(storeName).clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

// Directory handle persistence
export async function saveRootDirectoryHandle(handle: FileSystemDirectoryHandle | null): Promise<void> {
  await kvSet('rootDirectoryHandle', handle);
}

export async function loadRootDirectoryHandle(): Promise<FileSystemDirectoryHandle | null> {
  return (await kvGet<FileSystemDirectoryHandle | null>('rootDirectoryHandle')) ?? null;
}

// Permissions
export const DEFAULT_PERMISSIONS: PermissionState = {
  musicAndAudio: false,
  photosAndVideos: false,
  allFilesAccess: false,
  realTimeSyncEnabled: true,
  displayOverOtherApps: false,
};

export async function loadPermissions(): Promise<PermissionState> {
  const stored = await kvGet<Partial<PermissionState>>('permissions');
  return stored ? { ...DEFAULT_PERMISSIONS, ...stored } : DEFAULT_PERMISSIONS;
}

export async function savePermissions(perms: PermissionState): Promise<void> {
  await kvSet('permissions', perms);
}

// Fast startup library cache so scanned songs & folders appear instantly on app entry
export interface CachedLibraryEntry {
  id: string;
  name: string;
  relativePath: string;
  folderPath: string;
  size: number;
  lastModified: number;
  mimeType: string;
  category: FileCategory;
  extension: string;
  nativeUrl?: string;
  nativePath?: string;
}

export interface CachedLibrarySnapshot {
  entries: CachedLibraryEntry[];
  folders: string[];
  source: 'native' | 'fs';
  rootName?: string;
  updatedAt: number;
}

export async function loadCachedLibrarySnapshot(): Promise<CachedLibrarySnapshot | null> {
  try {
    const snap = await kvGet<CachedLibrarySnapshot>('cachedLibrarySnapshot');
    if (!snap || !Array.isArray(snap.entries)) return null;
    return snap;
  } catch {
    return null;
  }
}

export async function saveCachedLibrarySnapshot(
  entries: DeviceFileEntry[],
  folders: string[],
  source: 'native' | 'fs',
  rootName?: string
): Promise<void> {
  try {
    const lightweight: CachedLibraryEntry[] = entries
      .filter((e) => (source === 'native' ? e.id.startsWith('native:') : e.id.startsWith('fs:')))
      .filter((e) => e.category !== 'video')
      .map((e) => ({
        id: e.id,
        name: e.name,
        relativePath: e.relativePath,
        folderPath: e.folderPath,
        size: e.size,
        lastModified: e.lastModified,
        mimeType: e.mimeType,
        category: e.category,
        extension: e.extension,
        nativeUrl: e.nativeUrl,
        nativePath: e.nativePath,
      }));
    await kvSet<CachedLibrarySnapshot>('cachedLibrarySnapshot', {
      entries: lightweight,
      folders,
      source,
      rootName,
      updatedAt: Date.now(),
    });
  } catch {
    // Ignore IDB quota edge cases
  }
}

// Gesture Security Lock & Sensitive Folders
export async function loadGestureLockSettings(): Promise<GestureLockSettings> {
  const stored = await kvGet<Partial<GestureLockSettings>>('gestureLockSettings');
  if (!stored) return DEFAULT_GESTURE_LOCK_SETTINGS;
  return {
    ...DEFAULT_GESTURE_LOCK_SETTINGS,
    ...stored,
    lockedFolderPaths: Array.isArray(stored.lockedFolderPaths)
      ? stored.lockedFolderPaths
      : [],
  };
}

export async function saveGestureLockSettings(settings: GestureLockSettings): Promise<void> {
  await kvSet('gestureLockSettings', settings);
}

// Track metadata & custom cover art
export async function loadAllTrackRecords(): Promise<Record<string, StoredTrackRecord>> {
  const rows = await getAllFromStore<StoredTrackRecord>(STORES.TRACK_META);
  const map: Record<string, StoredTrackRecord> = {};
  for (const row of rows) {
    map[row.id] = row;
  }
  return map;
}

export async function saveTrackRecord(record: StoredTrackRecord): Promise<void> {
  await putInStore(STORES.TRACK_META, record);
}

export async function deleteTrackRecord(id: string): Promise<void> {
  await deleteFromStore(STORES.TRACK_META, id);
}

// Playlists (user-created only)
export async function loadPlaylists(): Promise<UserPlaylist[]> {
  return getAllFromStore<UserPlaylist>(STORES.PLAYLISTS);
}

export async function savePlaylist(playlist: UserPlaylist): Promise<void> {
  await putInStore(STORES.PLAYLISTS, playlist);
}

export async function deletePlaylist(id: string): Promise<void> {
  await deleteFromStore(STORES.PLAYLISTS, id);
}

// Wallpapers (4K GIF / Image)
export const DEFAULT_WALLPAPER_CONFIG: WallpaperConfig = {
  activeWallpaperId: null,
  scope: 'global',
  dimOpacity: 24,
  blurPx: 0,
  fit: 'cover',
  source: 'wallpaper',
  songTrackId: null,
};

export async function loadWallpapers(): Promise<WallpaperItem[]> {
  const list = await getAllFromStore<WallpaperItem>(STORES.WALLPAPERS);
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveWallpaper(item: WallpaperItem): Promise<void> {
  await putInStore(STORES.WALLPAPERS, item);
}

export async function deleteWallpaper(id: string): Promise<void> {
  await deleteFromStore(STORES.WALLPAPERS, id);
}

export async function loadWallpaperConfig(): Promise<WallpaperConfig> {
  const stored = await kvGet<Partial<WallpaperConfig>>('wallpaperConfig');
  return stored ? { ...DEFAULT_WALLPAPER_CONFIG, ...stored } : DEFAULT_WALLPAPER_CONFIG;
}

export async function saveWallpaperConfig(config: WallpaperConfig): Promise<void> {
  await kvSet('wallpaperConfig', config);
}

// Background Ambience Song Audio Config
const AMBIENT_AUDIO_STORAGE_KEY = 'symphony_ambient_audio_v1';

export const DEFAULT_AMBIENT_AUDIO_CONFIG: AmbientAudioConfig = {
  enabled: false,
  trackId: null,
  volume: 0.25,
  loop: true,
  playbackRate: 1,
  playMode: 'with-audiobook',
};

export function loadAmbientAudioConfig(): AmbientAudioConfig {
  try {
    const raw = localStorage.getItem(AMBIENT_AUDIO_STORAGE_KEY);
    if (!raw) return DEFAULT_AMBIENT_AUDIO_CONFIG;
    const parsed = JSON.parse(raw) as Partial<AmbientAudioConfig>;
    return {
      ...DEFAULT_AMBIENT_AUDIO_CONFIG,
      ...parsed,
      volume:
        typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
          ? Math.min(1, Math.max(0, parsed.volume))
          : DEFAULT_AMBIENT_AUDIO_CONFIG.volume,
      playbackRate:
        typeof parsed.playbackRate === 'number' && Number.isFinite(parsed.playbackRate)
          ? Math.min(1.5, Math.max(0.5, parsed.playbackRate))
          : DEFAULT_AMBIENT_AUDIO_CONFIG.playbackRate,
    };
  } catch {
    return DEFAULT_AMBIENT_AUDIO_CONFIG;
  }
}

export function saveAmbientAudioConfig(config: AmbientAudioConfig): void {
  try {
    localStorage.setItem(AMBIENT_AUDIO_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore
  }
}

export async function loadPdfStates(): Promise<Record<string, PdfDocState>> {
  const rows = await getAllFromStore<PdfDocState>(STORES.PDF_STATES);
  const map: Record<string, PdfDocState> = {};
  for (const r of rows) map[r.id] = r;
  return map;
}

export async function savePdfState(state: PdfDocState): Promise<void> {
  await putInStore(STORES.PDF_STATES, state);
}

export async function deletePdfState(id: string): Promise<void> {
  await deleteFromStore(STORES.PDF_STATES, id);
}

export async function loadActivePdfTheme(): Promise<PdfThemeId> {
  const raw = await kvGet<string>('activePdfTheme');
  return normalizePdfThemeId(raw);
}

export async function saveActivePdfTheme(theme: PdfThemeId): Promise<void> {
  await kvSet('activePdfTheme', normalizePdfThemeId(theme));
}

export async function loadUniverseImages(): Promise<Record<string, string>> {
  return (await kvGet<Record<string, string>>('universeImages')) ?? {};
}

export async function saveUniverseImage(themeId: string, imageDataUrl: string): Promise<Record<string, string>> {
  const curr = await loadUniverseImages();
  const next = { ...curr, [themeId]: imageDataUrl };
  await kvSet('universeImages', next);
  return next;
}

export async function deleteUniverseImage(themeId: string): Promise<Record<string, string>> {
  const curr = await loadUniverseImages();
  const next = { ...curr };
  delete next[themeId];
  await kvSet('universeImages', next);
  return next;
}

// Saved Links Vault
export async function loadSavedLinks(): Promise<SavedLinkItem[]> {
  return (await kvGet<SavedLinkItem[]>('savedLinks')) ?? [];
}

export async function saveSavedLinks(links: SavedLinkItem[]): Promise<void> {
  await kvSet('savedLinks', links);
}

// Custom AI Natural Voice Readers
export async function loadCustomVoiceReaders(): Promise<AiVoiceReaderProfile[]> {
  return (await kvGet<AiVoiceReaderProfile[]>('customVoiceReaders')) ?? [];
}

export async function saveCustomVoiceReaders(readers: AiVoiceReaderProfile[]): Promise<void> {
  await kvSet('customVoiceReaders', readers);
}

export async function loadActiveVoiceReaderId(): Promise<string> {
  return (await kvGet<string>('activeVoiceReaderId')) ?? 'builtin:kore-audiobook';
}

export async function saveActiveVoiceReaderId(id: string): Promise<void> {
  await kvSet('activeVoiceReaderId', id);
}

export async function loadTtsServerUrl(): Promise<string> {
  return (await kvGet<string>('ttsServerUrl')) ?? '';
}

export async function saveTtsServerUrl(url: string): Promise<void> {
  await kvSet('ttsServerUrl', url.trim());
}

interface TtsCacheEntry {
  key: string;
  audioDataUrl: string;
  savedAt: number;
}

export async function loadCachedTtsAudio(key: string): Promise<string | null> {
  try {
    const entries = (await kvGet<TtsCacheEntry[]>('ttsAudioCache')) ?? [];
    const found = entries.find((e) => e.key === key);
    return found ? found.audioDataUrl : null;
  } catch {
    return null;
  }
}

export async function saveCachedTtsAudio(key: string, audioDataUrl: string): Promise<void> {
  try {
    const entries = (await kvGet<TtsCacheEntry[]>('ttsAudioCache')) ?? [];
    const filtered = entries.filter((e) => e.key !== key);
    const next: TtsCacheEntry[] = [
      { key, audioDataUrl, savedAt: Date.now() },
      ...filtered,
    ].slice(0, 36);
    await kvSet('ttsAudioCache', next);
  } catch {
    // Ignore storage quota errors
  }
}

// Fallback local files store (for mobile browsers without showDirectoryPicker)
export async function loadFallbackFiles(): Promise<StoredFallbackFile[]> {
  try {
    return await getAllFromStore<StoredFallbackFile>(STORES.FALLBACK_FILES);
  } catch {
    return [];
  }
}

export async function saveFallbackFile(item: StoredFallbackFile): Promise<void> {
  await putInStore(STORES.FALLBACK_FILES, item);
}

export async function updateFallbackFileData(
  id: string,
  blob: Blob,
  preserveLastModified?: number
): Promise<boolean> {
  try {
    const db = await openDB();
    const existing = await new Promise<StoredFallbackFile | undefined>((resolve, reject) => {
      const tx = db.transaction(STORES.FALLBACK_FILES, 'readonly');
      const req = tx.objectStore(STORES.FALLBACK_FILES).get(id);
      req.onsuccess = () => resolve(req.result as StoredFallbackFile | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!existing) return false;
    await putInStore<StoredFallbackFile>(STORES.FALLBACK_FILES, {
      ...existing,
      size: blob.size,
      lastModified: preserveLastModified && preserveLastModified > 0 ? preserveLastModified : existing.lastModified,
      mimeType: blob.type || existing.mimeType,
      blob,
    });
    return true;
  } catch {
    return false;
  }
}

export async function saveFallbackFilesBatch(items: StoredFallbackFile[]): Promise<number> {
  if (items.length === 0) return 0;
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORES.FALLBACK_FILES, 'readwrite');
      const store = tx.objectStore(STORES.FALLBACK_FILES);
      for (const item of items) {
        store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
    });
    return items.length;
  } catch {
    let saved = 0;
    for (const item of items) {
      try {
        await putInStore(STORES.FALLBACK_FILES, item);
        saved++;
      } catch {
        // skip item that exceeds quota or cannot be cloned
      }
    }
    return saved;
  }
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      const already = await navigator.storage.persisted?.();
      if (already) return true;
      return await navigator.storage.persist();
    }
  } catch {
    // ignore unsupported environment
  }
  return false;
}

export async function deleteFallbackFile(id: string): Promise<void> {
  await deleteFromStore(STORES.FALLBACK_FILES, id);
}

export async function clearFallbackFiles(): Promise<void> {
  await clearStore(STORES.FALLBACK_FILES);
}

export async function clearAllUploadedLibraryData(): Promise<void> {
  await Promise.all([
    clearStore(STORES.FALLBACK_FILES),
    clearStore(STORES.TRACK_META),
    clearStore(STORES.PLAYLISTS),
    clearStore(STORES.PDF_STATES),
    clearStore(STORES.WALLPAPERS),
    deleteFromStore(STORES.KV, 'cachedLibrarySnapshot'),
    deleteFromStore(STORES.KV, 'rootDirHandle'),
  ]);
}

export function trackMetadataFromRecord(
  id: string,
  fallbackTitle: string,
  rec?: StoredTrackRecord,
  fallbackAddedAt?: number
): TrackMetadata {
  return {
    id,
    title: rec?.title || fallbackTitle,
    artist: rec?.artist || '<unknown>',
    album: rec?.album || '',
    genre: rec?.genre || '',
    year: rec?.year,
    duration: rec?.duration || 0,
    hasCustomCover: rec?.hasCustomCover || false,
    playCount: rec?.playCount || 0,
    lastPlayedAt: rec?.lastPlayedAt || 0,
    addedAt: rec?.addedAt || fallbackAddedAt || Date.now(),
    isFavorite: rec?.isFavorite || false,
    resumePositionSec: rec?.resumePositionSec || 0,
    completed: rec?.completed || false,
    bookmarks: Array.isArray(rec?.bookmarks) ? rec.bookmarks : [],
    videoWidth: rec?.videoWidth,
    videoHeight: rec?.videoHeight,
    importedAt: rec?.importedAt,
    isAudiobook: Boolean(rec?.isAudiobook),
    lyrics: rec?.lyrics,
  };
}

export async function loadVideoSubtitles(videoId: string): Promise<StoredSubtitleTrack[]> {
  if (!videoId) return [];
  try {
    return (await kvGet<StoredSubtitleTrack[]>(`subtitles:${videoId}`)) ?? [];
  } catch {
    return [];
  }
}

export async function saveVideoSubtitles(
  videoId: string,
  tracks: StoredSubtitleTrack[]
): Promise<void> {
  if (!videoId) return;
  try {
    await kvSet(`subtitles:${videoId}`, tracks);
  } catch {
    // ignore storage errors
  }
}

const BACKUP_LOCAL_STORAGE_KEYS = [
  'symphony_queue_ids_v1',
  'symphony_last_track_id_v1',
  'symphony_active_workspace_v1',
  'symphony_audiobook_speed_v1',
  'symphony_audio_engine_settings_v1',
] as const;

const BACKUP_KV_KEYS = [
  'wallpaperConfig',
  'activePdfTheme',
  'savedLinks',
  'customVoiceReaders',
  'activeVoiceReaderId',
  'ttsServerUrl',
  'gestureLockSettings',
  'permissions',
] as const;

interface SerializedTrackRecord extends Omit<StoredTrackRecord, 'coverBlob'> {
  coverDataUrl?: string;
}

export interface LibraryBackupPayload {
  version: 1;
  app: 'Symphony No. 9';
  exportedAt: number;
  kv: Record<string, unknown>;
  localStorage: Record<string, string>;
  playlists: UserPlaylist[];
  pdfStates: PdfDocState[];
  trackMeta: SerializedTrackRecord[];
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode blob'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read blob'));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlobSafe(dataUrl: string): Blob | undefined {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return undefined;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx <= 5) return undefined;
  const header = dataUrl.slice(5, commaIdx);
  const base64Part = dataUrl.slice(commaIdx + 1);
  if (!header.includes(';base64')) return undefined;
  const mime = header.split(';')[0] || 'image/jpeg';
  if (!mime.startsWith('image/')) return undefined;
  try {
    const binary = atob(base64Part);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return undefined;
  }
}

export async function exportLibraryBackup(): Promise<string> {
  const [playlists, pdfStates, rawTrackMeta] = await Promise.all([
    getAllFromStore<UserPlaylist>(STORES.PLAYLISTS),
    getAllFromStore<PdfDocState>(STORES.PDF_STATES),
    getAllFromStore<StoredTrackRecord>(STORES.TRACK_META),
  ]);

  const kv: Record<string, unknown> = {};
  for (const key of BACKUP_KV_KEYS) {
    try {
      const val = await kvGet<unknown>(key);
      if (val !== undefined) kv[key] = val;
    } catch {
      // skip unreadable kv entry
    }
  }

  const trackMeta: SerializedTrackRecord[] = [];
  for (const rec of rawTrackMeta) {
    const { coverBlob, ...rest } = rec;
    const item: SerializedTrackRecord = { ...rest };
    if (coverBlob && coverBlob.size > 0 && coverBlob.size <= 512 * 1024) {
      try {
        item.coverDataUrl = await blobToDataUrl(coverBlob);
      } catch {
        // skip cover if unreadable
      }
    }
    trackMeta.push(item);
  }

  const localStorageData: Record<string, string> = {};
  if (typeof localStorage !== 'undefined') {
    for (const key of BACKUP_LOCAL_STORAGE_KEYS) {
      try {
        const val = localStorage.getItem(key);
        if (val !== null) localStorageData[key] = val;
      } catch {
        // ignore
      }
    }
  }

  const payload: LibraryBackupPayload = {
    version: 1,
    app: 'Symphony No. 9',
    exportedAt: Date.now(),
    kv,
    localStorage: localStorageData,
    playlists,
    pdfStates,
    trackMeta,
  };

  return JSON.stringify(payload);
}

export async function importLibraryBackup(jsonText: string): Promise<{
  playlistsRestored: number;
  tracksRestored: number;
  pdfsRestored: number;
}> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Invalid backup file — expected JSON');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid backup format');
  }

  const data = parsed as Partial<LibraryBackupPayload>;
  if (data.version !== 1) {
    throw new Error('Unsupported backup version');
  }

  if (data.kv && typeof data.kv === 'object') {
    for (const key of BACKUP_KV_KEYS) {
      if (key in data.kv && data.kv[key] !== undefined) {
        const value =
          key === 'activePdfTheme' && typeof data.kv[key] === 'string'
            ? normalizePdfThemeId(data.kv[key] as string)
            : data.kv[key];
        await kvSet(key, value);
      }
    }
  }

  let playlistsRestored = 0;
  if (Array.isArray(data.playlists)) {
    for (const pl of data.playlists) {
      if (
        pl &&
        typeof pl.id === 'string' &&
        typeof pl.name === 'string' &&
        Array.isArray(pl.trackIds)
      ) {
        await putInStore<UserPlaylist>(STORES.PLAYLISTS, {
          ...pl,
          trackIds: pl.trackIds.filter((id): id is string => typeof id === 'string'),
        });
        playlistsRestored++;
      }
    }
  }

  let pdfsRestored = 0;
  if (Array.isArray(data.pdfStates)) {
    for (const pdf of data.pdfStates) {
      if (pdf && typeof pdf.id === 'string') {
        await putInStore<PdfDocState>(STORES.PDF_STATES, pdf);
        pdfsRestored++;
      }
    }
  }

  let tracksRestored = 0;
  if (Array.isArray(data.trackMeta)) {
    for (const rawRec of data.trackMeta) {
      if (!rawRec || typeof rawRec.id !== 'string') continue;
      const { coverDataUrl, ...rest } = rawRec;
      const coverBlob = coverDataUrl ? dataUrlToBlobSafe(coverDataUrl) : undefined;
      const restored: StoredTrackRecord = {
        ...rest,
        id: rawRec.id,
        playCount: typeof rawRec.playCount === 'number' ? rawRec.playCount : 0,
        lastPlayedAt: typeof rawRec.lastPlayedAt === 'number' ? rawRec.lastPlayedAt : 0,
        addedAt: typeof rawRec.addedAt === 'number' ? rawRec.addedAt : Date.now(),
        isFavorite: Boolean(rawRec.isFavorite),
        ...(coverBlob ? { coverBlob } : {}),
      };
      await putInStore<StoredTrackRecord>(STORES.TRACK_META, restored);
      tracksRestored++;
    }
  }

  if (typeof localStorage !== 'undefined' && data.localStorage && typeof data.localStorage === 'object') {
    for (const key of BACKUP_LOCAL_STORAGE_KEYS) {
      const val = data.localStorage[key];
      if (typeof val === 'string') {
        try {
          localStorage.setItem(key, val);
        } catch {
          // ignore
        }
      }
    }
  }

  return { playlistsRestored, tracksRestored, pdfsRestored };
}
