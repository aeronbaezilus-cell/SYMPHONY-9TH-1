import { Capacitor } from '@capacitor/core';
import { DeviceFileEntry } from '../types';
import { categorizeFile, getExtension } from './fileSystem';
import { compareFolderPaths, compareNatural } from './sorting';

export interface NativeScannedFile {
  name: string;
  relativePath: string;
  folderPath: string;
  absolutePath: string;
  size: number;
  lastModified: number;
  mimeType: string;
  videoWidth?: number;
  videoHeight?: number;
  durationSec?: number;
  is4k?: boolean;
}

export interface NativePermissionStatus {
  granted: boolean;
  allFilesGranted: boolean;
  overlayGranted: boolean;
}

export interface NativeAudioMetadata {
  title?: string;
  artist?: string;
  album?: string;
  genre?: string;
  year?: number;
  durationSec?: number;
  artworkDataUrl?: string;
}

export interface NativeVideoMetadata {
  durationSec?: number;
  videoWidth?: number;
  videoHeight?: number;
  mimeType?: string;
  bitrateBps?: number;
  is4k?: boolean;
  artworkDataUrl?: string;
}

export interface HardwareAccelerationStatus {
  requested: boolean;
  hardwareAccelerated: boolean;
  windowHardwareAccelerated: boolean;
  webViewHardwareAccelerated: boolean;
  layerTypeHardware: boolean;
  keepScreenOnApplied: boolean;
  supports4kHardwareDecoding: boolean;
  decoders4K: string[];
  preferredDecoder: string;
  webMediaCapabilities4k: boolean;
}

interface InternalStoragePluginInterface {
  checkPermissions: () => Promise<NativePermissionStatus>;
  requestAllStoragePermissions: (options?: {
    openAllFilesSettings?: boolean;
  }) => Promise<NativePermissionStatus>;
  requestOverlayPermission: () => Promise<{ overlayGranted: boolean }>;
  scanInternalStorage: (options?: { includeVideos?: boolean }) => Promise<{
    files: NativeScannedFile[];
    folders: string[];
    rootName: string;
  }>;
  requestHardwareAcceleration?: (options?: {
    keepScreenOn?: boolean;
    preferHighRes?: boolean;
  }) => Promise<Partial<HardwareAccelerationStatus>>;
  getAudioMetadata?: (options: { absolutePath: string }) => Promise<NativeAudioMetadata>;
  getVideoMetadata?: (options: {
    absolutePath: string;
    skipThumbnail?: boolean;
  }) => Promise<NativeVideoMetadata>;
  deleteFileAtPath: (options: { absolutePath: string }) => Promise<{ deleted: boolean }>;
  renameFileAtPath: (options: {
    absolutePath: string;
    newName: string;
  }) => Promise<{ renamed: boolean; newPath?: string }>;
  createFolderAtPath: (options: {
    parentRelativePath: string;
    folderName: string;
  }) => Promise<{ created: boolean }>;
  saveTextFileToDownloads?: (options: {
    fileName: string;
    content: string;
    mimeType?: string;
  }) => Promise<{ saved: boolean; location?: string }>;
  openVideoExternal?: (options: { absolutePath: string }) => Promise<{ opened: boolean }>;
  beginNativeFileWrite?: () => Promise<{ sessionId?: string; error?: string }>;
  appendNativeFileChunk?: (options: {
    sessionId: string;
    base64Chunk: string;
  }) => Promise<{ ok: boolean }>;
  commitNativeFileWritePreservingDate?: (options: {
    sessionId: string;
    absolutePath: string;
    preserveLastModifiedMs?: number;
  }) => Promise<{ written: boolean; size?: number; lastModified?: number }>;
  cancelNativeFileWrite?: (options: { sessionId: string }) => Promise<void>;
}

function getNativeStoragePlugin(): InternalStoragePluginInterface | null {
  if (typeof window === 'undefined') return null;
  if (!Capacitor.isNativePlatform()) return null;
  const cap = (
    window as unknown as {
      Capacitor?: { Plugins?: { InternalStorage?: InternalStoragePluginInterface } };
    }
  ).Capacitor;
  return cap?.Plugins?.InternalStorage || null;
}

export function isNativeAndroidStorageAvailable(): boolean {
  return Boolean(getNativeStoragePlugin());
}

