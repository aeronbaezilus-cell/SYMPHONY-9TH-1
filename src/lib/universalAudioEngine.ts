import { FFFSType } from '@ffmpeg/ffmpeg';
import type { FFmpeg } from '@ffmpeg/ffmpeg';
import decodeMod, { info as readTrackerModuleInfo } from '@audio/decode-mod';
import { Midi } from '@tonejs/midi';
import { DeviceFileEntry } from '../types';
import { getExtension, resolveEntryFile } from './fileSystem';
import {
  abortSharedFFmpegJob,
  enqueueSharedFFmpegJob,
  getCurrentFFmpegJobId,
  getNextFFmpegJobId,
  getSharedLoadedFFmpeg,
  hasActiveFFmpegWorkerLoadingOrRunning,
  terminateSharedFFmpegWorker,
} from './ffmpegShared';

export const UNIVERSAL_AUDIO_CODEC_FAMILIES = [
  {
    title: 'Standard & Streaming',
    codecs: ['MP3', 'AAC', 'Vorbis', 'Opus', 'WMA (1/2/3)'],
  },
  {
    title: 'Lossless',
    codecs: ['FLAC', 'ALAC (Apple Lossless)', 'WavPack', "Monkey's Audio (APE)", 'TrueAudio (TTA)'],
  },
  {
    title: 'Surround Sound & Cinema',
    codecs: ['AC-3 (Dolby Digital)', 'E-AC-3 (Dolby Digital Plus)', 'DTS', 'MLP / Dolby TrueHD'],
  },
  {
    title: 'Voice, Retro & Niche',
    codecs: ['AMR', 'Speex', 'ATRAC3', 'Musepack (MPC)', 'Creative Voice', 'MIDI', 'Tracker (.mod, .s3m, .it)'],
  },
];

