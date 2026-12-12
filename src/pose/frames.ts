/**
 * Deterministic frame sampling.
 *
 * We analyse the video by seeking to fixed timestamps rather than by playing
 * it in real time, so slow devices never drop frames. Sample i is taken at the
 * *middle* of frame interval i, (i + 0.5) / fps: seeking to an exact frame
 * boundary can land on either neighbouring frame because of timestamp
 * rounding in the container, while the midpoint is unambiguous.
 */

/** Seconds at which to sample a video of `durationSec` at `fps`. */
export function sampleTimes(durationSec: number, fps: number): number[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return [];
  if (!Number.isFinite(fps) || fps <= 0) throw new RangeError(`Invalid fps: ${fps}`);
  const count = Math.floor(durationSec * fps + 1e-9);
  return Array.from({ length: count }, (_, i) => (i + 0.5) / fps);
}

/** Video time to seek to for sampled frame `index`. */
export const timeOfFrame = (index: number, fps: number): number => (index + 0.5) / fps;

/** Which sampled frame is showing at video time `timeSec` (clamped to range). */
export function frameIndexAtTime(timeSec: number, fps: number, frameCount: number): number {
  if (frameCount <= 0) return -1;
  const i = Math.floor(timeSec * fps + 1e-9);
  return Math.min(Math.max(i, 0), frameCount - 1);
}
