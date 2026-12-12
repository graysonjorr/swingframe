/**
 * Peak finding with sub-frame timing.
 *
 * The highest sample is only accurate to ±½ frame (±2 ms at 240 fps, ±17 ms
 * at 30 fps). Fitting a parabola through the peak sample and its two
 * neighbours locates the true peak between frames, which matters when
 * kinematic-sequence gaps are only a few frames long.
 *
 * For three equally spaced samples y₋, y₀, y₊ with y₀ the largest, the
 * parabola's vertex is at
 *
 *   offset = (y₋ − y₊) / (2 (y₋ − 2y₀ + y₊))      frames from the peak sample
 *   value  = y₀ − (y₋ − y₊) · offset / 4
 *
 * The offset always lies in [−½, ½] when y₀ is the maximum.
 */

export interface Peak {
  /** Sample index of the highest (or lowest) value. */
  index: number;
  /** Refined peak time (seconds, same clock as `times`). */
  timeSec: number;
  /** Refined peak value. */
  value: number;
  /** True if the parabolic refinement was applied. */
  refined: boolean;
  /**
   * True if the peak sits on the first or last valid sample of the window:
   * the real peak may lie outside it, so treat the value with caution.
   */
  atWindowEdge: boolean;
}

export interface PeakOptions {
  /** Window start, inclusive, in the units of `times`. Default: start of data. */
  fromSec?: number;
  /** Window end, inclusive. Default: end of data. */
  toSec?: number;
  /** Find the maximum (default) or the minimum. */
  mode?: 'max' | 'min';
}

/** Vertex of the parabola through (−1, y₋), (0, y₀), (1, y₊). */
export function parabolicVertex(
  yMinus: number,
  y0: number,
  yPlus: number,
): { offset: number; value: number } {
  const denom = yMinus - 2 * y0 + yPlus;
  if (denom === 0 || !Number.isFinite(denom)) return { offset: 0, value: y0 };
  const offset = Math.max(-0.5, Math.min(0.5, (yMinus - yPlus) / (2 * denom)));
  return { offset, value: y0 - ((yMinus - yPlus) * offset) / 4 };
}

/**
 * Highest (or lowest) value of `values` within the time window, refined to
 * sub-frame precision. Null samples (e.g. inside unfilled gaps) are skipped.
 * Returns null if the window holds no data.
 */
export function findPeak(
  values: readonly (number | null)[],
  times: readonly number[],
  { fromSec = -Infinity, toSec = Infinity, mode = 'max' }: PeakOptions = {},
): Peak | null {
  const sign = mode === 'max' ? 1 : -1;
  const inWindow = (i: number) =>
    i >= 0 && i < values.length && values[i] != null && times[i]! >= fromSec && times[i]! <= toSec;

  let best = -1;
  let first = -1;
  let last = -1;
  for (let i = 0; i < values.length; i++) {
    if (!inWindow(i)) continue;
    if (first < 0) first = i;
    last = i;
    if (best < 0 || sign * values[i]! > sign * values[best]!) best = i;
  }
  if (best < 0) return null;

  const y0 = values[best]!;
  const atWindowEdge = best === first || best === last;
  if (atWindowEdge || !inWindow(best - 1) || !inWindow(best + 1)) {
    return { index: best, timeSec: times[best]!, value: y0, refined: false, atWindowEdge };
  }
  const v = parabolicVertex(sign * values[best - 1]!, sign * y0, sign * values[best + 1]!);
  const halfStep = (times[best + 1]! - times[best - 1]!) / 2;
  return {
    index: best,
    timeSec: times[best]! + v.offset * halfStep,
    value: sign * v.value,
    refined: true,
    atWindowEdge: false,
  };
}
