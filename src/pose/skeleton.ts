/**
 * BlazePose 33-landmark topology (as used by MediaPipe PoseLandmarker).
 * Kept as plain data so analysis code and tests don't depend on the
 * MediaPipe bundle. Note: "left"/"right" are the athlete's anatomical sides,
 * not the image's.
 */
export const LANDMARK_NAMES = [
  'nose',
  'left_eye_inner',
  'left_eye',
  'left_eye_outer',
  'right_eye_inner',
  'right_eye',
  'right_eye_outer',
  'left_ear',
  'right_ear',
  'mouth_left',
  'mouth_right',
  'left_shoulder',
  'right_shoulder',
  'left_elbow',
  'right_elbow',
  'left_wrist',
  'right_wrist',
  'left_pinky',
  'right_pinky',
  'left_index',
  'right_index',
  'left_thumb',
  'right_thumb',
  'left_hip',
  'right_hip',
  'left_knee',
  'right_knee',
  'left_ankle',
  'right_ankle',
  'left_heel',
  'right_heel',
  'left_foot_index',
  'right_foot_index',
] as const;

export type LandmarkName = (typeof LANDMARK_NAMES)[number];

/** Index lookup by name, e.g. LM.left_hip === 23. */
export const LM = Object.fromEntries(LANDMARK_NAMES.map((n, i) => [n, i])) as Record<
  LandmarkName,
  number
>;

export const LANDMARK_COUNT = LANDMARK_NAMES.length;

/** Bone connections, identical to PoseLandmarker.POSE_CONNECTIONS. */
export const POSE_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 7], [0, 4], [4, 5], [5, 6], [6, 8], [9, 10],
  [11, 12], [11, 13], [13, 15], [15, 17], [15, 19], [15, 21], [17, 19],
  [12, 14], [14, 16], [16, 18], [16, 20], [16, 22], [18, 20],
  [11, 23], [12, 24], [23, 24], [23, 25], [24, 26], [25, 27], [26, 28],
  [27, 29], [28, 30], [29, 31], [30, 32], [27, 31], [28, 32],
]; // prettier-ignore

export type Side = 'left' | 'right' | 'center';

export function landmarkSide(index: number): Side {
  const name = LANDMARK_NAMES[index];
  if (name === undefined) throw new RangeError(`No landmark with index ${index}`);
  if (name.startsWith('left_') || name === 'mouth_left') return 'left';
  if (name.startsWith('right_') || name === 'mouth_right') return 'right';
  return 'center';
}

/** A bone is on one side only if both endpoints are; cross-body bones are 'center'. */
export function connectionSide([a, b]: readonly [number, number]): Side {
  const sa = landmarkSide(a);
  return sa === landmarkSide(b) ? sa : 'center';
}

/** Face landmarks (0–10) — drawn smaller; not used for swing mechanics. */
export const isFaceLandmark = (index: number): boolean => index <= LM.mouth_right;
