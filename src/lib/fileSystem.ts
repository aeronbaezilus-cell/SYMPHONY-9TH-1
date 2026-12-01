import { DeviceFileEntry, FileCategory } from '../types';
import { StoredFallbackFile } from './storage';
import { compareFolderPaths, compareNatural } from './sorting';

export const AUDIO_EXTS = new Set([
  // Standard & Streaming
  'mp3',
  'mpga',
  'mp2',
  'mp1',
  'aac',
  'adts',
  'm4a',
  'm4b',
  'aax',
  'ogg',
  'oga',
  'opus',
  'weba',
  'wma',
  // Lossless
  'flac',
  'fla',
  'alac',
  'caf',
  'wv',
  'wvc',
  'ape',
  'mac',
  'tta',
  'wav',
  'aiff',
  'aif',
  'aifc',
  // Surround Sound & Cinema
  'ac3',
  'eac3',
  'ec3',
  'dts',
  'dtshd',
  'dca',
  'mlp',
  'thd',
  'truehd',
  // Voice, Retro & Niche
  'amr',
  '3ga',
  'awb',
  'spx',
  'oma',
  'aa3',
  'at3',
  'omg',
  'mpc',
  'mp+',
  'mpp',
  'voc',
  // MIDI & Tracker Modules
  'mid',
  'midi',
  'kar',
  'rmi',
  'mod',
  's3m',
  'it',
  'xm',
  'mptm',
  'stm',
  'mtm',
  '669',
  'med',
  'far',
  'ult',
  'okt',
  'umx',
  'itp',
  'ptm',
]);

export const AUDIO_FILE_ACCEPT =
  'audio/*,' +
  Array.from(AUDIO_EXTS)
    .map((e) => `.${e}`)
    .join(',');

const PDF_EXTS = new Set(['pdf']);
const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp', 'svg']);
export const VIDEO_EXTS = new Set([
  // Modern & High-Efficiency
  'mp4',
  'm4v',
  'mkv',
  'webm',
  'av1',
  'obu',
  'ivf',
  'h264',
  '264',
  'avc',
  'hevc',
  'h265',
  '265',
  // Standard & Web
  'mpg',
  'mpeg',
  'mpe',
  'mpv',
  'm1v',
  'm2v',
  'mp2',
  'vob',
  'dat',
  'mod',
  'tod',
  'ts',
  'm2ts',
  'mts',
  'avi',
  'divx',
  'xvid',
  'ogv',
  'ogm',
  'ogx',
  // Windows & Apple
  'wmv',
  'asf',
  'wm',
  'vc1',
  'mov',
  'qt',
  'mqv',
  // Legacy & Professional
  '3gp',
  '3g2',
  'flv',
  'f4v',
  'h261',
  '261',
  'h263',
  '263',
  'dv',
  'dif',
  'mjpeg',
  'mjpg',
  'mjp',
  'drc',
  'dirac',
  'vc2',
  'vp3',
  'vp5',
  'vp6',
  'rm',
  'rmvb',
  'rv',
  'rv10',
  'rv20',
  'rv30',
  'rv40',
  'nsv',
  'wtv',
  'mxf',
]);

export const VIDEO_FILE_ACCEPT =
  'video/*,' +
  Array.from(VIDEO_EXTS)
    .map((e) => `.${e}`)
    .join(',');

/** Any uploaded/local audio file above 15 minutes (900s) is automatically leveled as an audiobook. */
export const AUDIOBOOK_MIN_DURATION_SEC = 15 * 60;

export function isAudiobookDuration(durationSec?: number | null): boolean {
  return typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > AUDIOBOOK_MIN_DURATION_SEC;
}

export async function probeAudioDuration(file: File): Promise<number> {
  return new Promise<number>((resolve) => {
    const audio = new Audio();
    const url = URL.createObjectURL(file);
    let settled = false;
    const finish = (val: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      audio.onloadedmetadata = null;
      audio.onerror = null;
      audio.removeAttribute('src');
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(val) && val > 0 ? val : 0);
    };
    const timer = setTimeout(() => finish(0), 6500);
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => finish(audio.duration);
    audio.onerror = () => finish(0);
    audio.src = url;
  });
}

