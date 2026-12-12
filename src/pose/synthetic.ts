/**
 * Synthetic BlazePose skeletons for unit tests: an upright figure with known
 * position and size, so tracking and metric code can be checked against
 * exact answers.
 */
import { LANDMARK_COUNT, LM } from './skeleton';
import type { NormalizedPoint, PoseCandidate, RawPoseFrame } from './types';

/** Template: [dx, dy] in units of body height; dy = 0 top of head, 1 floor. */
const TEMPLATE: Record<number, [number, number]> = {
  [LM.nose]: [0, 0.06],
  [LM.left_shoulder]: [0.12, 0.18],
  [LM.right_shoulder]: [-0.12, 0.18],
  [LM.left_elbow]: [0.15, 0.32],
  [LM.right_elbow]: [-0.15, 0.32],
  [LM.left_wrist]: [0.15, 0.45],
  [LM.right_wrist]: [-0.15, 0.45],
  [LM.left_hip]: [0.08, 0.5],
  [LM.right_hip]: [-0.08, 0.5],
  [LM.left_knee]: [0.08, 0.72],
  [LM.right_knee]: [-0.08, 0.72],
  [LM.left_ankle]: [0.08, 0.93],
  [LM.right_ankle]: [-0.08, 0.93],
  [LM.left_heel]: [0.08, 0.96],
  [LM.right_heel]: [-0.08, 0.96],
  [LM.left_foot_index]: [0.12, 0.98],
  [LM.right_foot_index]: [-0.12, 0.98],
};

export interface PersonSpec {
  /** Horizontal centre, normalized (0–1). */
  cx: number;
  /** Top of head, normalized. */
  top?: number;
  /** Body height as a fraction of frame height. */
  height?: number;
  visibility?: number;
  aspect?: number;
}

/** 33 landmarks for an upright person. Unlisted landmarks (face, hands) sit near their parent. */
export function person({
  cx,
  top = 0.1,
  height = 0.8,
  visibility = 0.95,
  aspect = 16 / 9,
}: PersonSpec): NormalizedPoint[] {
  return Array.from({ length: LANDMARK_COUNT }, (_, i) => {
    const parent =
      i <= LM.mouth_right
        ? LM.nose
        : i >= LM.left_pinky && i <= LM.right_thumb
          ? LM.left_wrist + (i % 2 ? 0 : 1)
          : i;
    const [dx, dy] = TEMPLATE[parent] ?? [0, 0.5];
    return { x: cx + (dx * height) / aspect, y: top + dy * height, z: 0, visibility };
  });
}

export const candidate = (spec: PersonSpec): PoseCandidate => {
  const landmarks = person(spec);
  return { landmarks, worldLandmarks: landmarks.map((p) => ({ ...p })) };
};

/** Raw frames at `fps`, each containing the given people (in the given order). */
export function rawFrames(fps: number, people: PersonSpec[][]): RawPoseFrame[] {
  return people.map((specs, index) => ({
    index,
    timeSec: (index + 0.5) / fps,
    candidates: specs.map(candidate),
  }));
}
