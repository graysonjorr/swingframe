import { describe, expect, it } from 'vitest';
import {
  LANDMARK_COUNT,
  LM,
  POSE_CONNECTIONS,
  connectionSide,
  isFaceLandmark,
  landmarkSide,
} from './skeleton';

describe('BlazePose topology', () => {
  it('has 33 landmarks and 35 connections', () => {
    expect(LANDMARK_COUNT).toBe(33);
    expect(POSE_CONNECTIONS).toHaveLength(35);
  });

  it('only references valid landmark indices', () => {
    for (const [a, b] of POSE_CONNECTIONS) {
      expect(a).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThan(LANDMARK_COUNT);
    }
  });

  it('maps key landmark names to the documented indices', () => {
    expect(LM.nose).toBe(0);
    expect(LM.left_shoulder).toBe(11);
    expect(LM.right_hip).toBe(24);
    expect(LM.right_foot_index).toBe(32);
  });

  it('classifies sides anatomically', () => {
    expect(landmarkSide(LM.nose)).toBe('center');
    expect(landmarkSide(LM.left_eye_inner)).toBe('left');
    expect(landmarkSide(LM.mouth_right)).toBe('right');
    expect(landmarkSide(LM.left_knee)).toBe('left');
    expect(landmarkSide(LM.right_wrist)).toBe('right');
    expect(() => landmarkSide(33)).toThrow(RangeError);
  });

  it('treats cross-body bones as center', () => {
    expect(connectionSide([LM.left_shoulder, LM.right_shoulder])).toBe('center');
    expect(connectionSide([LM.left_hip, LM.left_knee])).toBe('left');
    expect(connectionSide([LM.right_elbow, LM.right_wrist])).toBe('right');
  });

  it('identifies face landmarks', () => {
    expect(isFaceLandmark(LM.mouth_right)).toBe(true);
    expect(isFaceLandmark(LM.left_shoulder)).toBe(false);
  });
});
