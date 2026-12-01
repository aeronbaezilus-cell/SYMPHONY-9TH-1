// Unified Android Media Notification + Lock Screen Artwork Manager
// Bridges standard Web MediaSession API (for Android Chrome / PWA Lock Screen & Notification)
// AND native Capacitor Android MediaNotificationPlugin (for full-screen lock screen art in APK).

export interface NativeMediaControllerStatus {
  controllerConfigured: boolean;
  preferHardwareDecoder: boolean;
  decoderMode: 'HW' | 'HW+' | 'SW';
  supports4kHardwareDecoding: boolean;
  preferred4kDecoder: string;
  decoders4K: string[];
}

interface NativeMediaPlugin {
  updateMedia: (options: {
    title: string;
    artist: string;
    album: string;
    isPlaying: boolean;
    isFavorite?: boolean;
    durationMs: number;
    positionMs: number;
    playbackRate?: number;
    artworkBase64?: string;
    preferHardwareDecoder?: boolean;
    isVideo?: boolean;
  }) => Promise<void>;
  configureMediaController?: (options: {
    preferHardwareDecoder: boolean;
    decoderMode: 'HW' | 'HW+' | 'SW';
    isVideo?: boolean;
    is4k?: boolean;
    videoWidth?: number;
    videoHeight?: number;
    title?: string;
  }) => Promise<Partial<NativeMediaControllerStatus>>;
  updatePosition?: (options: {
    isPlaying: boolean;
    durationMs: number;
    positionMs: number;
    playbackRate?: number;
  }) => Promise<void>;
  setAudioFocusConfig?: (options: { level: number; isPlaying: boolean }) => Promise<{
    level: number;
    hasFocus: boolean;
  }>;
  getSystemVolume?: () => Promise<{
    volume: number;
    maxVolume: number;
    ratio: number;
    isMuted: boolean;
  }>;
  openSystemEqualizer?: () => Promise<{ opened: boolean }>;
  setFloatingOverlay?: (options: { enabled: boolean }) => Promise<void>;
  clearMedia: () => Promise<void>;
  addListener?: (
    eventName: 'mediaAction' | 'systemVolume',
    listener: (data: {
      action?: string;
      positionMs?: number;
      volume?: number;
      maxVolume?: number;
      ratio?: number;
      isMuted?: boolean;
    }) => void
  ) => Promise<{ remove: () => Promise<void> }> | { remove: () => Promise<void> };
}

function getNativeMediaPlugin(): NativeMediaPlugin | null {
  if (typeof window === 'undefined') return null;
  const cap = (
    window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: { MediaNotification?: NativeMediaPlugin };
      };
    }
  ).Capacitor;
  if (!cap?.Plugins?.MediaNotification) return null;
  if (typeof cap.isNativePlatform === 'function' && !cap.isNativePlatform()) return null;
  return cap.Plugins.MediaNotification;
}

const cachedArtworkDataUrl = new WeakMap<Blob, string>();
let fallbackArtworkDataUrlCache: string | null = null;

/**
 * Generates a crisp dark Symphony No. 9 square album badge when a track has no embedded/folder art,
 * preventing Android SystemUI from falling back to a blank cream square.
 */
