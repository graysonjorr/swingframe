/**
 * Video time vs real time.
 *
 * Slo-mo clips are often exported already slowed down: a swing captured at
 * 240 fps and played back at 30 fps lasts 8× longer in the file than it did
 * on the field. Every physical quantity (gap limits, smoothing windows,
 * angular velocities, sequence gaps in ms) must use real time:
 *
 *   real time = video time × timeScale
 *
 * timeScale = playback fps / capture fps, e.g. 30 / 240 = 0.125. A clip that
 * isn't slowed down has timeScale 1. Values above 1 (sped-up clips) are
 * rejected: they would be time-lapse, which can't capture a swing.
 */

export function assertTimeScale(timeScale: number): void {
  if (!(Number.isFinite(timeScale) && timeScale > 0 && timeScale <= 1)) {
    throw new RangeError(`timeScale must be in (0, 1], got ${timeScale}`);
  }
}

/** timeScale for a clip captured at `captureFps` and stored/played at `playbackFps`. */
export function timeScaleFor(captureFps: number, playbackFps: number): number {
  const s = playbackFps / captureFps;
  assertTimeScale(s);
  return s;
}

/** Convert video-time seconds to real-time seconds. */
export function toRealTimes(videoTimes: readonly number[], timeScale: number): number[] {
  assertTimeScale(timeScale);
  return videoTimes.map((t) => t * timeScale);
}

/** Real-world frame rate represented by sampling the video at `sampleFps`. */
export function realFps(sampleFps: number, timeScale: number): number {
  assertTimeScale(timeScale);
  return sampleFps / timeScale;
}
