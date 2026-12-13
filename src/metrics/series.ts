/** Shared helpers for smoothed per-frame series used by metrics and phase detection. */
import type { PoseFrame } from '../pose/types';
import { smoothSeriesMulti } from '../signal/savgol';
import type { SmoothOptions } from '../signal/savgol';
import { v3 } from './vec';
import type { Vec3 } from './vec';

/** Smoothing weight of a frame for the given landmarks: min visibility; interpolated frames 0.1. */
export function weights(frames: readonly PoseFrame[], landmarks: readonly number[]): number[] {
  return frames.map((f) => {
    if (!f.worldLandmarks) return 0.05;
    if (f.interpolated) return 0.1;
    const v = Math.min(...landmarks.map((i) => f.worldLandmarks![i]?.visibility ?? 0));
    return Math.max(v, 0.05);
  });
}

/** Smoothed 3D trajectory of a point (value and velocity) from gap-filled frames. */
export function smoothPoint(
  frames: readonly PoseFrame[],
  times: readonly number[],
  point: (f: PoseFrame) => Vec3 | null,
  w: readonly number[],
  opts: SmoothOptions,
): { pos: (Vec3 | null)[]; vel: (Vec3 | null)[] } {
  const pts = frames.map(point);
  const [x, y, z] = smoothSeriesMulti(
    (['x', 'y', 'z'] as const).map((c) => pts.map((p) => (p ? p[c] : null))),
    times,
    opts,
    w,
  );
  const pick = (i: number, s: 'value' | 'd1'): Vec3 | null => {
    const a = x![s][i];
    const b = y![s][i];
    const c = z![s][i];
    return a == null || b == null || c == null ? null : v3(a, b, c);
  };
  return {
    pos: pts.map((_, i) => pick(i, 'value')),
    vel: pts.map((_, i) => pick(i, 'd1')),
  };
}