export function getFallbackLockScreenArtworkDataUrl(): string | null {
  if (fallbackArtworkDataUrlCache) return fallbackArtworkDataUrlCache;
  if (typeof document === 'undefined') return null;
  try {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#1f1932');
    grad.addColorStop(0.55, '#111827');
    grad.addColorStop(1, '#09090b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const glow = ctx.createRadialGradient(
      size * 0.5,
      size * 0.5,
      size * 0.05,
      size * 0.5,
      size * 0.5,
      size * 0.44
    );
    glow.addColorStop(0, 'rgba(249, 115, 22, 0.28)');
    glow.addColorStop(1, 'rgba(249, 115, 22, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, size, size);

    // Draw clean music note glyph in warm amber
    ctx.fillStyle = '#fde68a';
    ctx.strokeStyle = '#fde68a';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.beginPath();
    ctx.ellipse(214, 338, 38, 28, -0.35, 0, Math.PI * 2);
    ctx.fill();

    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.moveTo(242, 330);
    ctx.lineTo(242, 162);
    ctx.lineTo(324, 146);
    ctx.lineTo(324, 186);
    ctx.lineTo(242, 202);
    ctx.stroke();

    fallbackArtworkDataUrlCache = canvas.toDataURL('image/png');
    return fallbackArtworkDataUrlCache;
  } catch {
    return null;
  }
}

export function getCachedLockScreenArtworkDataUrl(blob?: Blob | null): string | null {
  if (!blob) return null;
  return cachedArtworkDataUrl.get(blob) || null;
}

/**
 * Converts a cover Blob into a compact, fast square JPEG Data URL (`384x384`) so
 * Android SystemUI (Lock Screen & Media Notification) receives artwork in <10ms
 * without Binder IPC stalls.
 */
export async function blobToLockScreenDataUrl(blob: Blob): Promise<string | null> {
  const existing = cachedArtworkDataUrl.get(blob);
  if (existing) return existing;

  try {
    const objUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode cover art'));
        el.src = objUrl;
      });

      const targetSize = 720;
      const canvas = document.createElement('canvas');
      canvas.width = targetSize;
      canvas.height = targetSize;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      // Center-crop square cover so lock-screen wallpaper fills edge-to-edge cleanly
      const scale = Math.max(targetSize / img.naturalWidth, targetSize / img.naturalHeight);
      const drawW = img.naturalWidth * scale;
      const drawH = img.naturalHeight * scale;
      const dx = (targetSize - drawW) / 2;
      const dy = (targetSize - drawH) / 2;

      ctx.fillStyle = '#09090b';
      ctx.fillRect(0, 0, targetSize, targetSize);
      ctx.drawImage(img, dx, dy, drawW, drawH);

      const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
      cachedArtworkDataUrl.set(blob, dataUrl);
      return dataUrl;
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  } catch {
    return null;
  }
}

export async function syncAndroidMediaNotification(params: {
  title: string;
  artist: string;
  album: string;
  isPlaying: boolean;
  isFavorite?: boolean;
  durationSec: number;
  positionSec: number;
  playbackRate?: number;
  artworkDataUrl?: string | null;
}) {
  const {
    title,
    artist,
    album,
    isPlaying,
    isFavorite = false,
    durationSec,
    positionSec,
    playbackRate = 1,
    artworkDataUrl,
  } = params;

  const resolvedArtist = artist && artist.trim() ? artist : '<unknown>';
  const resolvedArtwork = artworkDataUrl || getFallbackLockScreenArtworkDataUrl();

  if ('mediaSession' in navigator) {
    const artworkList: MediaImage[] = resolvedArtwork
      ? [
          {
            src: resolvedArtwork,
            sizes: '512x512',
            type: resolvedArtwork.startsWith('data:image/png') ? 'image/png' : 'image/jpeg',
          },
        ]
      : [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
        ];

    navigator.mediaSession.metadata = new MediaMetadata({
      title,
      artist: resolvedArtist,
      album: album || 'Symphony No. 9',
      artwork: artworkList,
    });
    navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';

    if (
      typeof navigator.mediaSession.setPositionState === 'function' &&
      Number.isFinite(durationSec) &&
      durationSec > 0
    ) {
      try {
        navigator.mediaSession.setPositionState({
          duration: durationSec,
          playbackRate: isPlaying ? (playbackRate > 0 ? playbackRate : 1) : 0,
          position: Math.max(0, Math.min(durationSec, Number.isFinite(positionSec) ? positionSec : 0)),
        });
      } catch {
        // ignore invalid position edge cases
      }
    }
  }

  const nativePlugin = getNativeMediaPlugin();
  if (nativePlugin) {
    try {
      await nativePlugin.updateMedia({
        title,
        artist: resolvedArtist,
        album: album || 'Symphony No. 9',
        isPlaying,
        isFavorite,
        durationMs: Math.max(0, Math.round((Number.isFinite(durationSec) ? durationSec : 0) * 1000)),
        positionMs: Math.max(0, Math.round((Number.isFinite(positionSec) ? positionSec : 0) * 1000)),
        playbackRate: playbackRate > 0 ? playbackRate : 1,
        artworkBase64: artworkDataUrl || undefined,
        preferHardwareDecoder: true,
        isVideo: false,
      });
    } catch {
      // ignore if native service isn't ready
    }
  }
}

