/**
 * Where the swing is in the clip, before handedness is known: phase
 * detection is tried as a right- and a left-handed hitter. A swing turns the
 * hips toward the pitcher, which reads as a positive turn only under the
 * right handedness; under the wrong one, the detector latches onto some other
 * turn, often the body turning back after the follow-through, which can be
 * just as fast. What tells them apart is the hands: the bat swing is by far
 * the fastest hand movement (10+ m/s hip-relative on real clips, against
 * 4–7 m/s for the wrong reading). So the reading with the faster hands after
 * launch wins, then the faster hip turn. This is also a first guess at
 * handedness.
 */
import type { Handedness } from '../model/types';
import { detectPhases } from './detect';
import type { PhaseDetection, PhaseInput } from './detect';

export interface SwingGuess {
  handedness: Handedness;
  detection: PhaseDetection;
  /** Frame range of the swing: 0.5 s before stride start (or launch) to follow-through. */
  fromIndex: number;
  toIndex: number;
}

/** Seconds of lead-in before stride start (or launch) counted as part of the swing. */
const LEAD_IN_SEC = 0.5;

const better = (a: PhaseDetection, b: PhaseDetection): boolean => {
  const ha = a.swing!.handPeakMps ?? 0;
  const hb = b.swing!.handPeakMps ?? 0;
  if (Math.abs(ha - hb) > 1e-9) return ha > hb;
  return a.swing!.pelvisPeakDegPerSec > b.swing!.pelvisPeakDegPerSec;
};

export function findSwing(input: Omit<PhaseInput, 'handedness'>): SwingGuess | null {
  let best: { handedness: Handedness; detection: PhaseDetection } | null = null;
  for (const handedness of ['R', 'L'] as const) {
    const detection = detectPhases({ ...input, handedness });
    if (!detection.swing) continue;
    if (!best || better(detection, best.detection)) best = { handedness, detection };
  }
  if (!best) return null;
  const e = best.detection.phases.events;
  const sec = (ms: number | undefined) => (ms == null ? null : ms / 1000);
  const start = sec((e.strideStart ?? e.launch)?.timeMs) ?? best.detection.swing!.pelvisPeakSec;
  const end =
    sec((e.followThrough ?? e.contact)?.timeMs) ?? best.detection.swing!.pelvisPeakSec + 0.3;
  const times = input.realTimes;
  let fromIndex = times.findIndex((t) => t >= start - LEAD_IN_SEC);
  if (fromIndex < 0) fromIndex = 0;
  let toIndex = times.length - 1;
  while (toIndex > fromIndex && times[toIndex]! > end) toIndex--;
  return { ...best, fromIndex, toIndex };
}