const TRACKER_MODULE_EXTS = new Set([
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

const MIDI_EXTS = new Set(['mid', 'midi', 'kar', 'rmi']);

const UNIVERSAL_AUDIO_DECODE_FIRST_EXTS = new Set([
  // WMA & legacy
  'wma',
  'mp1',
  'mp2',
  // Lossless
  'alac',
  'caf',
  'wv',
  'wvc',
  'ape',
  'mac',
  'tta',
  'aiff',
  'aif',
  'aifc',
  // Surround & Cinema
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
  ...MIDI_EXTS,
  ...TRACKER_MODULE_EXTS,
]);

export function isTrackerModuleExtension(ext: string): boolean {
  return TRACKER_MODULE_EXTS.has(ext.toLowerCase());
}

export function isMidiExtension(ext: string): boolean {
  return MIDI_EXTS.has(ext.toLowerCase());
}

export function shouldPreferUniversalAudioDecode(entry: DeviceFileEntry): boolean {
  return UNIVERSAL_AUDIO_DECODE_FIRST_EXTS.has(getExtension(entry.name));
}

export interface UniversalAudioResult {
  blob: Blob;
  codecRaw: string;
  codecLabel: string;
  durationSec: number;
  title?: string;
  artist?: string;
  album?: string;
  genre?: string;
  year?: number;
}

export interface UniversalAudioProbeMeta {
  duration: number;
  title?: string;
  artist?: string;
  album?: string;
  genre?: string;
  year?: number;
  codecLabel?: string;
}

const AUDIO_CACHE_MAX_ENTRIES = 4;
const AUDIO_CACHE_MAX_BYTES = 220 * 1024 * 1024;
const decodedAudioCache = new Map<string, UniversalAudioResult>();

function audioCacheKey(entry: DeviceFileEntry): string {
  return `${entry.id}:${entry.size}:${entry.lastModified}`;
}

function putAudioCache(key: string, res: UniversalAudioResult) {
  if (res.blob.size > AUDIO_CACHE_MAX_BYTES) return;
  decodedAudioCache.delete(key);
  decodedAudioCache.set(key, res);

  let total = 0;
  for (const item of decodedAudioCache.values()) {
    total += item.blob.size;
  }
  while (
    (decodedAudioCache.size > AUDIO_CACHE_MAX_ENTRIES || total > AUDIO_CACHE_MAX_BYTES) &&
    decodedAudioCache.size > 1
  ) {
    const oldest = decodedAudioCache.keys().next().value;
    if (!oldest) break;
    const evicted = decodedAudioCache.get(oldest);
    if (evicted) total -= evicted.blob.size;
    decodedAudioCache.delete(oldest);
  }
}

export function getCachedUniversalAudio(entry: DeviceFileEntry): UniversalAudioResult | undefined {
  return decodedAudioCache.get(audioCacheKey(entry));
}

export function detectAudioCodecLabel(rawCodec: string, rawLine = ''): string {
  const c = rawCodec.toLowerCase().trim();
  const upper = rawLine.toUpperCase();

  if (c === 'mp3' || c === 'mp3float' || c === 'mp2' || c === 'mp1') return 'MP3 / MPEG Audio';
  if (c === 'aac' || c === 'aac_latm') return 'AAC';
  if (c === 'vorbis') return 'Ogg Vorbis';
  if (c === 'opus') return 'Opus';
  if (c === 'wmav1') return 'WMA 1 (WMA v7)';
  if (c === 'wmav2') return 'WMA 2 (WMA v8)';
  if (c === 'wmapro') return 'WMA Pro (WMA 3)';
  if (c === 'wmalossless') return 'WMA Lossless';

  if (c === 'flac') return 'FLAC Lossless';
  if (c === 'alac') return 'ALAC (Apple Lossless)';
  if (c === 'wavpack' || c === 'wv') return 'WavPack Lossless';
  if (c === 'ape') return "Monkey's Audio (APE)";
  if (c === 'tta') return 'TrueAudio (TTA)';

  if (c === 'ac3') return 'AC-3 (Dolby Digital)';
  if (c === 'eac3') return 'E-AC-3 (Dolby Digital Plus)';
  if (c === 'dca' || c === 'dts') {
    return upper.includes('DTS-HD') || upper.includes('XLL') ? 'DTS-HD' : 'DTS';
  }
  if (c === 'mlp') return 'MLP Lossless';
  if (c === 'truehd') return 'Dolby TrueHD';

  if (c === 'amr_nb' || c === 'amrnb' || c === 'amr_wb' || c === 'amrwb') return 'AMR';
  if (c === 'speex') return 'Speex';
  if (c === 'atrac1') return 'ATRAC1';
  if (c === 'atrac3') return 'ATRAC3';
  if (c === 'atrac3p' || c === 'atrac3plus') return 'ATRAC3+';
  if (c === 'atrac9') return 'ATRAC9';
  if (c === 'mpc7' || c === 'mpc8') return 'Musepack (MPC)';
  if (c === 'voc' || c.startsWith('adpcm_ct') || upper.includes('CREATIVE')) return 'Creative Voice';

  return c ? c.toUpperCase() : 'Universal Audio';
}

function encodeWavBlob(channelData: Float32Array[], sampleRate: number): Blob {
  const numChannels = Math.max(1, Math.min(2, channelData.length));
  const left = channelData[0];
  const right = numChannels > 1 ? channelData[1] : left;
  const numFrames = left.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM subchunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // 16-bit
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  if (numChannels === 1) {
    for (let i = 0; i < numFrames; i++) {
      const s = Math.max(-1, Math.min(1, left[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  } else {
    for (let i = 0; i < numFrames; i++) {
      const sl = Math.max(-1, Math.min(1, left[i]));
      const sr = Math.max(-1, Math.min(1, right[i]));
      view.setInt16(offset, sl < 0 ? sl * 0x8000 : sl * 0x7fff, true);
      view.setInt16(offset + 2, sr < 0 ? sr * 0x8000 : sr * 0x7fff, true);
      offset += 4;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function extractMidiBytes(raw: Uint8Array): Uint8Array {
  // Handle RIFF MIDI (.rmi) containers by locating the embedded 'MThd' header
  if (
    raw.length > 20 &&
    raw[0] === 0x52 &&
    raw[1] === 0x49 &&
    raw[2] === 0x46 &&
    raw[3] === 0x46
  ) {
    for (let i = 8; i < Math.min(raw.length - 8, 256); i++) {
      if (raw[i] === 0x4d && raw[i + 1] === 0x54 && raw[i + 2] === 0x68 && raw[i + 3] === 0x64) {
        return raw.subarray(i);
      }
    }
  }
  return raw;
}

function midiNoteToHz(note: number): number {
  return 440 * Math.pow(2, (note - 69) / 12);
}

function renderMidiToWav(midiBytes: Uint8Array): {
  blob: Blob;
  durationSec: number;
  title?: string;
} {
  const smfBytes = extractMidiBytes(midiBytes);
  const midi = new Midi(smfBytes);
  const sampleRate = 44100;
  const rawDur = Math.max(0.5, midi.duration || 1);
  const totalSec = Math.min(900, rawDur + 1.2); // cap safety at 15 min
  const totalSamples = Math.ceil(totalSec * sampleRate);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  const twoPi = Math.PI * 2;
  let noiseState = 0x13579bdf;
  const fastNoise = () => {
    noiseState = (noiseState * 1664525 + 1013904223) >>> 0;
    return (noiseState / 0xffffffff) * 2 - 1;
  };

  for (let tIdx = 0; tIdx < midi.tracks.length; tIdx++) {
    const track = midi.tracks[tIdx];
    const isPerc = Boolean(track.instrument?.percussion) || track.channel === 9;
    const prog = track.instrument?.number ?? 0;

    // Subtle stereo spread across tracks for lush soundstage
    const pan = isPerc ? 0 : ((tIdx % 5) - 2) * 0.14;
    const panL = Math.cos(((pan + 1) * Math.PI) / 4);
    const panR = Math.sin(((pan + 1) * Math.PI) / 4);

    for (const note of track.notes) {
      if (note.time >= totalSec) continue;
      const vel = Math.max(0.05, Math.min(1, note.velocity));

      if (isPerc) {
        const startSample = Math.max(0, Math.floor(note.time * sampleRate));
        const m = note.midi;
        const isKick = m === 35 || m === 36;
        const isSnare = m === 38 || m === 40 || m === 39;
        const isOpenHat = m === 46 || m === 49 || m === 51 || m === 55 || m === 57 || m === 59;
        const drumLen = isKick ? 0.24 : isSnare ? 0.18 : isOpenHat ? 0.35 : 0.08;
        const endSample = Math.min(totalSamples, startSample + Math.ceil(drumLen * sampleRate));
        const amp = vel * 0.22;

        let phase = 0;
        for (let i = startSample; i < endSample; i++) {
          const dt = (i - startSample) / sampleRate;
          let sample = 0;
          if (isKick) {
            const freq = 44 + 125 * Math.exp(-dt * 28);
            phase += (twoPi * freq) / sampleRate;
            sample = Math.sin(phase) * Math.exp(-dt * 12);
          } else if (isSnare) {
            const body = Math.sin(twoPi * 185 * dt) * Math.exp(-dt * 26);
            const snap = fastNoise() * Math.exp(-dt * 19);
            sample = body * 0.55 + snap * 0.65;
          } else if (isOpenHat) {
            sample = fastNoise() * Math.exp(-dt * 8.5) * 0.45;
          } else {
            sample = fastNoise() * Math.exp(-dt * 38) * 0.4;
          }
          const v = sample * amp;
          left[i] += v * 0.707;
          right[i] += v * 0.707;
        }
        continue;
      }

      const freq = midiNoteToHz(note.midi);
      const isBass = prog >= 32 && prog <= 39;
      const isOrganOrWind = (prog >= 16 && prog <= 23) || (prog >= 40 && prog <= 79);
      const isPad = prog >= 88 && prog <= 103;
      const isBell = prog >= 8 && prog <= 15;

      const noteDur = Math.max(0.06, Math.min(note.duration, 8));
      const releaseSec = isPad ? 0.35 : isOrganOrWind ? 0.14 : 0.18;
      const attackSec = isPad ? 0.09 : isOrganOrWind ? 0.03 : 0.006;
      const startSample = Math.max(0, Math.floor(note.time * sampleRate));
      const endSample = Math.min(
        totalSamples,
        startSample + Math.ceil((noteDur + releaseSec) * sampleRate)
      );

      const amp = vel * (isBass ? 0.22 : 0.14);
      const omega = (twoPi * freq) / sampleRate;
      const omega2 = omega * (isBell ? 2.756 : 2);
      const omega3 = omega * (isPad ? 1.004 : 3);
      const attackSamples = Math.max(1, Math.floor(attackSec * sampleRate));
      const holdSamples = Math.floor(noteDur * sampleRate);

      for (let i = startSample; i < endSample; i++) {
        const relIdx = i - startSample;
        let env = 1;
        if (relIdx < attackSamples) {
          env = relIdx / attackSamples;
        } else if (relIdx < holdSamples) {
          const dt = (relIdx - attackSamples) / sampleRate;
          env = isOrganOrWind || isPad ? 0.88 + 0.12 * Math.exp(-dt * 4) : Math.exp(-dt * (isBell ? 3.2 : 1.7));
        } else {
          const rIdx = relIdx - holdSamples;
          const relFactor = Math.max(0, 1 - rIdx / Math.max(1, releaseSec * sampleRate));
          const dtHold = Math.max(0, (holdSamples - attackSamples) / sampleRate);
          const tailStart =
            isOrganOrWind || isPad ? 0.88 : Math.exp(-dtHold * (isBell ? 3.2 : 1.7));
          env = tailStart * relFactor * relFactor;
        }

        const s1 = Math.sin(omega * relIdx);
        const s2 = Math.sin(omega2 * relIdx) * (isBass ? 0.32 : isBell ? 0.45 : 0.25);
        const s3 = Math.sin(omega3 * relIdx) * (isPad ? 0.35 : isOrganOrWind ? 0.16 : 0.1);
        const v = (s1 + s2 + s3) * env * amp;

        left[i] += v * panL;
        right[i] += v * panR;
      }
    }
  }

  // Soft ceiling normalization so polyphonic chords never clip
  let peak = 0;
  for (let i = 0; i < totalSamples; i++) {
    const al = Math.abs(left[i]);
    const ar = Math.abs(right[i]);
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
  }
  if (peak > 0.92) {
    const scale = 0.9 / peak;
    for (let i = 0; i < totalSamples; i++) {
      left[i] *= scale;
      right[i] *= scale;
    }
  }

  const resolvedTitle =
    midi.name?.trim() ||
    midi.tracks.find((t) => t.name && t.name.trim().length > 1)?.name?.trim() ||
    undefined;

  return {
    blob: encodeWavBlob([left, right], sampleRate),
    durationSec: rawDur,
    title: resolvedTitle,
  };
}

function parseHmsToSeconds(hms: string): number {
  const parts = hms.trim().split(':');
  if (parts.length !== 3) return 0;
  const h = parseFloat(parts[0]) || 0;
  const m = parseFloat(parts[1]) || 0;
  const s = parseFloat(parts[2]) || 0;
  return h * 3600 + m * 60 + s;
}

function parseFFmpegAudioLogs(logs: string[]) {
  let durationSec = 0;
  let codecRaw = '';
  let audioLine = '';
  let title: string | undefined;
  let artist: string | undefined;
  let album: string | undefined;
  let genre: string | undefined;
  let year: number | undefined;

  for (const line of logs) {
    if (durationSec <= 0) {
      const durMatch = line.match(/Duration:\s*(\d{2}:\d{2}:\d{2}(?:\.\d+)?)/i);
      if (durMatch) durationSec = parseHmsToSeconds(durMatch[1]);
    }
    if (!codecRaw && /Stream\s+#\d+:\d+.*Audio:/i.test(line)) {
      audioLine = line;
      const m = line.match(/Audio:\s*([a-zA-Z0-9_-]+)/i);
      if (m) codecRaw = m[1].toLowerCase();
    }
    const kv = line.match(/^\s*(title|artist|album_artist|album|genre|date|year)\s*:\s*(.+)$/i);
    if (kv) {
      const k = kv[1].toLowerCase();
      const v = kv[2].trim();
      if (!v) continue;
      if (k === 'title' && !title) title = v;
      else if ((k === 'artist' || k === 'album_artist') && !artist) artist = v;
      else if (k === 'album' && !album) album = v;
      else if (k === 'genre' && !genre) genre = v;
      else if ((k === 'date' || k === 'year') && year === undefined) {
        const ym = v.match(/(19\d{2}|20\d{2})/);
        if (ym) year = Number(ym[1]);
      }
    }
  }

  return {
    durationSec,
    codecRaw,
    codecLabel: detectAudioCodecLabel(codecRaw, audioLine),
    title,
    artist,
    album,
    genre,
    year,
  };
}

export async function prepareUniversalAudioPlayback(
  entry: DeviceFileEntry,
  options?: { signal?: AbortSignal }
): Promise<UniversalAudioResult> {
  const key = audioCacheKey(entry);
  const cached = decodedAudioCache.get(key);
  if (cached) return cached;

  const sourceFile = entry.file ?? (await resolveEntryFile(entry));
  if (!sourceFile) {
    throw new Error('Could not read audio file from storage.');
  }
  if (options?.signal?.aborted) {
    throw new DOMException('Cancelled', 'AbortError');
  }

  const ext = getExtension(entry.name);

  // 1. Tracker Modules (.mod, .s3m, .it, .xm, .mptm, etc.) via offline libopenmpt WASM
  if (isTrackerModuleExtension(ext)) {
    const bytes = new Uint8Array(await sourceFile.arrayBuffer());
    if (options?.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

    const [meta, pcm] = await Promise.all([
      readTrackerModuleInfo(bytes).catch(() => null),
      decodeMod(bytes, { sampleRate: 44100, channels: 2 }),
    ]);
    if (options?.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

    if (!pcm || !pcm.channelData || pcm.channelData.length === 0 || pcm.channelData[0].length === 0) {
      throw new Error('Unable to decode tracker module audio.');
    }

    const blob = encodeWavBlob(pcm.channelData, pcm.sampleRate || 44100);
    const dur =
      meta?.duration && meta.duration > 0
        ? meta.duration
        : pcm.channelData[0].length / (pcm.sampleRate || 44100);

    const res: UniversalAudioResult = {
      blob,
      codecRaw: ext,
      codecLabel: meta?.typeLong || `${ext.toUpperCase()} Tracker`,
      durationSec: dur,
      title: meta?.title?.trim() || undefined,
      artist: meta?.artist?.trim() || undefined,
    };
    putAudioCache(key, res);
    return res;
  }

  // 2. MIDI (.mid, .midi, .kar, .rmi) via offline polyphonic GM synthesizer
  if (isMidiExtension(ext)) {
    const bytes = new Uint8Array(await sourceFile.arrayBuffer());
    if (options?.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const rendered = renderMidiToWav(bytes);
    const res: UniversalAudioResult = {
      blob: rendered.blob,
      codecRaw: ext,
      codecLabel: 'MIDI Synthesizer',
      durationSec: rendered.durationSec,
      title: rendered.title,
    };
    putAudioCache(key, res);
    return res;
  }

  // 3. Universal FFmpeg WASM audio decode (WMA, ALAC, WavPack, APE, TTA, AC-3, E-AC-3, DTS, MLP/TrueHD, AMR, Speex, ATRAC3, MPC, VOC, plus MP3/AAC/Vorbis/Opus/FLAC fallback)
  const myJobId = getNextFFmpegJobId();
  terminateSharedFFmpegWorker();

  const onAbort = () => {
    if (getCurrentFFmpegJobId() === myJobId) {
      abortSharedFFmpegJob();
    }
  };
  options?.signal?.addEventListener('abort', onAbort, { once: true });

  return enqueueSharedFFmpegJob(async () => {
    if (options?.signal?.aborted || getCurrentFFmpegJobId() !== myJobId) {
      throw new DOMException('Cancelled', 'AbortError');
    }

    const ffmpeg = await getSharedLoadedFFmpeg();
    if (options?.signal?.aborted || getCurrentFFmpegJobId() !== myJobId) {
      throw new DOMException('Cancelled', 'AbortError');
    }

    const safeExt = (ext || 'bin').replace(/[^a-z0-9]/gi, '') || 'bin';
    const mountDir = `/aud_in_${myJobId}`;
    const inputName = `input.${safeExt}`;
    const inputPath = `${mountDir}/${inputName}`;

    const logs: string[] = [];
    const handleLog = ({ message }: { message: string }) => {
      logs.push(message);
    };
    ffmpeg.on('log', handleLog);

    let outPath = `/aud_out_${myJobId}.wav`;
    let outMime = 'audio/wav';

    try {
      await ffmpeg.createDir(mountDir).catch(() => {});
      await ffmpeg.mount(
        FFFSType.WORKERFS,
        { blobs: [{ name: inputName, data: sourceFile }] },
        mountDir
      );

      await ffmpeg.exec(['-hide_banner', '-i', inputPath]);
      if (options?.signal?.aborted || getCurrentFFmpegJobId() !== myJobId) {
        throw new DOMException('Cancelled', 'AbortError');
      }

      const probed = parseFFmpegAudioLogs(logs);
      if (!probed.codecRaw) {
        throw new Error('No playable audio stream found in this file.');
      }

      // Keep lossless/fast WAV up to 40 minutes (~10MB/min max 400MB); switch long tracks to high-bitrate AAC M4A
      const useCompactAac = probed.durationSec > 2400;
      if (useCompactAac) {
        outPath = `/aud_out_${myJobId}.m4a`;
        outMime = 'audio/mp4';
      }

      const args = useCompactAac
        ? [
            '-hide_banner',
            '-i',
            inputPath,
            '-vn',
            '-ac',
            '2',
            '-c:a',
            'aac',
            '-b:a',
            '256k',
            '-movflags',
            '+faststart',
            outPath,
          ]
        : [
            '-hide_banner',
            '-i',
            inputPath,
            '-vn',
            '-ac',
            '2',
            '-ar',
            '44100',
            '-c:a',
            'pcm_s16le',
            '-f',
            'wav',
            outPath,
          ];

      const exitCode = await ffmpeg.exec(args);
      if (options?.signal?.aborted || getCurrentFFmpegJobId() !== myJobId) {
        throw new DOMException('Cancelled', 'AbortError');
      }
      if (exitCode !== 0) {
        throw new Error(`Could not decode ${probed.codecLabel} stream.`);
      }

      const rawOut = await ffmpeg.readFile(outPath);
      if (!(rawOut instanceof Uint8Array) || rawOut.byteLength < 44) {
        throw new Error('Decoded audio output was empty.');
      }
      const copy = new Uint8Array(rawOut.byteLength);
      copy.set(rawOut);
      const blob = new Blob([copy.buffer], { type: outMime });

      const result: UniversalAudioResult = {
        blob,
        codecRaw: probed.codecRaw,
        codecLabel: probed.codecLabel,
        durationSec: probed.durationSec,
        title: probed.title,
        artist: probed.artist,
        album: probed.album,
        genre: probed.genre,
        year: probed.year,
      };
      putAudioCache(key, result);
      return result;
    } finally {
      ffmpeg.off('log', handleLog);
      options?.signal?.removeEventListener('abort', onAbort);
      await ffmpeg.deleteFile(outPath).catch(() => {});
      await ffmpeg.unmount(mountDir).catch(() => {});
      await ffmpeg.deleteDir(mountDir).catch(() => {});
    }
  });
}

/**
 * Lightweight duration & tag probe for non-HTML5 audio formats (MIDI, Trackers, WMA, APE, WavPack, TTA, AC-3, DTS, TrueHD, AMR, Speex, ATRAC3, MPC, VOC).
 */
export async function probeUniversalAudioMetaAndTags(
  entry: DeviceFileEntry,
  preloadedFile?: File
): Promise<UniversalAudioProbeMeta | null> {
  const ext = getExtension(entry.name);
  const file = preloadedFile ?? entry.file ?? (await resolveEntryFile(entry));
  if (!file) return null;

  if (isTrackerModuleExtension(ext)) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = await readTrackerModuleInfo(bytes);
      return {
        duration: info.duration > 0 ? info.duration : 0,
        title: info.title?.trim() || undefined,
        artist: info.artist?.trim() || undefined,
        codecLabel: info.typeLong || `${ext.toUpperCase()} Tracker`,
      };
    } catch {
      return null;
    }
  }

  if (isMidiExtension(ext)) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const midi = new Midi(extractMidiBytes(bytes));
      const title =
        midi.name?.trim() ||
        midi.tracks.find((t) => t.name && t.name.trim().length > 1)?.name?.trim() ||
        undefined;
      return {
        duration: midi.duration > 0 ? midi.duration : 0,
        title,
        codecLabel: 'MIDI Synthesizer',
      };
    } catch {
      return null;
    }
  }

  if (!shouldPreferUniversalAudioDecode(entry) || hasActiveFFmpegWorkerLoadingOrRunning()) {
    return null;
  }

  return enqueueSharedFFmpegJob(async () => {
    const stamp = Date.now() + Math.floor(Math.random() * 1000);
    let ffmpeg: FFmpeg;
    try {
      ffmpeg = await getSharedLoadedFFmpeg();
    } catch {
      return null;
    }

    const safeExt = (ext || 'bin').replace(/[^a-z0-9]/gi, '') || 'bin';
    const mountDir = `/aud_probe_${stamp}`;
    const inputName = `input.${safeExt}`;
    const inputPath = `${mountDir}/${inputName}`;

    const logs: string[] = [];
    const handleLog = ({ message }: { message: string }) => {
      logs.push(message);
    };
    ffmpeg.on('log', handleLog);

    try {
      await ffmpeg.createDir(mountDir).catch(() => {});
      await ffmpeg.mount(
        FFFSType.WORKERFS,
        { blobs: [{ name: inputName, data: file }] },
        mountDir
      );
      await ffmpeg.exec(['-hide_banner', '-i', inputPath]);
      const parsed = parseFFmpegAudioLogs(logs);
      if (parsed.durationSec <= 0 && !parsed.title && !parsed.artist) return null;
      return {
        duration: parsed.durationSec,
        title: parsed.title,
        artist: parsed.artist,
        album: parsed.album,
        genre: parsed.genre,
        year: parsed.year,
        codecLabel: parsed.codecLabel,
      };
    } catch {
      return null;
    } finally {
      ffmpeg.off('log', handleLog);
      await ffmpeg.unmount(mountDir).catch(() => {});
      await ffmpeg.deleteDir(mountDir).catch(() => {});
    }
  });
}