export function getExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx > 0 ? filename.slice(idx + 1).toLowerCase() : '';
}

export function categorizeFile(filename: string, mimeType = ''): FileCategory {
  const ext = getExtension(filename);
  if (AUDIO_EXTS.has(ext) || mimeType.startsWith('audio/')) return 'audio';
  if (PDF_EXTS.has(ext) || mimeType === 'application/pdf') return 'pdf';
  if (IMAGE_EXTS.has(ext) || mimeType.startsWith('image/')) return 'image';
  if (VIDEO_EXTS.has(ext) || mimeType.startsWith('video/')) return 'video';
  return 'other';
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exp = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, exp);
  return `${val >= 100 ? val.toFixed(0) : val.toFixed(1)} ${units[exp]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function supportsDirectoryPicker(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

export function supportsFileSystemObserver(): boolean {
  return typeof window !== 'undefined' && 'FileSystemObserver' in window;
}

interface FileSystemObserverInstance {
  observe: (
    handle: FileSystemDirectoryHandle,
    options?: { recursive?: boolean }
  ) => Promise<void>;
  disconnect: () => void;
}

export function observeDirectoryHandle(
  rootHandle: FileSystemDirectoryHandle,
  onChange: () => void
): { active: boolean; disconnect: () => void } {
  if (!supportsFileSystemObserver()) {
    return { active: false, disconnect: () => {} };
  }
  try {
    const ObserverCtor = (
      window as unknown as {
        FileSystemObserver: new (cb: () => void) => FileSystemObserverInstance;
      }
    ).FileSystemObserver;
    const observer = new ObserverCtor(() => {
      onChange();
    });
    void observer.observe(rootHandle, { recursive: true }).catch(() => {
      // Fallback polling stays active even if recursive observe rejects on older engines
    });
    return {
      active: true,
      disconnect: () => {
        try {
          observer.disconnect();
        } catch {
          // ignore
        }
      },
    };
  } catch {
    return { active: false, disconnect: () => {} };
  }
}

interface PermissionCapableDirHandle extends FileSystemDirectoryHandle {
  queryPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

export async function queryDirectoryPermissionState(
  handle: FileSystemDirectoryHandle,
  mode: 'read' | 'readwrite'
): Promise<PermissionState> {
  const h = handle as PermissionCapableDirHandle;
  if (typeof h.queryPermission === 'function') {
    return h.queryPermission({ mode });
  }
  return 'granted';
}

export async function verifyDirectoryPermission(
  handle: FileSystemDirectoryHandle,
  readWrite = true
): Promise<boolean> {
  try {
    const h = handle as PermissionCapableDirHandle;
    const mode = readWrite ? 'readwrite' : 'read';
    if (typeof h.queryPermission === 'function' && typeof h.requestPermission === 'function') {
      if ((await h.queryPermission({ mode })) === 'granted') return true;
      if ((await h.requestPermission({ mode })) === 'granted') return true;
      if (readWrite) {
        if ((await h.queryPermission({ mode: 'read' })) === 'granted') return true;
        if ((await h.requestPermission({ mode: 'read' })) === 'granted') return true;
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function scanDirectoryHandle(
  rootHandle: FileSystemDirectoryHandle
): Promise<{ entries: DeviceFileEntry[]; folders: string[] }> {
  const entries: DeviceFileEntry[] = [];
  const folderSet = new Set<string>();

  async function walk(dir: FileSystemDirectoryHandle, prefix: string) {
    for await (const handle of dir.values()) {
      if (handle.name.startsWith('.')) continue;
      const rel = prefix ? `${prefix}/${handle.name}` : handle.name;
      if (handle.kind === 'directory') {
        folderSet.add(rel);
        await walk(handle as FileSystemDirectoryHandle, rel);
      } else if (handle.kind === 'file') {
        try {
          const fh = handle as FileSystemFileHandle;
          const file = await fh.getFile();
          const ext = getExtension(file.name);
          entries.push({
            id: `fs:${rel}`,
            name: file.name,
            relativePath: rel,
            folderPath: prefix,
            size: file.size,
            lastModified: file.lastModified,
            mimeType: file.type,
            category: categorizeFile(file.name, file.type),
            extension: ext,
            handle: fh,
            parentHandle: dir,
            file,
          });
        } catch {
          // Skip unreadable system file
        }
      }
    }
  }

  await walk(rootHandle, '');
  entries.sort((a, b) => {
    const fCmp = compareFolderPaths(a.folderPath, b.folderPath);
    if (fCmp !== 0) return fCmp;
    return compareNatural(a.name, b.name);
  });
  return { entries, folders: Array.from(folderSet).sort(compareFolderPaths) };
}

const MAX_IN_MEMORY_MATERIALIZE_BYTES = 128 * 1024 * 1024;

/**
 * Converts a transient `<input type="file">` File handle (which Android Chrome/WebView
 * backs with temporary `content://` permissions that break after reload) into a
 * durable byte-backed Blob safe for IndexedDB persistence.
 * Large files and 4K videos stay stream-backed so we never duplicate hundreds of MB in RAM.
 */
