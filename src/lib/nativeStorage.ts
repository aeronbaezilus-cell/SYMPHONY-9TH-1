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

interface InternalStoragePluginInterface {
  checkPermissions: () => Promise<{ granted: boolean; allFilesGranted: boolean }>;
  requestAllStoragePermissions: (options?: { openAllFilesSettings?: boolean }) => Promise<{
    granted: boolean;
    allFilesGranted: boolean;
  }>;
  scanInternalStorage: () => Promise<{
    files: NativeScannedFile[];
    folders: string[];
    rootName: string;
  }>;
  deleteFileAtPath: (options: { absolutePath: string }) => Promise<{ deleted: boolean }>;
  renameFileAtPath: (options: {
    absolutePath: string;
    newName: string;
  }) => Promise<{ renamed: boolean; newPath?: string }>;
  createFolderAtPath: (options: {
    parentRelativePath: string;
    folderName: string;
  }) => Promise<{ created: boolean }>;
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

export async function checkNativeStoragePermissions(): Promise<{
  granted: boolean;
  allFilesGranted: boolean;
}> {
  const plugin = getNativeStoragePlugin();
  if (!plugin) return { granted: false, allFilesGranted: false };
  try {
    return await plugin.checkPermissions();
  } catch {
    return { granted: false, allFilesGranted: false };
  }
}

export async function requestNativeStorageAccess(
  openAllFilesSettings = true
): Promise<{ granted: boolean; allFilesGranted: boolean }> {
  const plugin = getNativeStoragePlugin();
  if (!plugin) return { granted: false, allFilesGranted: false };
  try {
    return await plugin.requestAllStoragePermissions({ openAllFilesSettings });
  } catch {
    return { granted: false, allFilesGranted: false };
  }
}

export async function scanNativeInternalStorage(): Promise<{
  entries: DeviceFileEntry[];
  folders: string[];
  rootName: string;
} | null> {
  const plugin = getNativeStoragePlugin();
  if (!plugin) return null;
  try {
    const res = await plugin.scanInternalStorage();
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
