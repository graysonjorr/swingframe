/**
 * One swing, end to end: phases (auto-detected, with the user's corrections)
 * and the mechanics measured from them. Pure: the UI calls this whenever the
 * track, the handedness or a phase correction changes.
 */
import { computeMechanics } from '../metrics/mechanics';
import type { MechanicsOutput } from '../metrics/mechanics';
import type { CameraView, Handedness, PhaseEvents, PhaseName } from '../model/types';
import { PHASE_ORDER } from '../model/types';
import { CORE_PHASES, detectPhases, orderViolations } from '../phases/detect';
import type { PhaseDetection } from '../phases/detect';
import type { PoseTrack } from '../pose/types';

/**
 * Phases the user set by hand, as frame indices. Frames (not times) so a
 * correction survives a change of the slow-motion setting, which re-times
 * every frame.
 */
export type PhaseCorrections = Partial<Record<PhaseName, number>>;

export interface SwingAnalysis {
  handedness: Handedness;
  /** Auto-detection as it came out, before corrections. */
  detection: PhaseDetection;
  /** Auto phases with the user's corrections applied; needsReview recomputed. */
  phases: PhaseEvents;
  mechanics: MechanicsOutput;
}

/** Why a set of phases needs review: out of order, or a core phase missing. Empty if fine. */
export function reviewReasons(events: PhaseEvents['events']): string[] {
  const reasons: string[] = [];
  const bad = orderViolations(events);
  if (bad.length) reasons.push(`Out of order: ${bad.map(phaseLabel).join(', ')}.`);
  const missing = CORE_PHASES.filter((n) => !events[n]);
  if (missing.length) reasons.push(`Not found: ${missing.map(phaseLabel).join(', ')}.`);
  return reasons;
}

/** Apply corrections (frame indices) to auto-detected phases, timed by `realTimes`. */
export function applyCorrections(
  auto: PhaseEvents,
  corrections: PhaseCorrections,
  realTimes: readonly number[],
): PhaseEvents {
  const events = { ...auto.events };
  for (const name of PHASE_ORDER) {
    const i = corrections[name];
    if (i == null || realTimes[i] == null) continue;
    events[name] = { timeMs: realTimes[i]! * 1000, source: 'user' };
  }
  return { events, needsReview: reviewReasons(events).length > 0 };
}

/** Frame whose real time is closest to `timeMs`. */
export function frameAtMs(realTimes: readonly number[], timeMs: number): number {
  let best = 0;
  for (let i = 1; i < realTimes.length; i++) {
    if (Math.abs(realTimes[i]! * 1000 - timeMs) < Math.abs(realTimes[best]! * 1000 - timeMs)) {
      best = i;
    }
  }
  return best;
}

export function analyzeSwing(
  track: Pick<PoseTrack, 'filled' | 'smoothed' | 'realTimes' | 'videoWidth' | 'videoHeight'>,
  handedness: Handedness,
  corrections: PhaseCorrections = {},
  view: CameraView = 'open_side',
): SwingAnalysis {
  const detection = detectPhases({
    filled: track.filled,
    realTimes: track.realTimes,
    handedness,
    videoWidth: track.videoWidth,
    videoHeight: track.videoHeight,
  });
  const phases = applyCorrections(detection.phases, corrections, track.realTimes);
  const mechanics = computeMechanics({
    filled: track.filled,
    smoothed: track.smoothed,
    realTimes: track.realTimes,
    handedness,
    phases,
    videoWidth: track.videoWidth,
    videoHeight: track.videoHeight,
    view,
  });
  return { handedness, detection, phases, mechanics };
}

const LABELS: Record<PhaseName, string> = {
  stance: 'Stance',
  loadStart: 'Load start',
  strideStart: 'Stride start',
  footPlant: 'Foot plant',
  launch: 'Launch',
  contact: 'Contact',
  followThrough: 'Follow-through',
};
export const phaseLabel = (n: PhaseName): string => LABELS[n];
