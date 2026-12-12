/**
 * Angle series: unwrapping and single-pass smoothing.
 *
 * Rotation angles come from atan2, which jumps by 360° when a segment turns
 * past ±180°. Those jumps must be removed (unwrapped) before smoothing or
 * differentiating, or they appear as huge fake angular velocities.
 *
 * Angles are computed from gap-filled but *unsmoothed* landmarks and then
 * smoothed once here. Smoothing the landmarks and then smoothing the angle
 * again would filter twice and flatten the peaks the metrics report.
 */
import { smoothSeries } from './savgol';
import type { SmoothOptions } from './savgol';

/**
 * Remove 360° jumps: each value is shifted by a multiple of 360° so it is
 * within 180° of the previous valid value. Nulls are kept, and unwrapping
 * continues across them from the last valid value.
 */
export function unwrapDegrees(values: readonly (number | null)[]): (number | null)[] {
  let offset = 0;
  let prev: number | null = null;
  return values.map((v) => {
    if (v == null || !Number.isFinite(v)) return null;
    if (prev != null) {
      const d = v + offset - prev;
      offset -= 360 * Math.round(d / 360);
    }
    prev = v + offset;
    return prev;
  });
}

export interface AngleSeries {
  /** Smoothed, unwrapped angle, degrees. */
  deg: (number | null)[];
  /** Angular velocity, degrees per second (of the times given, i.e. real time). */
  degPerSec: (number | null)[];
}

/**
 * Unwrap, then smooth once with Savitzky–Golay, giving angle and angular
 * velocity together. `times` must be real time (see time.ts).
 */
export function smoothAngle(
  degrees: readonly (number | null)[],
  times: readonly number[],
  options: SmoothOptions,
  weights?: readonly number[],
): AngleSeries {
  const s = smoothSeries(unwrapDegrees(degrees), times, options, weights);
  return { deg: s.value, degPerSec: s.d1 };
}