export async function configureNativeMediaController(options: {
  preferHardwareDecoder: boolean;
  decoderMode: 'HW' | 'HW+' | 'SW';
  isVideo?: boolean;
  is4k?: boolean;
  videoWidth?: number;
  videoHeight?: number;
  title?: string;
}): Promise<NativeMediaControllerStatus> {
  const nativePlugin = getNativeMediaPlugin();
  if (!nativePlugin?.configureMediaController) {
    return {
      controllerConfigured: false,
      preferHardwareDecoder: options.preferHardwareDecoder,
      decoderMode: options.decoderMode,
      supports4kHardwareDecoding: false,
      preferred4kDecoder: '',
      decoders4K: [],
    };
  }
  try {
    const res = await nativePlugin.configureMediaController({
      preferHardwareDecoder: options.preferHardwareDecoder,
      decoderMode: options.decoderMode,
      isVideo: Boolean(options.isVideo),
      is4k: Boolean(options.is4k),
      videoWidth: options.videoWidth || 0,
      videoHeight: options.videoHeight || 0,
      title: options.title || '',
    });
    const decoders4K = Array.isArray(res?.decoders4K)
      ? res.decoders4K.filter((d): d is string => typeof d === 'string' && d.length > 0)
      : [];
    return {
      controllerConfigured: Boolean(res?.controllerConfigured ?? true),
      preferHardwareDecoder: Boolean(res?.preferHardwareDecoder ?? options.preferHardwareDecoder),
      decoderMode: (res?.decoderMode as 'HW' | 'HW+' | 'SW') || options.decoderMode,
      supports4kHardwareDecoding: Boolean(res?.supports4kHardwareDecoding),
      preferred4kDecoder:
        typeof res?.preferred4kDecoder === 'string' ? res.preferred4kDecoder : decoders4K[0] || '',
      decoders4K,
    };
  } catch {
    return {
      controllerConfigured: false,
      preferHardwareDecoder: options.preferHardwareDecoder,
      decoderMode: options.decoderMode,
      supports4kHardwareDecoding: false,
      preferred4kDecoder: '',
      decoders4K: [],
    };
  }
}

export function updateAndroidMediaPosition(
  durationSec: number,
  positionSec: number,
  isPlaying: boolean,
  playbackRate = 1
) {
  const safeDur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  const safePos =
    safeDur > 0
      ? Math.max(0, Math.min(safeDur, Number.isFinite(positionSec) ? positionSec : 0))
      : Math.max(0, Number.isFinite(positionSec) ? positionSec : 0);

  if ('mediaSession' in navigator && typeof navigator.mediaSession.setPositionState === 'function') {
    if (safeDur > 0) {
      try {
        navigator.mediaSession.setPositionState({
          duration: safeDur,
          playbackRate: isPlaying ? (playbackRate > 0 ? playbackRate : 1) : 0,
          position: safePos,
        });
      } catch {
        // ignore
      }
    }
  }

  const nativePlugin = getNativeMediaPlugin();
  if (nativePlugin?.updatePosition) {
    void nativePlugin
      .updatePosition({
        isPlaying,
        durationMs: Math.round(safeDur * 1000),
        positionMs: Math.round(safePos * 1000),
        playbackRate: playbackRate > 0 ? playbackRate : 1,
      })
      .catch(() => {
        // ignore
      });
  }
}

export async function setNativeFloatingOverlay(enabled: boolean) {
  const nativePlugin = getNativeMediaPlugin();
  if (!nativePlugin?.setFloatingOverlay) return;
  try {
    await nativePlugin.setFloatingOverlay({ enabled });
  } catch {
    // ignore
  }
}

export async function clearAndroidMediaNotification() {
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = null;
    navigator.mediaSession.playbackState = 'none';
  }
  const nativePlugin = getNativeMediaPlugin();
  if (nativePlugin) {
    try {
      await nativePlugin.clearMedia();
    } catch {
      // ignore
    }
  }
}

