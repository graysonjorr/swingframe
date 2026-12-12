/**
 * Lead / back side. A right-handed hitter's lead side (towards the pitcher)
 * is their LEFT side; a left-handed hitter's lead side is their RIGHT side.
 * Metric code never says left or right: it asks for lead or back here.
 */
import { LM } from '../pose/skeleton';
import type { Handedness } from '../model/types';

export type Joint =
  'shoulder' | 'elbow' | 'wrist' | 'hip' | 'knee' | 'ankle' | 'heel' | 'foot_index';
export type BodySide = 'lead' | 'back';

/** MediaPipe landmark index of `joint` on the `which` side of a `handedness` hitter. */
export function side(handedness: Handedness, which: BodySide, joint: Joint): number {
  const left = (handedness === 'R') === (which === 'lead');
  return LM[`${left ? 'left' : 'right'}_${joint}`];
}

/** +1 for right-handed, −1 for left-handed: makes "rotating toward the pitcher" positive for both. */
export const handSign = (handedness: Handedness): 1 | -1 => (handedness === 'R' ? 1 : -1);
