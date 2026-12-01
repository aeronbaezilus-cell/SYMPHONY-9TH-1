export interface LyricLine {
  timeSec: number | null;
  text: string;
}

export interface ParsedLyrics {
  hasTimestamps: boolean;
  lines: LyricLine[];
  rawText: string;
}

const TIMESTAMP_TAG_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const OFFSET_TAG_RE = /^\[offset:\s*([+-]?\d+)\s*\]$/i;
const META_TAG_RE = /^\[(ti|ar|al|au|by|re|ve|length):.*\]$/i;

export function parseLyricsText(raw?: string): ParsedLyrics {
  const cleaned = (raw || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!cleaned) {
    return { hasTimestamps: false, lines: [], rawText: '' };
  }

  let offsetSec = 0;
  const timedLines: LyricLine[] = [];
  const rawLines = cleaned.split('\n');

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (timedLines.length > 0) {
        timedLines.push({ timeSec: null, text: '' });
      }
      continue;
    }

    const offsetMatch = trimmed.match(OFFSET_TAG_RE);
    if (offsetMatch) {
      offsetSec = (parseInt(offsetMatch[1], 10) || 0) / 1000;
      continue;
    }

    if (META_TAG_RE.test(trimmed)) {
      continue;
    }

    TIMESTAMP_TAG_RE.lastIndex = 0;
    const matches: number[] = [];
    let match: RegExpExecArray | null;
    while ((match = TIMESTAMP_TAG_RE.exec(trimmed)) !== null) {
      const mins = parseInt(match[1], 10) || 0;
      const secs = parseInt(match[2], 10) || 0;
      const fracStr = match[3] || '';
      const frac =
        fracStr.length === 3
          ? parseInt(fracStr, 10) / 1000
          : fracStr.length === 2
            ? parseInt(fracStr, 10) / 100
            : fracStr.length === 1
              ? parseInt(fracStr, 10) / 10
              : 0;
      matches.push(Math.max(0, mins * 60 + secs + frac + offsetSec));
    }

    const lyricBody = trimmed.replace(TIMESTAMP_TAG_RE, '').trim();
    if (matches.length > 0) {
      for (const ts of matches) {
        timedLines.push({ timeSec: ts, text: lyricBody || '♪' });
      }
    } else {
      timedLines.push({ timeSec: null, text: trimmed });
    }
  }

  const timedCount = timedLines.filter((l) => l.timeSec !== null).length;
  if (timedCount > 0) {
    const onlyTimed = timedLines
      .filter((l) => l.timeSec !== null)
      .sort((a, b) => (a.timeSec ?? 0) - (b.timeSec ?? 0));
    return {
      hasTimestamps: true,
      lines: onlyTimed,
      rawText: cleaned,
    };
  }

  return {
    hasTimestamps: false,
    lines: rawLines.map((text) => ({ timeSec: null, text })),
    rawText: cleaned,
  };
}

export function findActiveLyricIndex(lines: LyricLine[], currentTimeSec: number): number {
  let active = -1;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].timeSec;
    if (t !== null && currentTimeSec + 0.15 >= t) {
      active = i;
    }
  }
  return active;
}