export async function checkNativeStoragePermissions(): Promise<NativePermissionStatus> {
  const plugin = getNativeStoragePlugin();
  if (!plugin) return { granted: false, allFilesGranted: false, overlayGranted: false };
  try {
    const res = await plugin.checkPermissions();
    return {
      granted: Boolean(res?.granted),
      allFilesGranted: Boolean(res?.allFilesGranted),
      overlayGranted: Boolean(res?.overlayGranted),
    };
  } catch {
    return { granted: false, allFilesGranted: false, overlayGranted: false };
  }
}

export async function requestNativeStorageAccess(
  openAllFilesSettings = true
): Promise<NativePermissionStatus> {
  const plugin = getNativeStoragePlugin();
  if (!plugin) return { granted: false, allFilesGranted: false, overlayGranted: false };
  try {
    const res = await plugin.requestAllStoragePermissions({ openAllFilesSettings });
    return {
      granted: Boolean(res?.granted),
      allFilesGranted: Boolean(res?.allFilesGranted),
      overlayGranted: Boolean(res?.overlayGranted),
    };
  } catch {
    return { granted: false, allFilesGranted: false, overlayGranted: false };
  }
}

export async function requestNativeOverlayPermission(): Promise<boolean> {
  const plugin = getNativeStoragePlugin();
  if (!plugin?.requestOverlayPermission) return false;
  try {
    const res = await plugin.requestOverlayPermission();
    return Boolean(res?.overlayGranted);
  } catch {
    return false;
  }
}

async function probeWeb4kCapabilities(): Promise<{
  webMediaCapabilities4k: boolean;
  gpuCompositing: boolean;
}> {
  let gpuCompositing = false;
  if (typeof document !== 'undefined') {
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      gpuCompositing = Boolean(gl);
    } catch {
      gpuCompositing = false;
    }
  }

  let webMediaCapabilities4k = false;
  if (typeof navigator !== 'undefined' && navigator.mediaCapabilities?.decodingInfo) {
    const probes = [
      'video/mp4; codecs="hvc1.1.6.L153.B0"',
      'video/mp4; codecs="avc1.640033"',
      'video/webm; codecs="vp09.00.51.08"',
      'video/mp4; codecs="av01.0.12M.08"',
      'video/webm; codecs="vp8"',
    ];
    for (const contentType of probes) {
      try {
        const info = await navigator.mediaCapabilities.decodingInfo({
          type: 'file',
          video: {
            contentType,
            width: 3840,
            height: 2160,
            bitrate: 25_000_000,
            framerate: 60,
          },
        });
        if (info.supported && (info.powerEfficient || info.smooth)) {
          webMediaCapabilities4k = true;
          break;
        }
      } catch {
        // Ignore unsupported codec query
      }
    }
  }

  return { webMediaCapabilities4k, gpuCompositing };
}

/**
 * Checks and requests hardware acceleration for video surfaces on both native Android
 * (Window FLAG_HARDWARE_ACCELERATED + WebView LAYER_TYPE_HARDWARE + MediaCodecList 4K check)
 * and Web/PWA runtimes (WebGL GPU compositing + MediaCapabilities 4K probe).
 */
