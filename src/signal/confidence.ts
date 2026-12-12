/**
 * Per-metric confidence from landmark visibility.
 *
 * Policy: low-visibility landmarks are NOT deleted. They stay in the data
 * with a smaller weight in the smoothing fit (see pose.ts), and any metric
 * that depends on them in its time window is flagged 'low'. Deleting them
 * would throw away most of the hands near contact (wrists blur) and of the
 * far side of the body, leaving gaps instead of a usable, flagged estimate.
 *
 * For the landmarks a metric uses, over the frames of its window:
 *
 *   unavailable  if more than MAX_MISSING_FRACTION of those frames have no
 *                pose at all (unfilled gap), or the window is empty
 *   low          if any frame is missing or has uncertain left/right labels
 *                (side-dependent metrics leave those frames out), or more than MAX_LOW_FRACTION of
 *                landmark samples have visibility < VISIBILITY_THRESHOLD,
 *                were interpolated, or have uncertain left/right labels
 *   ok           otherwise
 */
import type { PoseFrame } from '../pose/types';

/** Visibility below this counts as "the model was unsure". */
export const VISIBILITY_THRESHOLD = 0.5;
/** More than this fraction of unsure or interpolated samples → 'low'. */
export const MAX_LOW_FRACTION = 0.25;
/** More than this fraction of frames without a pose → 'unavailable'. */
export const MAX_MISSING_FRACTION = 0.5;

export type Confidence = 'ok' | 'low' | 'unavailable';

export interface WindowConfidence {
  confidence: Confidence;
  /** Mean visibility of the landmarks over the frames that have them. */
  meanVisibility: number;
  /** Fraction of landmark samples below the visibility threshold, interpolated or with uncertain labels. */
  lowFraction: number;
  /** Fraction of frames in the window with no pose. */
  missingFraction: number;
  /** Plain-English reason when confidence isn't 'ok'. */
  note?: string;
}

/**
 * Confidence for a metric using `landmarks` over frames `from`..`to`
 * (inclusive indices). Pass gap-filled frames: interpolated frames are
 * recognised by `interpolated: true`.
 */
export function windowConfidence(
  frames: readonly PoseFrame[],
  landmarks: readonly number[],
  from: number,
  to: number,
  key: 'landmarks' | 'worldLandmarks' = 'worldLandmarks',
): WindowConfidence {
  const lo = Math.max(0, Math.ceil(from));
  const hi = Math.min(frames.length - 1, Math.floor(to));
  const total = hi - lo + 1;
  if (total <= 0 || landmarks.length === 0) {
    return {
      confidence: 'unavailable',
      meanVisibility: 0,
      lowFraction: 1,
      missingFraction: 1,
      note: 'No frames in the window.',
    };
  }

  let missing = 0;
  let unsure = 0;
  let samples = 0;
  let low = 0;
  let visSum = 0;
  for (let i = lo; i <= hi; i++) {
    const f = frames[i]!;
    const pts = f[key];
    if (!pts) {
      missing++;
      continue;
    }
    if (f.labelsUncertain) unsure++;
    for (const li of landmarks) {
      const v = pts[li]?.visibility ?? 0;
      samples++;
      visSum += v;
      if (f.interpolated || f.labelsUncertain || v < VISIBILITY_THRESHOLD) low++;
    }
  }
  const missingFraction = missing / total;
  const lowFraction = samples ? low / samples : 1;
  const meanVisibility = samples ? visSum / samples : 0;
  const pct = (x: number) => `${Math.round(x * 100)}%`;

  if (missingFraction > MAX_MISSING_FRACTION || samples === 0) {
    return {
      confidence: 'unavailable',
      meanVisibility,
      lowFraction,
      missingFraction,
      note: `Athlete not found in ${pct(missingFraction)} of the frames needed.`,
    };
  }
  if (missing > 0 || unsure > 0 || lowFraction > MAX_LOW_FRACTION) {
    const reasons = [
      missing > 0 ? `athlete missing in ${missing} of ${total} frames` : '',
      unsure > 0 ? `left/right labels uncertain in ${unsure} of ${total} frames` : '',
      lowFraction > MAX_LOW_FRACTION
        ? `${pct(lowFraction)} of joint positions uncertain or interpolated`
        : '',
    ].filter(Boolean);
    return {
      confidence: 'low',
      meanVisibility,
      lowFraction,
      missingFraction,
      note: reasons.join('; ') + '.',
    };
  }
  return { confidence: 'ok', meanVisibility, lowFraction, missingFraction };
}
