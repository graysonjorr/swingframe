import { describe, expect, it } from 'vitest';
import { person } from '../pose/synthetic';
import type { PoseFrame } from '../pose/types';
import { cleanPoseFrames } from './pose';

/** Frames at `fps` of a person drifting right; null entries = athlete missing. */
function frames(fps: number, present: boolean[]): PoseFrame[] {
  return present.map((p, i) => {
    const lm = person({ cx: 0.3 + 0.01 * i });
    return {
      index: i,
      timeSec: (i + 0.5) / fps,
      landmarks: p ? lm : null,
      worldLandmarks: p ? lm.map((q) => ({ ...q })) : null,
      candidateIndex: p ? 0 : -1,
    };
  });
}

describe('cleanPoseFrames', () => {
  it('fills a short gap with interpolated, low-confidence landmarks', () => {
    const input = frames(30, [true, true, false, false, true, true]);
    const { frames: out, filledFrames, gaps } = cleanPoseFrames(input);
    expect(filledFrames).toBe(2);
    expect(gaps).toHaveLength(1);
    expect(out[2]!.interpolated).toBe(true);
    expect(out[2]!.landmarks![0]!.x).toBeCloseTo(person({ cx: 0.32 })[0]!.x);
    expect(out[2]!.landmarks![0]!.visibility).toBeLessThan(0.5);
    expect(out[2]!.worldLandmarks).toHaveLength(33);
  });

  it('leaves long gaps empty', () => {
    const input = frames(30, [true, false, false, false, false, true]);
    const { frames: out, filledFrames } = cleanPoseFrames(input);
    expect(filledFrames).toBe(0);
    expect(out.slice(1, 5).every((f) => f.landmarks === null && !f.interpolated)).toBe(true);
  });

  it('keeps smooth motion unchanged and visibility intact', () => {
    const input = frames(240, new Array(40).fill(true));
    const { frames: out } = cleanPoseFrames(input);
    out.forEach((f, i) => {
      expect(f.landmarks![11]!.x).toBeCloseTo(input[i]!.landmarks![11]!.x, 9);
      expect(f.landmarks![11]!.visibility).toBe(input[i]!.landmarks![11]!.visibility);
      expect(f.interpolated).toBe(false);
    });
  });

  it('does not modify its input', () => {
    const input = frames(30, [true, false, true]);
    const before = JSON.stringify(input);
    cleanPoseFrames(input);
    expect(JSON.stringify(input)).toBe(before);
  });
});