export async function requestVideoHardwareAcceleration(options?: {
  keepScreenOn?: boolean;
  preferHighRes?: boolean;
}): Promise<HardwareAccelerationStatus> {
  const keepScreenOn = Boolean(options?.keepScreenOn);
  const preferHighRes = options?.preferHighRes ?? true;
  const plugin = getNativeStoragePlugin();

  const webProbe = await probeWeb4kCapabilities();

  if (plugin?.requestHardwareAcceleration) {
    try {
      const nativeRes = await plugin.requestHardwareAcceleration({
        keepScreenOn,
        preferHighRes,
      });
      const decoders4K = Array.isArray(nativeRes?.decoders4K)
        ? nativeRes.decoders4K.filter((d): d is string => typeof d === 'string' && d.length > 0)
        : [];
      const windowHw = Boolean(nativeRes?.windowHardwareAccelerated);
      const webViewHw = Boolean(nativeRes?.webViewHardwareAccelerated);
      const layerHw = Boolean(nativeRes?.layerTypeHardware);
      const hardwareAccelerated = windowHw || webViewHw || layerHw || webProbe.gpuCompositing;
      return {
        requested: Boolean(nativeRes?.requested ?? true),
        hardwareAccelerated,
        windowHardwareAccelerated: windowHw,
        webViewHardwareAccelerated: webViewHw,
        layerTypeHardware: layerHw,
        keepScreenOnApplied: Boolean(nativeRes?.keepScreenOnApplied),
        supports4kHardwareDecoding:
          Boolean(nativeRes?.supports4kHardwareDecoding) || webProbe.webMediaCapabilities4k,
        decoders4K,
        preferredDecoder:
          typeof nativeRes?.preferredDecoder === 'string' ? nativeRes.preferredDecoder : decoders4K[0] || '',
        webMediaCapabilities4k: webProbe.webMediaCapabilities4k,
      };
    } catch {
      // Fall through to web check
    }
  }

  return {
    requested: true,
    hardwareAccelerated: webProbe.gpuCompositing || webProbe.webMediaCapabilities4k,
    windowHardwareAccelerated: false,
    webViewHardwareAccelerated: webProbe.gpuCompositing,
    layerTypeHardware: webProbe.gpuCompositing,
    keepScreenOnApplied: false,
    supports4kHardwareDecoding: webProbe.webMediaCapabilities4k,
    decoders4K: [],
    preferredDecoder: '',
    webMediaCapabilities4k: webProbe.webMediaCapabilities4k,
  };
}

export async function getNativeAudioMetadata(
  absolutePath: string
): Promise<NativeAudioMetadata | null> {
  const plugin = getNativeStoragePlugin();
  if (!plugin?.getAudioMetadata || !absolutePath) return null;
  try {
    return await plugin.getAudioMetadata({ absolutePath });
  } catch {
    return null;
  }
}

export async function getNativeVideoMetadata(
  absolutePath: string,
  options?: { skipThumbnail?: boolean }
): Promise<NativeVideoMetadata | null> {
  const plugin = getNativeStoragePlugin();
  if (!plugin?.getVideoMetadata || !absolutePath) return null;
  try {
    return await plugin.getVideoMetadata({
      absolutePath,
      skipThumbnail: Boolean(options?.skipThumbnail),
    });
  } catch {
    return null;
  }
}

export async function dataUrlToBlob(dataUrl: string): Promise<Blob | undefined> {
  try {
    if (typeof dataUrl === 'string' && dataUrl.startsWith('data:')) {
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx > 5) {
        const header = dataUrl.slice(5, commaIdx);
        const body = dataUrl.slice(commaIdx + 1);
        const mime = header.split(';')[0] || 'image/jpeg';
        if (header.includes(';base64')) {
          const bin = atob(body);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) {
            bytes[i] = bin.charCodeAt(i);
          }
          return new Blob([bytes], { type: mime });
        }
      }
    }
    const res = await fetch(dataUrl);
    if (!res.ok) return undefined;
    return await res.blob();
  } catch {
    return undefined;
  }
}

export async function scanNativeInternalStorage(options?: {
  includeVideos?: boolean;
}): Promise<{
  entries: DeviceFileEntry[];
  folders: string[];
  rootName: string;
} | null> {
  const plugin = getNativeStoragePlugin();
  if (!plugin) return null;
  const includeVideos = Boolean(options?.includeVideos);
  try {
    const res = await plugin.scanInternalStorage({ includeVideos });
    const entries: DeviceFileEntry[] = res.files
      .map((f) => ({
        id: `native:${f.relativePath}`,
        name: f.name,
        relativePath: f.relativePath,
        folderPath: f.folderPath,
        size: f.size,
        lastModified: f.lastModified,
        mimeType: f.mimeType || '',
        category: categorizeFile(f.name, f.mimeType || ''),
        extension: getExtension(f.name),
        nativePath: f.absolutePath,
        nativeUrl: Capacitor.convertFileSrc(f.absolutePath),
        videoWidth: typeof f.videoWidth === 'number' && f.videoWidth > 0 ? f.videoWidth : undefined,
        videoHeight: typeof f.videoHeight === 'number' && f.videoHeight > 0 ? f.videoHeight : undefined,
        durationSec: typeof f.durationSec === 'number' && f.durationSec > 0 ? f.durationSec : undefined,
        is4k: typeof f.is4k === 'boolean' ? f.is4k : undefined,
      }))
      .filter((e) => includeVideos || e.category !== 'video')
      .sort((a, b) => {
        const fCmp = compareFolderPaths(a.folderPath, b.folderPath);
        if (fCmp !== 0) return fCmp;
        return compareNatural(a.name, b.name);
      });
    const folders = Array.from(new Set(res.folders || [])).sort(compareFolderPaths);
    return {
      entries,
      folders,
      rootName: res.rootName || 'Internal Storage',
    };
  } catch {
    return null;
  }
}