export async function materializeFileBlob(file: File, fallbackMime?: string): Promise<Blob> {
  const mime = file.type || fallbackMime || 'application/octet-stream';
  const ext = getExtension(file.name);
  const isLargeVideo =
    (mime.startsWith('video/') || VIDEO_EXTS.has(ext)) &&
    file.size > 32 * 1024 * 1024;
  if (file.size > MAX_IN_MEMORY_MATERIALIZE_BYTES || isLargeVideo) {
    return file;
  }
  try {
    const buffer = await file.arrayBuffer();
    return new Blob([buffer], { type: mime });
  } catch {
    return file;
  }
}

export async function fileListToEntriesAsync(
  files: FileList | File[],
  targetFolder?: string
): Promise<{
  entries: DeviceFileEntry[];
  folders: string[];
  fallbackRecords: StoredFallbackFile[];
}> {
  const cleanTarget = targetFolder && targetFolder !== 'Internal Storage' ? targetFolder : '';
  const arr = Array.from(files);
  const entries: DeviceFileEntry[] = [];
  const folderSet = new Set<string>();
  const fallbackRecords: StoredFallbackFile[] = [];

  for (const file of arr) {
    if (file.name.startsWith('.')) continue;
    const rawRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const rawParts = rawRel.split('/').filter(Boolean);
    const rawFolder = rawParts.length > 1 ? rawParts.slice(0, -1).join('/') : '';
    const resolvedFolder = rawFolder
      ? cleanTarget
        ? `${cleanTarget}/${rawFolder}`
        : rawFolder
      : cleanTarget;
    const resolvedRel = resolvedFolder ? `${resolvedFolder}/${file.name}` : file.name;

    if (resolvedFolder) {
      const segs = resolvedFolder.split('/').filter(Boolean);
      let acc = '';
      for (const s of segs) {
        acc = acc ? `${acc}/${s}` : s;
        folderSet.add(acc);
      }
    }

    const id = `local:${resolvedRel}:${file.size}`;
    const durableBlob = await materializeFileBlob(file);
    const durableFile =
      durableBlob === file
        ? file
        : new File([durableBlob], file.name, {
            type: durableBlob.type || file.type,
            lastModified: file.lastModified,
          });

    entries.push({
      id,
      name: file.name,
      relativePath: resolvedRel,
      folderPath: resolvedFolder,
      size: file.size,
      lastModified: file.lastModified,
      mimeType: durableBlob.type || file.type,
      category: categorizeFile(file.name, durableBlob.type || file.type),
      extension: getExtension(file.name),
      file: durableFile,
    });

    fallbackRecords.push({
      id,
      name: file.name,
      relativePath: resolvedRel,
      folderPath: resolvedFolder,
      size: file.size,
      lastModified: file.lastModified,
      mimeType: durableBlob.type || file.type,
      blob: durableBlob,
    });
  }

  entries.sort((a, b) => {
    const fCmp = compareFolderPaths(a.folderPath, b.folderPath);
    if (fCmp !== 0) return fCmp;
    return compareNatural(a.name, b.name);
  });

  return { entries, folders: Array.from(folderSet).sort(compareFolderPaths), fallbackRecords };
}

