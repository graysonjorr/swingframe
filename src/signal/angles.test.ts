import { describe, expect, it } from 'vitest';
import { smoothAngle, unwrapDegrees } from './angles';
import { findPeak } from './peaks';

/** atan2-style wrap into (−180, 180]. */
const wrap = (deg: number) => {
  const r = deg - 360 * Math.floor((deg + 180) / 360);
  return r === -180 ? 180 : r;
};
const OPTS = { windowSec: 0.08, order: 2 };

describe('unwrapDegrees', () => {
  it('removes 360° jumps in both directions', () => {
    expect(unwrapDegrees([170, 179, -175, -160])).toEqual([170, 179, 185, 200]);
    expect(unwrapDegrees([-170, -179, 175, 160])).toEqual([-170, -179, -185, -200]);
  });

  it('unwraps through several full turns', () => {
    const truth = Array.from({ length: 100 }, (_, i) => i * 25);
    const out = unwrapDegrees(truth.map(wrap));
    out.forEach((v, i) => expect(v).toBeCloseTo(truth[i]! - truth[0]!, 9));
  });

  it('keeps nulls and continues across them', () => {
    expect(unwrapDegrees([170, null, -170, null])).toEqual([170, null, 190, null]);
  });
});

describe('smoothAngle', () => {
  it('recovers a constant 600 deg/s rotation through ±180°', () => {
    const fps = 240;
    const times = Array.from({ length: 240 }, (_, i) => i / fps);
    const truth = times.map((t) => -150 + 600 * t); // passes 180° several times
    const { deg, degPerSec } = smoothAngle(truth.map(wrap), times, OPTS);
    deg.forEach((v, i) => expect(v).toBeCloseTo(truth[i]!, 6));
    degPerSec.forEach((v) => expect(v).toBeCloseTo(600, 6));
  });

  it('reports the same speed for clockwise rotation', () => {
    const times = Array.from({ length: 120 }, (_, i) => i / 120);
    const { degPerSec } = smoothAngle(
      times.map((t) => wrap(100 - 600 * t)),
      times,
      OPTS,
    );
    degPerSec.forEach((v) => expect(v).toBeCloseTo(-600, 6));
  });

  it('adds no lag: a clean peak stays exactly in place', () => {
    const times = Array.from({ length: 240 }, (_, i) => i / 240);
    const truth = times.map((t) => 60 * Math.sin(2 * Math.PI * 3 * t)); // peak at 1/12 s
    const peak = findPeak(smoothAngle(truth, times, OPTS).deg, times, { toSec: 0.2 })!;
    expect(peak.timeSec).toBeCloseTo(1 / 12, 6);
  });

  it('reduces noise and keeps a swing-like peak within one frame (200 noise seeds)', () => {
    const fps = 240;
    const dt = 1 / fps;
    const times = Array.from({ length: 240 }, (_, i) => i * dt);
    // 40 ms-wide pulse peaking between frames, like a rotation-speed peak.
    const at = 0.0851;
    const truth = times.map((t) => 60 * Math.exp(-(((t - at) / 0.04) ** 2)));
    const rms = (a: readonly (number | null)[]) =>
      Math.sqrt(a.reduce<number>((s, v, i) => s + (v! - truth[i]!) ** 2, 0) / a.length);

    let rawShiftSum = 0;
    let smoothShiftSum = 0;
    for (let s = 1; s <= 200; s++) {
      let seed = s * 7919; // deterministic Park–Miller noise, ±4°
      const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
      const noisy = truth.map((v) => v + 4 * rand());
      const { deg } = smoothAngle(noisy, times, OPTS);
      expect(rms(deg)).toBeLessThan(0.6 * rms(noisy));
      const shift = Math.abs(findPeak(deg, times)!.timeSec - at);
      expect(shift).toBeLessThanOrEqual(dt);
      smoothShiftSum += shift;
      rawShiftSum += Math.abs(findPeak(noisy, times)!.timeSec - at);
    }
    expect(smoothShiftSum).toBeLessThan(0.5 * rawShiftSum);
  });
});
