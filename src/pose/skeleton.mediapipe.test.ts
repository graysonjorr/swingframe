import { PoseLandmarker } from '@mediapipe/tasks-vision';
import { expect, it } from 'vitest';
import { POSE_CONNECTIONS } from './skeleton';

it('matches MediaPipe PoseLandmarker.POSE_CONNECTIONS exactly', () => {
  const theirs = PoseLandmarker.POSE_CONNECTIONS.map((c) => [c.start, c.end]);
  expect(POSE_CONNECTIONS.map(([a, b]) => [a, b])).toEqual(theirs);
});
