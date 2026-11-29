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
  artworkDataUrl?: string;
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
  getAudioMetadata?: (options: { absolutePath: string }) => Promise<NativeAudioMetadata>;
  getVideoMetadata?: (options: { absolutePath: string }) => Promise<NativeVideoMetadata>;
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
  absolutePath: string
): Promise<NativeVideoMetadata | null> {
  const plugin = getNativeStoragePlugin();
  if (!plugin?.getVideoMetadata || !absolutePath) return null;
  try {
    return await plugin.getVideoMetadata({ absolutePath });
  } catch {
    return null;
  }
}

export async function dataUrlToBlob(dataUrl: string): Promise<Blob | undefined> {
  try {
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
