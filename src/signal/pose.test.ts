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
    const input = frames(240, [true, true, false, false, true, true]);
    const { frames: out, filledFrames, gaps } = cleanPoseFrames(input);
    expect(filledFrames).toBe(2);
    expect(gaps).toHaveLength(1);
    expect(out[2]!.interpolated).toBe(true);
    expect(out[2]!.landmarks![0]!.x).toBeCloseTo(person({ cx: 0.32 })[0]!.x);
    expect(out[2]!.landmarks![0]!.visibility).toBeLessThan(0.5);
    expect(out[2]!.worldLandmarks).toHaveLength(33);
  });

  it('fills up to 30 ms: 7 frames at 240 fps but not 8, and nothing at 30 fps', () => {
    const at240 = (missing: number) =>
      cleanPoseFrames(frames(240, [true, ...new Array(missing).fill(false), true])).filledFrames;
    expect(at240(7)).toBe(7);
    expect(at240(8)).toBe(0);
    expect(cleanPoseFrames(frames(30, [true, false, true])).filledFrames).toBe(0);
  });

  it('measures gaps in real time for slowed-down slo-mo', () => {
    // 240 fps capture exported at 30 fps: each sampled frame is 4.2 ms of real time.
    const input = frames(30, [true, true, false, false, true, true]);
    expect(cleanPoseFrames(input).filledFrames).toBe(0);
    const slo = cleanPoseFrames(input, undefined, { timeScale: 0.125 });
    expect(slo.filledFrames).toBe(2);
    expect(slo.realTimes[1]).toBeCloseTo(1.5 / 240);
  });

  it('returns gap-filled but unsmoothed frames for angle metrics', () => {
    // A jittery point: smoothing changes it, `filled` keeps it as detected.
    const input: PoseFrame[] = frames(240, new Array(30).fill(true)).map((f, i) => ({
      ...f,
      landmarks: f.landmarks!.map((p, k) => (k === 11 ? { ...p, x: p.x + (i % 2 ? 0.01 : 0) } : p)),
    }));
    input[15] = { ...input[15]!, landmarks: null, worldLandmarks: null, candidateIndex: -1 };
    const { frames: out, filled } = cleanPoseFrames(input);
    expect(filled[10]!.landmarks![11]!.x).toBe(input[10]!.landmarks![11]!.x);
    expect(out[10]!.landmarks![11]!.x).not.toBeCloseTo(input[10]!.landmarks![11]!.x, 4);
    expect(filled[15]!.interpolated).toBe(true);
    expect(filled[15]!.landmarks![11]!.x).toBeCloseTo(
      (input[14]!.landmarks![11]!.x + input[16]!.landmarks![11]!.x) / 2,
      9,
    );
  });

  it('corrects left/right swaps before filling and smoothing', () => {
    const input = frames(240, new Array(20).fill(true));
    const swapLegs = (f: PoseFrame): PoseFrame => {
      // The model swaps whole legs: hip, knee, ankle, heel, foot (23–32).
      // Image and 3D labels swap together.
      const lm = [...f.landmarks!];
      const w = [...f.worldLandmarks!];
      for (let k = 23; k <= 31; k += 2) {
        [lm[k], lm[k + 1]] = [lm[k + 1]!, lm[k]!];
        [w[k], w[k + 1]] = [w[k + 1]!, w[k]!];
      }
      return { ...f, landmarks: lm, worldLandmarks: w };
    };
    input[8] = swapLegs(input[8]!);
    const r = cleanPoseFrames(input);
    expect(r.swappedFrames).toBe(1);
    expect(r.filled[8]!.landmarks![27]!.x).toBe(input[7]!.landmarks![27]!.x + 0.01);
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
