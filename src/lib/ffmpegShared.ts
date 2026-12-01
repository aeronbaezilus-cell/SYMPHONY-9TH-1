import { FFmpeg } from '@ffmpeg/ffmpeg';

let ffmpegInstance: FFmpeg | null = null;
let ffmpegLoadPromise: Promise<FFmpeg> | null = null;
let jobChain: Promise<void> = Promise.resolve();
let activeJobId = 0;

export function getNextFFmpegJobId(): number {
  activeJobId += 1;
  return activeJobId;
}

export function getCurrentFFmpegJobId(): number {
  return activeJobId;
}

export function hasActiveFFmpegWorkerLoadingOrRunning(): boolean {
  return ffmpegLoadPromise !== null && !ffmpegInstance?.loaded;
}

export function terminateSharedFFmpegWorker(): void {
  if (ffmpegInstance) {
    try {
      ffmpegInstance.terminate();
    } catch {
      // ignore
    }
    ffmpegInstance = null;
  }
  ffmpegLoadPromise = null;
}

export function abortSharedFFmpegJob(): void {
  activeJobId += 1;
  terminateSharedFFmpegWorker();
}

export async function getSharedLoadedFFmpeg(): Promise<FFmpeg> {
  if (ffmpegInstance && ffmpegInstance.loaded) {
    return ffmpegInstance;
  }
  if (ffmpegLoadPromise) {
    return ffmpegLoadPromise;
  }

  ffmpegLoadPromise = (async () => {
    const instance = new FFmpeg();
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const base = `${origin}/ffmpeg`;
    await instance.load({
      classWorkerURL: `${base}/worker.js`,
      coreURL: `${base}/ffmpeg-core.js`,
      wasmURL: `${base}/ffmpeg-core.wasm`,
    });
    ffmpegInstance = instance;
    return instance;
  })();

  try {
    return await ffmpegLoadPromise;
  } catch (err) {
    ffmpegLoadPromise = null;
    ffmpegInstance = null;
    throw err;
  }
}

export function enqueueSharedFFmpegJob<T>(fn: () => Promise<T>): Promise<T> {
  const next = jobChain.then(fn, fn);
  jobChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}