export function fileListToEntries(files: FileList | File[]): {
  entries: DeviceFileEntry[];
  folders: string[];
  fallbackRecords: StoredFallbackFile[];
} {
  const arr = Array.from(files);
  const entries: DeviceFileEntry[] = [];
  const folderSet = new Set<string>();
  const fallbackRecords: StoredFallbackFile[] = [];

  for (const file of arr) {
    if (file.name.startsWith('.')) continue;
    const rawRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const parts = rawRel.split('/').filter(Boolean);
    const folderPath = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
    if (folderPath) {
      // Add all ancestor folders
      const segs = folderPath.split('/');
      let acc = '';
      for (const s of segs) {
        acc = acc ? `${acc}/${s}` : s;
        folderSet.add(acc);
      }
    }
    const id = `local:${rawRel}:${file.size}`;
    entries.push({
      id,
      name: file.name,
      relativePath: rawRel,
      folderPath,
      size: file.size,
      lastModified: file.lastModified,
      mimeType: file.type,
      category: categorizeFile(file.name, file.type),
      extension: getExtension(file.name),
      file,
    });

    fallbackRecords.push({
      id,
      name: file.name,
      relativePath: rawRel,
      folderPath,
      size: file.size,
      lastModified: file.lastModified,
      mimeType: file.type,
      blob: file,
    });
  }

  entries.sort((a, b) => {
    const fCmp = compareFolderPaths(a.folderPath, b.folderPath);
    if (fCmp !== 0) return fCmp;
    return compareNatural(a.name, b.name);
  });

  return { entries, folders: Array.from(folderSet).sort(compareFolderPaths), fallbackRecords };
}

export function fallbackRecordsToEntries(records: StoredFallbackFile[]): {
  entries: DeviceFileEntry[];
  folders: string[];
} {
  const folderSet = new Set<string>();
  const entries: DeviceFileEntry[] = [];
  for (const rec of records) {
    if (!rec || !rec.name || !rec.blob) continue;
    try {
      if (rec.folderPath) {
        const segs = rec.folderPath.split('/').filter(Boolean);
        let acc = '';
        for (const s of segs) {
          acc = acc ? `${acc}/${s}` : s;
          folderSet.add(acc);
        }
      }
      const file =
        rec.blob instanceof File && rec.blob.name === rec.name
          ? rec.blob
          : new File([rec.blob], rec.name, {
              type: rec.mimeType || (rec.blob instanceof Blob ? rec.blob.type : ''),
              lastModified: rec.lastModified,
            });
      entries.push({
        id: rec.id,
        name: rec.name,
        relativePath: rec.relativePath || rec.name,
        folderPath: rec.folderPath || '',
        size: rec.size || file.size,
        lastModified: rec.lastModified || Date.now(),
        mimeType: rec.mimeType || file.type,
        category: categorizeFile(rec.name, rec.mimeType || file.type),
        extension: getExtension(rec.name),
        file,
      });
    } catch {
      // Skip any unreadable legacy record without aborting remaining uploaded files
    }
  }
  entries.sort((a, b) => {
    const fCmp = compareFolderPaths(a.folderPath, b.folderPath);
    if (fCmp !== 0) return fCmp;
    return compareNatural(a.name, b.name);
  });
  return { entries, folders: Array.from(folderSet).sort(compareFolderPaths) };
}

