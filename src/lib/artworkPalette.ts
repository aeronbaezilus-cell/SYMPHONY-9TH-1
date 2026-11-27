export interface ArtworkPalette {
  bg: string;
  bgSecondary: string;
  miniBg: string;
  isLight: boolean;
  text: string;
  mutedText: string;
  subtleBorder: string;
  trackBg: string;
  trackFill: string;
  pillBg: string;
}

export const DEFAULT_ARTWORK_PALETTE: ArtworkPalette = {
  bg: '#16161b',
  bgSecondary: '#0d0d11',
  miniBg: '#23232b',
  isLight: false,
  text: '#ffffff',
  mutedText: 'rgba(255, 255, 255, 0.72)',
  subtleBorder: 'rgba(255, 255, 255, 0.14)',
  trackBg: 'rgba(255, 255, 255, 0.2)',
  trackFill: '#ffffff',
  pillBg: 'rgba(255, 255, 255, 0.12)',
};

const paletteCache = new Map<string, ArtworkPalette>();

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function buildPaletteFromRgb(r: number, g: number, b: number): ArtworkPalette {
  // Compute perceived luminance
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

  // Slightly soften extremes so sheet stays comfortable to read
  let base: [number, number, number] = [r, g, b];
  if (lum > 0.88) {
    base = mixRgb(base, [205, 218, 228], 0.35);
  } else if (lum < 0.12) {
    base = mixRgb(base, [32, 34, 42], 0.45);
  }

  const finalLum = (0.299 * base[0] + 0.587 * base[1] + 0.114 * base[2]) / 255;
  const isLight = finalLum > 0.56;

  const secondary = isLight
    ? mixRgb(base, [255, 255, 255], 0.14)
    : mixRgb(base, [0, 0, 0], 0.24);
  const mini = isLight
    ? mixRgb(base, [235, 242, 248], 0.12)
    : mixRgb(base, [18, 18, 24], 0.16);

  return {
    bg: rgbToHex(base[0], base[1], base[2]),
    bgSecondary: rgbToHex(secondary[0], secondary[1], secondary[2]),
    miniBg: rgbToHex(mini[0], mini[1], mini[2]),
    isLight,
    text: isLight ? '#121318' : '#ffffff',
    mutedText: isLight ? 'rgba(18, 19, 24, 0.7)' : 'rgba(255, 255, 255, 0.74)',
    subtleBorder: isLight ? 'rgba(18, 19, 24, 0.14)' : 'rgba(255, 255, 255, 0.16)',
    trackBg: isLight ? 'rgba(18, 19, 24, 0.18)' : 'rgba(255, 255, 255, 0.24)',
    trackFill: isLight ? '#121318' : '#ffffff',
    pillBg: isLight ? 'rgba(18, 19, 24, 0.08)' : 'rgba(255, 255, 255, 0.12)',
  };
}

export async function extractArtworkPalette(coverUrl?: string): Promise<ArtworkPalette> {
  if (!coverUrl) return DEFAULT_ARTWORK_PALETTE;
  const cached = paletteCache.get(coverUrl);
  if (cached) return cached;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = coverUrl;
    });

    const size = 24;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return DEFAULT_ARTWORK_PALETTE;

    ctx.drawImage(img, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;

    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let weightSum = 0;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = data[i + 3];
      if (a < 128) continue;

      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const sat = max === 0 ? 0 : (max - min) / max;
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

      // Prefer rich mid-tone colors over pure black/white corners
      let w = 1 + sat * 1.8;
      if (lum < 0.07 || lum > 0.94) w *= 0.35;

      sumR += r * w;
      sumG += g * w;
      sumB += b * w;
      weightSum += w;
    }

    if (weightSum <= 0) return DEFAULT_ARTWORK_PALETTE;
    const palette = buildPaletteFromRgb(
      sumR / weightSum,
      sumG / weightSum,
      sumB / weightSum
    );
    paletteCache.set(coverUrl, palette);
    return palette;
  } catch {
    return DEFAULT_ARTWORK_PALETTE;
  }
}
