/**
 * Clip setup: which frame rate to analyze at, and how video time maps to
 * real time.
 *
 *  - The file's frame rate comes from its header (mp4.ts) when it can be
 *    read; otherwise the user enters it.
 *  - Slow motion: an original iPhone slo-mo file holds every captured frame
 *    (e.g. 240 per real second), so it is "real speed" here. A slo-mo clip
 *    that was exported, edited or sent through some apps is often re-encoded
 *    at 30 fps with the slow-down baked in: each real second lasts 8 video
 *    seconds. Nothing in the file says so reliably, so the user picks the
 *    factor.
 *
 * real seconds = video seconds × timeScale, timeScale = 1 / slow factor.
 */
import { VARIABLE_RATE_FRACTION } from './mp4';
import type { VideoTiming } from './mp4';

/** Slow-motion factors offered in the UI. */
export const SLOW_FACTORS = [1, 2, 4, 8, 16] as const;

export interface ClipSettings {
  /** Frames per second of video time to sample (the file's frame rate). */
  sampleFps: number;
  fpsSource: 'detected' | 'user';
  /** Frame rate read from the file, if any. */
  fileFps: number | null;
  /** Real seconds per video second (1 / slow factor). */
  timeScale: number;
  /** Real frames per real second: sampleFps / timeScale. */
  realFps: number;
}

/** Round a header frame rate for display and sampling (29.97 stays 29.97; 240.0002 → 240). */
export function roundFps(fps: number): number {
  return Math.round(fps * 100) / 100;
}

export function clipSettings(
  timing: VideoTiming | null,
  enteredFps: number,
  slowFactor: number,
): ClipSettings {
  const fileFps = timing ? roundFps(timing.fps) : null;
  const sampleFps = enteredFps;
  const timeScale = 1 / slowFactor;
  return {
    sampleFps,
    fpsSource: fileFps != null && Math.abs(fileFps - enteredFps) < 0.01 ? 'detected' : 'user',
    fileFps,
    timeScale,
    realFps: sampleFps / timeScale,
  };
}

/** Text under the frame-rate box. */
export function fpsHint(
  timing: VideoTiming | null,
  enteredFps: number,
): {
  text: string;
  warn: boolean;
} {
  if (!timing) {
    return {
      text: 'Couldn’t read the frame rate from this file — please check it.',
      warn: true,
    };
  }
  const file = roundFps(timing.fps);
  if (timing.offRateFraction > VARIABLE_RATE_FRACTION) {
    return {
      text: `Read from the file: varies between ${Math.round(timing.minFps)} and ${Math.round(timing.maxFps)} fps (typical of screen recordings).`,
      warn: true,
    };
  }
  if (Math.abs(file - enteredFps) >= 0.01) {
    return {
      text: `The file says ${file} fps. A different rate skips or repeats frames.`,
      warn: true,
    };
  }
  return { text: 'Read from the file.', warn: false };
}

/** Text under the slow-motion choice. */
export function slowMoHint(fileFps: number | null, slowFactor: number): string {
  if (slowFactor === 1) {
    return fileFps != null && fileFps >= 100
      ? 'High-frame-rate file: an original slo-mo video usually plays at real speed here.'
      : 'Choose “slowed” if the swing plays in slow motion.';
  }
  return 'If it plays at normal speed at the start or end, that’s fine as long as the swing is in the slow part.';
}

/** One-line summary: what the analysis will treat as real time. */
export function clipSummary(s: ClipSettings): string {
  const rate = `${roundFps(s.realFps)} frames per real second`;
  const ms = (1000 / s.realFps).toFixed(1);
  if (s.timeScale === 1) return `Timing: ${rate} (${ms} ms apart).`;
  return `Timing: ${rate} (${ms} ms apart) — every ${1 / s.timeScale} seconds of video count as one real second.`;
}