export function findFolderCoverEntry(folderImages: DeviceFileEntry[]): DeviceFileEntry | undefined {
  if (folderImages.length === 0) return undefined;
  const preferredNames = ['cover', 'folder', 'album', 'front', 'artwork', 'albumart', 'thumb'];
  for (const pref of preferredNames) {
    const match = folderImages.find((img) => {
      const base = img.name.replace(/\.[^.]+$/, '').toLowerCase();
      return base === pref || base.startsWith(`${pref}_`) || base.startsWith(`${pref}-`);
    });
    if (match) return match;
  }
  return undefined;
}

export async function resolveEntryFile(entry: DeviceFileEntry): Promise<File | null> {
  if (entry.handle) {
    try {
      return await entry.handle.getFile();
    } catch (err) {
      if ((err as DOMException)?.name === 'NotFoundError') {
        return null;
      }
      return entry.file ?? null;
    }
  }
  if (entry.file) return entry.file;
  if (entry.nativeUrl) {
    try {
      const res = await fetch(entry.nativeUrl);
      if (!res.ok) return null;
      const blob = await res.blob();
      return new File([blob], entry.name, {
        type: entry.mimeType || blob.type,
        lastModified: entry.lastModified,
      });
    } catch {
      return null;
    }
  }
  return null;
}

export async function writeBytesToFileHandle(
  handle: FileSystemFileHandle,
  bytes: Uint8Array
): Promise<boolean> {
  try {
    const writable = await handle.createWritable();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    await writable.write(copy.buffer);
    await writable.close();
    return true;
  } catch {
    return false;
  }
}

export async function deleteEntryFromHandle(entry: DeviceFileEntry): Promise<boolean> {
  if (!entry.parentHandle) return false;
  try {
    await entry.parentHandle.removeEntry(entry.name);
    return true;
  } catch {
    return false;
  }
}

export async function renameEntryInHandle(
  entry: DeviceFileEntry,
  newName: string
): Promise<boolean> {
  if (!entry.handle || !entry.parentHandle) return false;
  try {
    // Chromium supports handle.move(newName)
    const movable = entry.handle as FileSystemFileHandle & {
      move?: (name: string) => Promise<void>;
    };
    if (typeof movable.move === 'function') {
      await movable.move(newName);
      return true;
    }
    // Manual copy + delete fallback
    const file = await entry.handle.getFile();
    const newHandle = await entry.parentHandle.getFileHandle(newName, { create: true });
    const writable = await newHandle.createWritable();
    await writable.write(await file.arrayBuffer());
    await writable.close();
    await entry.parentHandle.removeEntry(entry.name);
    return true;
  } catch {
    return false;
  }
}

export async function createSubfolderInHandle(
  rootHandle: FileSystemDirectoryHandle,
  folderPath: string,
  newFolderName: string
): Promise<boolean> {
  try {
    let dir = rootHandle;
    if (folderPath) {
      for (const seg of folderPath.split('/').filter(Boolean)) {
        dir = await dir.getDirectoryHandle(seg, { create: false });
      }
    }
    await dir.getDirectoryHandle(newFolderName, { create: true });
    return true;
  } catch {
    return false;
  }
}

export async function writeUploadedFilesToDirectory(
  rootHandle: FileSystemDirectoryHandle,
  folderPath: string,
  files: FileList | File[]
): Promise<number> {
  let count = 0;
  let baseDir = rootHandle;
  if (folderPath) {
    for (const seg of folderPath.split('/').filter(Boolean)) {
      baseDir = await baseDir.getDirectoryHandle(seg, { create: true });
    }
  }
  for (const file of Array.from(files)) {
    try {
      // Keep uploaded files inside their relative folders when uploaded as a folder or nested batch
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const relParts = rel.split('/').filter(Boolean);
      let targetDir = baseDir;
      if (relParts.length > 1) {
        const subSegs = relParts.slice(0, -1);
        for (const seg of subSegs) {
          targetDir = await targetDir.getDirectoryHandle(seg, { create: true });
        }
      }
      const fh = await targetDir.getFileHandle(file.name, { create: true });
      const writable = await fh.createWritable();
      await writable.write(await file.arrayBuffer());
      await writable.close();
      count++;
    } catch {
      // skip
    }
  }
  return count;
}
