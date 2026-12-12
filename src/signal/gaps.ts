/**
 * Gap detection and short-gap filling.
 *
 * A gap is a run of consecutive frames with no data. Gaps are measured in
 * time, not frames, so the same limit means the same thing at 30 and 240 fps:
 *
 *   gap duration = (number of missing frames) × (frame interval)
 *
 * e.g. with the default 30 ms limit (see pose.ts), up to 7 missing frames are
 * filled at 240 fps and none at 30 fps. Pass real-time seconds (time.ts). Only interior gaps (data on both sides) are
 * filled, by straight-line interpolation; gaps at the start or end of the
 * clip, and gaps longer than the limit, are left empty and reported.
 */

export interface Gap {
  /** First missing frame index. */
  start: number;
  /** Last missing frame index (inclusive). */
  end: number;
  durationSec: number;
  /** True if the gap touches the start or end of the clip (nothing to interpolate from). */
  atEdge: boolean;
  /** True if the gap was filled by interpolation. */
  filled: boolean;
}

/** Median spacing of `times` (robust to the odd irregular frame). */
export function frameInterval(times: readonly number[]): number {
  if (times.length < 2) return 0;
  const diffs = times
    .slice(1)
    .map((t, i) => t - times[i]!)
    .sort((a, b) => a - b);
  return diffs[diffs.length >> 1]!;
}

/** Find every run of missing frames and decide which ones are short enough to fill. */
export function findGaps(
  present: readonly boolean[],
  times: readonly number[],
  maxGapSec: number,
): Gap[] {
  const dt = frameInterval(times);
  const gaps: Gap[] = [];
  let i = 0;
  while (i < present.length) {
    if (present[i]) {
      i++;
      continue;
    }
    const start = i;
    while (i < present.length && !present[i]) i++;
    const end = i - 1;
    const atEdge = start === 0 || end === present.length - 1;
    const durationSec = (end - start + 1) * dt;
    gaps.push({
      start,
      end,
      durationSec,
      atEdge,
      filled: !atEdge && durationSec <= maxGapSec + 1e-9,
    });
  }
  return gaps;
}

/**
 * Linearly interpolate `values` across the gaps marked `filled`, using the
 * nearest present sample on each side and the frame times.
 */
export function interpolateGaps(
  values: readonly (number | null)[],
  times: readonly number[],
  gaps: readonly Gap[],
): (number | null)[] {
  const out = [...values];
  for (const g of gaps) {
    if (!g.filled) continue;
    const a = g.start - 1;
    const b = g.end + 1;
    const va = values[a];
    const vb = values[b];
    if (va == null || vb == null) continue;
    const ta = times[a]!;
    const span = times[b]! - ta;
    for (let i = g.start; i <= g.end; i++) {
      out[i] = va + ((vb - va) * (times[i]! - ta)) / span;
    }
  }
  return out;
}
