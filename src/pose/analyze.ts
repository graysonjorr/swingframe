import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import { createFrameDiffer } from '../video/repeats';
import { sampleTimes } from './frames';
import type { NormalizedPoint, RawPoseFrame } from './types';

/** Copy into plain objects: MediaPipe's result objects aren't ours to keep. */
const copy = (pts: readonly NormalizedPoint[]): NormalizedPoint[] =>
  pts.map(({ x, y, z, visibility }) => ({ x, y, z, visibility }));

export interface AnalyzeOptions {
  fps: number;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

/**
 * MediaPipe VIDEO mode requires strictly increasing timestamps for the
 * lifetime of a landmarker instance, even across different videos. Each run
 * starts after the last timestamp used, with a gap so tracking state from the
 * previous clip isn't treated as continuous.
 */
const lastTimestampMs = new WeakMap<PoseLandmarker, number>();

/** Seek and resolve once the new frame is ready to read. */
export function seekTo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('Video error while seeking'));
    };
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onError);
    video.currentTime = timeSec;
  });
}

/**
 * Run pose estimation on every sampled frame of `video`, deterministically
 * (seek → detect → next), never by real-time playback. Returns every person
 * detected per frame; choosing the athlete is a separate, pure step.
 */
export async function analyzeVideo(
  video: HTMLVideoElement,
  landmarker: PoseLandmarker,
  { fps, onProgress, signal }: AnalyzeOptions,
): Promise<RawPoseFrame[]> {
  const times = sampleTimes(video.duration, fps);
  const frames: RawPoseFrame[] = [];
  const baseMs = (lastTimestampMs.get(landmarker) ?? -1000) + 1000;
  const pictureChange = createFrameDiffer();

  video.pause();
  for (let i = 0; i < times.length; i++) {
    signal?.throwIfAborted();
    const t = times[i]!;
    await seekTo(video, t);

    const change = pictureChange(video);
    const tsMs = baseMs + t * 1000;
    const result = landmarker.detectForVideo(video, tsMs);
    lastTimestampMs.set(landmarker, tsMs);

    frames.push({
      index: i,
      timeSec: t,
      pictureChange: change,
      candidates: result.landmarks.map((lm, p) => ({
        landmarks: copy(lm),
        worldLandmarks: copy(result.worldLandmarks[p] ?? []),
      })),
    });
    onProgress?.(i + 1, times.length);
  }
  return frames;
}
