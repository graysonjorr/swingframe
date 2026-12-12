/**
 * Clean up the athlete's landmark trajectories: fill short gaps, then smooth
 * every coordinate of every landmark (2D image and 3D world) with the
 * confidence-weighted Savitzky–Golay filter.
 */
import type { NormalizedPoint, PoseFrame } from '../pose/types';
import { findGaps, interpolateGaps } from './gaps';
import type { Gap } from './gaps';
import { smoothSeriesMulti } from './savgol';

export interface SignalOptions {
  /** Longest gap filled by interpolation, seconds. */
  maxGapSec: number;
  /** Savitzky–Golay window, seconds. */
  windowSec: number;
  /** Savitzky–Golay polynomial order. */
  order: number;
}

/**
 * Defaults. With an 80 ms quadratic window the filter keeps ~99% of 5 Hz and
 * ~89% of 10 Hz motion and halves anything above ~15 Hz (−3 dB ≈ 13 Hz,
 * measured at 120 and 240 fps — see src/signal/README.md). At 30 fps an 80 ms
 * window is under 3 frames, so the fit passes through the data: no smoothing.
 */
export const DEFAULT_SIGNAL_OPTIONS: SignalOptions = {
  maxGapSec: 0.1,
  windowSec: 0.08,
  order: 2,
};

/** Interpolated samples count this much in the fit, relative to a fully visible one. */
const INTERPOLATED_WEIGHT = 0.1;
/** Floor on weights so a low-visibility run still yields a fit. */
const MIN_WEIGHT = 0.05;

export interface CleanTrack {
  frames: PoseFrame[];
  gaps: Gap[];
  /** Frames filled by interpolation. */
  filledFrames: number;
}

type Coord = 'x' | 'y' | 'z';
const COORDS: Coord[] = ['x', 'y', 'z'];

export function cleanPoseFrames(
  frames: readonly PoseFrame[],
  options: SignalOptions = DEFAULT_SIGNAL_OPTIONS,
): CleanTrack {
  const times = frames.map((f) => f.timeSec);
  const gaps = findGaps(
    frames.map((f) => f.landmarks !== null),
    times,
    options.maxGapSec,
  );
  const filled = new Array<boolean>(frames.length).fill(false);
  for (const g of gaps) if (g.filled) for (let i = g.start; i <= g.end; i++) filled[i] = true;

  const count = frames.find((f) => f.landmarks)?.landmarks?.length ?? 0;
  const out: PoseFrame[] = frames.map((f, i) => ({
    ...f,
    landmarks: f.landmarks || filled[i] ? [] : null,
    worldLandmarks: f.worldLandmarks || filled[i] ? [] : null,
    interpolated: filled[i]!,
  }));

  const smoothSet = (key: 'landmarks' | 'worldLandmarks') => {
    for (let li = 0; li < count; li++) {
      const vis = interpolateGaps(
        frames.map((f) => f[key]?.[li]?.visibility ?? null),
        times,
        gaps,
      );
      const weights = vis.map((v, i) =>
        filled[i] ? INTERPOLATED_WEIGHT : Math.max(v ?? 0, MIN_WEIGHT),
      );
      const smoothed = smoothSeriesMulti(
        COORDS.map((c) =>
          interpolateGaps(
            frames.map((f) => f[key]?.[li]?.[c] ?? null),
            times,
            gaps,
          ),
        ),
        times,
        options,
        weights,
      ).map((s) => s.value);
      out.forEach((f, i) => {
        const target = f[key];
        if (!target) return;
        const point: NormalizedPoint = {
          x: smoothed[0]![i]!,
          y: smoothed[1]![i]!,
          z: smoothed[2]![i]!,
          // Interpolated points can't be more trustworthy than "the model was unsure".
          visibility: filled[i] ? Math.min(vis[i] ?? 0, 0.49) : (vis[i] ?? 0),
        };
        target[li] = point;
      });
    }
  };
  smoothSet('landmarks');
  smoothSet('worldLandmarks');

  return { frames: out, gaps, filledFrames: filled.filter(Boolean).length };
}
