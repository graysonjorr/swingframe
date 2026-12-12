import { describe, expect, it } from 'vitest';
import { LM } from '../pose/skeleton';
import { person } from '../pose/synthetic';
import type { PoseFrame } from '../pose/types';
import { windowConfidence } from './confidence';

const KNEE = [LM.left_hip, LM.left_knee, LM.left_ankle];

function frames(
  n: number,
  opts: { vis?: (i: number) => number; missing?: number[]; interp?: number[] } = {},
): PoseFrame[] {
  return Array.from({ length: n }, (_, i) => {
    const lm = person({ cx: 0.5, visibility: opts.vis?.(i) ?? 0.9 });
    const gone = opts.missing?.includes(i);
    return {
      index: i,
      timeSec: i / 240,
      landmarks: gone ? null : lm,
      worldLandmarks: gone ? null : lm.map((p) => ({ ...p })),
      candidateIndex: gone ? -1 : 0,
      interpolated: opts.interp?.includes(i) ?? false,
    };
  });
}

describe('windowConfidence', () => {
  it('is ok when the landmarks are clearly visible', () => {
    const c = windowConfidence(frames(20), KNEE, 0, 19);
    expect(c.confidence).toBe('ok');
    expect(c.meanVisibility).toBeCloseTo(0.9);
    expect(c.note).toBeUndefined();
  });

  it('is low, not deleted, when the model is unsure in much of the window', () => {
    const c = windowConfidence(frames(20, { vis: (i) => (i < 8 ? 0.3 : 0.9) }), KNEE, 0, 19);
    expect(c.confidence).toBe('low');
    expect(c.lowFraction).toBeCloseTo(0.4);
    expect(c.note).toContain('40%');
  });

  it('tolerates a few unsure frames', () => {
    const c = windowConfidence(frames(20, { vis: (i) => (i < 3 ? 0.3 : 0.9) }), KNEE, 0, 19);
    expect(c.confidence).toBe('ok');
  });

  it('counts interpolated frames as uncertain', () => {
    const c = windowConfidence(frames(20, { interp: [0, 1, 2, 3, 4, 5, 6] }), KNEE, 0, 19);
    expect(c.confidence).toBe('low');
  });

  it('is low when any frame is missing, unavailable when most are', () => {
    expect(windowConfidence(frames(20, { missing: [5] }), KNEE, 0, 19).confidence).toBe('low');
    const gone = Array.from({ length: 15 }, (_, i) => i);
    const c = windowConfidence(frames(20, { missing: gone }), KNEE, 0, 19);
    expect(c.confidence).toBe('unavailable');
    expect(c.missingFraction).toBeCloseTo(0.75);
  });

  it('is low when any frame has uncertain left/right labels', () => {
    const f = frames(40).map((x, i) => (i === 10 ? { ...x, labelsUncertain: true } : x));
    const c = windowConfidence(f, KNEE, 0, 39);
    expect(c.confidence).toBe('low');
    expect(c.note).toContain('left/right labels uncertain in 1 of 40');
  });

  it('only looks inside the window', () => {
    const f = frames(40, { vis: (i) => (i < 20 ? 0.1 : 0.9) });
    expect(windowConfidence(f, KNEE, 20, 39).confidence).toBe('ok');
    expect(windowConfidence(f, KNEE, 0, 19).confidence).toBe('low');
  });

  it('is unavailable for an empty window', () => {
    expect(windowConfidence(frames(5), KNEE, 10, 20).confidence).toBe('unavailable');
  });
});
