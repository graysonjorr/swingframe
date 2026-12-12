import { describe, expect, it } from 'vitest';
import { person } from '../pose/synthetic';
import type { PoseFrame } from '../pose/types';
import { decodeLandmarks, encodeLandmarks, landmarkBlobBytes } from './landmarks';

function frames(n: number, missing: number[] = []): PoseFrame[] {
  return Array.from({ length: n }, (_, i) => {
    const lm = person({ cx: 0.3 + 0.001 * i });
    const gone = missing.includes(i);
    return {
      index: i,
      timeSec: (i + 0.5) / 240,
      landmarks: gone ? null : lm,
      worldLandmarks: gone ? null : lm.map((p) => ({ ...p, z: -0.1 * p.y })),
      candidateIndex: gone ? -1 : i % 3,
    };
  });
}

describe('landmark storage', () => {
  it('round-trips frames, including missing ones, at float32 precision', () => {
    const input = frames(20, [3, 4, 19]);
    const out = decodeLandmarks(encodeLandmarks('s1', input));
    expect(out).toHaveLength(20);
    out.forEach((f, i) => {
      const src = input[i]!;
      expect(f.timeSec).toBe(src.timeSec);
      expect(f.candidateIndex).toBe(src.candidateIndex);
      if (!src.landmarks) {
        expect(f.landmarks).toBeNull();
        expect(f.worldLandmarks).toBeNull();
        return;
      }
      f.landmarks!.forEach((p, j) => {
        expect(p.x).toBeCloseTo(src.landmarks![j]!.x, 6);
        expect(p.visibility).toBeCloseTo(src.landmarks![j]!.visibility, 6);
      });
      expect(f.worldLandmarks![30]!.z).toBeCloseTo(src.worldLandmarks![30]!.z, 6);
    });
  });

  it('stores 5 s of 240 fps pose data in about 1.3 MB', () => {
    const bytes = landmarkBlobBytes(encodeLandmarks('s1', frames(1200)));
    expect(bytes).toBeLessThan(1.4e6);
    expect(bytes).toBeGreaterThan(1.2e6);
  });

  it('rejects data from an unknown format version', () => {
    const blob = { ...encodeLandmarks('s1', frames(2)), version: 99 };
    expect(() => decodeLandmarks(blob)).toThrow(/version 99/);
  });
});
