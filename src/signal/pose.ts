/**
 * Clean up the athlete's landmark trajectories, in this order:
 *
 *   1. fix brief left/right label glitches, flag longer ones (swaps.ts)
 *   2. fill short gaps by linear interpolation         (gaps.ts)   → `filled`
 *   3. smooth every coordinate of every landmark, 2D image and 3D world,
 *      with the confidence-weighted Savitzky–Golay filter (savgol.ts) → `frames`
 *
 * All durations (gap limit, smoothing window) are in REAL time: video time ×
 * timeScale, so a slowed-down slo-mo export is treated correctly (time.ts).
 *
 * Two outputs, for two uses:
 *  - `frames` (smoothed) — for drawing and for position-based metrics.
 *  - `filled` (gap-filled, NOT smoothed) — for angle-based metrics. Angles
 *    are computed from these and smoothed once (angles.ts); smoothing the
 *    landmarks first and the angle again would filter twice.
 */
import type { NormalizedPoint, PoseFrame } from '../pose/types';
import { findGaps, interpolateGaps } from './gaps';
import type { Gap } from './gaps';
import { smoothSeriesMulti } from './savgol';
import { fixSideSwaps } from './swaps';
import type { SwapGroup } from './swaps';
import { toRealTimes } from './time';

export interface SignalOptions {
  /** Longest gap filled by interpolation, seconds of real time. */
  maxGapSec: number;
  /** Savitzky–Golay window, seconds of real time. */
  windowSec: number;
  /** Savitzky–Golay polynomial order. */
  order: number;
}

/**
 * Defaults.
 *
 * Gaps up to 30 ms are filled: 7 frames at 240 fps, 3 at 120 fps, and none at
 * 30 fps (one frame is already 33 ms) — at 30 fps one missing frame can hide
 * most of a hand path, so guessing it would be dishonest.
 *
 * With an 80 ms quadratic window the filter keeps ~99% of 5 Hz and ~89% of
 * 10 Hz motion and halves anything above ~15 Hz (−3 dB ≈ 13 Hz, measured at
 * 120 and 240 fps — see src/signal/README.md). At 30 fps an 80 ms window is
 * under 3 frames, so the fit passes through the data: no smoothing.
 */
export const DEFAULT_SIGNAL_OPTIONS: SignalOptions = {
  maxGapSec: 0.03,
  windowSec: 0.08,
  order: 2,
};

/** Interpolated samples count this much in the fit, relative to a fully visible one. */
const INTERPOLATED_WEIGHT = 0.1;
/** Floor on weights so a low-visibility run still yields a fit. */
const MIN_WEIGHT = 0.05;

export interface CleanContext {
  /** Real seconds per video second (1 = not slowed down; 0.125 = 240 fps shown at 30). */
  timeScale?: number;
  /** Video width / height, for 2D distances in swap detection. */
  aspect?: number;
}

export interface CleanTrack {
  /** Swaps fixed, gaps filled, smoothed. */
  frames: PoseFrame[];
  /** Swaps fixed, gaps filled, not smoothed. */
  filled: PoseFrame[];
  /** Real-time seconds of each frame (video time × timeScale). */
  realTimes: number[];
  gaps: Gap[];
  /** Frames filled by interpolation. */
  filledFrames: number;
  /** Frames where a brief left/right label glitch was corrected. */
  swappedFrames: number;
  /** Frames left as detected but marked `labelsUncertain`. */
  uncertainFrames: number;
  /** Corrected frame indices, per body part. */
  swapped: Record<SwapGroup, number[]>;
}

type Coord = 'x' | 'y' | 'z';
const COORDS: Coord[] = ['x', 'y', 'z'];

export function cleanPoseFrames(
  input: readonly PoseFrame[],
  options: SignalOptions = DEFAULT_SIGNAL_OPTIONS,
  { timeScale = 1, aspect = 16 / 9 }: CleanContext = {},
): CleanTrack {
  const times = toRealTimes(
    input.map((f) => f.timeSec),
    timeScale,
  );
  const swaps = fixSideSwaps(input, times, aspect);
  const frames = swaps.frames;

  const gaps = findGaps(
    frames.map((f) => f.landmarks !== null),
    times,
    options.maxGapSec,
  );
  const isFilled = new Array<boolean>(frames.length).fill(false);
  for (const g of gaps) if (g.filled) for (let i = g.start; i <= g.end; i++) isFilled[i] = true;

  const count = frames.find((f) => f.landmarks)?.landmarks?.length ?? 0;
  const shell = (): PoseFrame[] =>
    frames.map((f, i) => ({
      ...f,
      landmarks: f.landmarks || isFilled[i] ? [] : null,
      worldLandmarks: f.worldLandmarks || isFilled[i] ? [] : null,
      interpolated: isFilled[i]!,
    }));
  const filled = shell();
  const out = shell();

  const process = (key: 'landmarks' | 'worldLandmarks') => {
    for (let li = 0; li < count; li++) {
      const vis = interpolateGaps(
        frames.map((f) => f[key]?.[li]?.visibility ?? null),
        times,
        gaps,
      );
      // Interpolated points can't be more trustworthy than "the model was unsure".
      const visOut = vis.map((v, i) => (isFilled[i] ? Math.min(v ?? 0, 0.49) : (v ?? 0)));
      const weights = vis.map((v, i) =>
        isFilled[i] ? INTERPOLATED_WEIGHT : Math.max(v ?? 0, MIN_WEIGHT),
      );
      const raw = COORDS.map((c) =>
        interpolateGaps(
          frames.map((f) => f[key]?.[li]?.[c] ?? null),
          times,
          gaps,
        ),
      );
      const smooth = smoothSeriesMulti(raw, times, options, weights).map((s) => s.value);
      const write = (target: PoseFrame[], src: (number | null)[][]) =>
        target.forEach((f, i) => {
          const pts = f[key];
          if (!pts) return;
          const point: NormalizedPoint = {
            x: src[0]![i]!,
            y: src[1]![i]!,
            z: src[2]![i]!,
            visibility: visOut[i]!,
          };
          pts[li] = point;
        });
      write(filled, raw);
      write(out, smooth);
    }
  };
  process('landmarks');
  process('worldLandmarks');

  return {
    frames: out,
    filled,
    realTimes: times,
    gaps,
    filledFrames: isFilled.filter(Boolean).length,
    swappedFrames: swaps.swappedFrames,
    uncertainFrames: swaps.uncertain.length,
    swapped: swaps.swapped,
  };
}