export async function deleteNativeFile(absolutePath: string): Promise<boolean> {
  const plugin = getNativeStoragePlugin();
  if (!plugin) return false;
  try {
    const res = await plugin.deleteFileAtPath({ absolutePath });
    return Boolean(res?.deleted);
  } catch {
    return false;
  }
}

export async function renameNativeFile(absolutePath: string, newName: string): Promise<boolean> {
  const plugin = getNativeStoragePlugin();
  if (!plugin) return false;
  try {
    const res = await plugin.renameFileAtPath({ absolutePath, newName });
    return Boolean(res?.renamed);
  } catch {
    return false;
  }
}

export async function createNativeFolder(
  parentRelativePath: string,
  folderName: string
): Promise<boolean> {
  const plugin = getNativeStoragePlugin();
  if (!plugin) return false;
  try {
    const res = await plugin.createFolderAtPath({ parentRelativePath, folderName });
    return Boolean(res?.created);
  } catch {
    return false;
  }
}

export async function saveNativeDownloadFile(
  fileName: string,
  content: string,
  mimeType = 'application/json'
): Promise<{ saved: boolean; location?: string }> {
  const plugin = getNativeStoragePlugin();
  if (!plugin?.saveTextFileToDownloads) return { saved: false };
  try {
    const res = await plugin.saveTextFileToDownloads({ fileName, content, mimeType });
    return {
      saved: Boolean(res?.saved),
      location: res?.location,
    };
  } catch {
    return { saved: false };
  }
}

export async function openNativeVideoExternal(absolutePath: string): Promise<boolean> {
  const plugin = getNativeStoragePlugin();
  if (!plugin?.openVideoExternal || !absolutePath) return false;
  try {
    const res = await plugin.openVideoExternal({ absolutePath });
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const sub = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

/**
 * Writes updated audio bytes directly to Android internal storage while preserving
 * the song file's exact original lastModified timestamp.
 */
export async function writeNativeAudioFilePreservingDate(
  absolutePath: string,
  bytes: Uint8Array,
  preserveLastModifiedMs?: number
): Promise<{ written: boolean; size?: number; lastModified?: number }> {
  const plugin = getNativeStoragePlugin();
  if (
    !plugin?.beginNativeFileWrite ||
    !plugin?.appendNativeFileChunk ||
    !plugin?.commitNativeFileWritePreservingDate ||
    !absolutePath ||
    bytes.byteLength === 0
  ) {
    return { written: false };
  }

  let sessionId = '';
  try {
    const start = await plugin.beginNativeFileWrite();
    if (!start?.sessionId) return { written: false };
    sessionId = start.sessionId;

    // 1.5 MB binary chunks (multiple of 3 bytes for clean base64 encoding)
    const CHUNK_BYTES = 1572864;
    for (let offset = 0; offset < bytes.byteLength; offset += CHUNK_BYTES) {
      const slice = bytes.subarray(offset, Math.min(offset + CHUNK_BYTES, bytes.byteLength));
      const res = await plugin.appendNativeFileChunk({
        sessionId,
        base64Chunk: uint8ToBase64(slice),
      });
      if (!res?.ok) {
        await plugin.cancelNativeFileWrite?.({ sessionId }).catch(() => {});
        return { written: false };
      }
    }

    const commit = await plugin.commitNativeFileWritePreservingDate({
      sessionId,
      absolutePath,
      preserveLastModifiedMs:
        preserveLastModifiedMs && preserveLastModifiedMs > 0 ? preserveLastModifiedMs : 0,
    });
    sessionId = '';
    return {
      written: Boolean(commit?.written),
      size: typeof commit?.size === 'number' ? commit.size : undefined,
      lastModified: typeof commit?.lastModified === 'number' ? commit.lastModified : undefined,
    };
  } catch {
    if (sessionId) {
      await plugin.cancelNativeFileWrite?.({ sessionId }).catch(() => {});
    }
    return { written: false };
  }
}