export async function setNativeAudioFocusConfig(level: number, isPlaying: boolean) {
  const nativePlugin = getNativeMediaPlugin();
  if (!nativePlugin?.setAudioFocusConfig) return;
  try {
    await nativePlugin.setAudioFocusConfig({ level, isPlaying });
  } catch {
    // ignore
  }
}

export async function getNativeSystemVolume(): Promise<{
  available: boolean;
  isMuted: boolean;
  ratio: number;
}> {
  const nativePlugin = getNativeMediaPlugin();
  if (!nativePlugin?.getSystemVolume) {
    return { available: false, isMuted: false, ratio: 1 };
  }
  try {
    const res = await nativePlugin.getSystemVolume();
    return {
      available: true,
      isMuted: Boolean(res?.isMuted),
      ratio: typeof res?.ratio === 'number' ? res.ratio : 1,
    };
  } catch {
    return { available: false, isMuted: false, ratio: 1 };
  }
}

export async function openNativeSystemEqualizer(): Promise<boolean> {
  const nativePlugin = getNativeMediaPlugin();
  if (!nativePlugin?.openSystemEqualizer) return false;
  try {
    const res = await nativePlugin.openSystemEqualizer();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export function subscribeNativeSystemVolume(
  onVolumeChange: (info: { isMuted: boolean; ratio: number }) => void
): () => void {
  const nativePlugin = getNativeMediaPlugin();
  if (!nativePlugin?.addListener) return () => {};
  let handle: { remove?: () => Promise<void> | void } | null = null;
  let active = true;

  try {
    const maybePromise = nativePlugin.addListener('systemVolume', (evt) => {
      if (!active) return;
      onVolumeChange({
        isMuted: Boolean(evt.isMuted),
        ratio: typeof evt.ratio === 'number' ? evt.ratio : 1,
      });
    });
    void Promise.resolve(maybePromise)
      .then((h) => {
        if (!active) {
          void h?.remove?.();
        } else {
          handle = h || null;
        }
      })
      .catch(() => {});
  } catch {
    // ignore
  }

  return () => {
    active = false;
    try {
      void handle?.remove?.();
    } catch {
      // ignore
    }
  };
}

export function subscribeNativeMediaActions(handlers: {
  onPlay: () => void;
  onPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onFavorite?: () => void;
  onSeekTo: (positionSec: number) => void;
  onStop: () => void;
  onFocusPause?: () => void;
  onFocusRegain?: () => void;
  onFocusDuck?: (ducked: boolean) => void;
}): () => void {
  const nativePlugin = getNativeMediaPlugin();
  if (!nativePlugin?.addListener) return () => {};

  let handle: { remove?: () => Promise<void> | void } | null = null;
  let active = true;

  try {
    const maybePromise = nativePlugin.addListener('mediaAction', (evt) => {
      if (!active) return;
      switch (evt.action) {
        case 'play':
          handlers.onPlay();
          break;
        case 'pause':
          handlers.onPause();
          break;
        case 'previous':
          handlers.onPrev();
          break;
        case 'next':
          handlers.onNext();
          break;
        case 'favorite':
          handlers.onFavorite?.();
          break;
        case 'seekto':
          if (typeof evt.positionMs === 'number') {
            handlers.onSeekTo(evt.positionMs / 1000);
          }
          break;
        case 'stop':
          handlers.onStop();
          break;
        case 'focus_pause':
          handlers.onFocusPause?.();
          break;
        case 'focus_regain':
          handlers.onFocusRegain?.();
          break;
        case 'focus_duck':
          handlers.onFocusDuck?.(true);
          break;
        case 'focus_unduck':
          handlers.onFocusDuck?.(false);
          break;
      }
    });

    void Promise.resolve(maybePromise)
      .then((h) => {
        if (!active) {
          void h?.remove?.();
        } else {
          handle = h || null;
        }
      })
      .catch(() => {
        // ignore unsupported listener registration
      });
  } catch {
    // ignore if native listener bridge isn't ready
  }

  return () => {
    active = false;
    try {
      void handle?.remove?.();
    } catch {
      // ignore cleanup error
    }
  };
}
