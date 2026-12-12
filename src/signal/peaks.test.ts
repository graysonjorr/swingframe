import { describe, expect, it } from 'vitest';
import { findPeak, parabolicVertex } from './peaks';

const timesAt = (fps: number, n: number) => Array.from({ length: n }, (_, i) => i / fps);

describe('parabolicVertex', () => {
  it('is exact for a parabola', () => {
    // y = 5 − 2(x − 0.3)² sampled at −1, 0, 1
    const y = (x: number) => 5 - 2 * (x - 0.3) ** 2;
    const v = parabolicVertex(y(-1), y(0), y(1));
    expect(v.offset).toBeCloseTo(0.3, 12);
    expect(v.value).toBeCloseTo(5, 12);
  });

  it('returns the centre for a flat top', () => {
    expect(parabolicVertex(2, 2, 2)).toEqual({ offset: 0, value: 2 });
  });
});

describe('findPeak', () => {
  // A smooth, swing-like velocity pulse whose true peak falls between frames.
  const truePeak = 0.1019; // 1.9 ms after the nearest frame
  const pulse = (t: number) => 900 * Math.exp(-(((t - truePeak) / 0.02) ** 2));

  it('locates a peak between frames far better than the highest sample', () => {
    const times = timesAt(240, 60);
    const p = findPeak(times.map(pulse), times)!;
    expect(p.refined).toBe(true);
    expect(Math.abs(times[p.index]! - truePeak)).toBeGreaterThan(0.0015);
    expect(Math.abs(p.timeSec - truePeak)).toBeLessThan(0.0003);
    expect(p.value).toBeCloseTo(900, -1);
  });

  it('still lands within a frame at 30 fps', () => {
    const times = timesAt(30, 10);
    const p = findPeak(
      times.map((t) => 900 * Math.exp(-(((t - 0.147) / 0.08) ** 2))),
      times,
    )!;
    expect(Math.abs(p.timeSec - 0.147)).toBeLessThan(1 / 60);
  });

  it('finds minima', () => {
    const times = timesAt(240, 60);
    const p = findPeak(
      times.map((t) => -pulse(t)),
      times,
      { mode: 'min' },
    )!;
    expect(p.value).toBeLessThan(-890);
    expect(Math.abs(p.timeSec - truePeak)).toBeLessThan(0.0003);
  });

  it('searches only inside the window and flags a peak on its edge', () => {
    const times = timesAt(240, 60);
    const values = times.map(pulse);
    const p = findPeak(values, times, { fromSec: 0.15, toSec: 0.2 })!;
    expect(times[p.index]).toBeCloseTo(0.15, 2);
    expect(p.atWindowEdge).toBe(true);
    expect(p.refined).toBe(false);
  });

  it('skips missing samples and does not refine across them', () => {
    const values: (number | null)[] = [1, 3, 9, null, 2];
    const p = findPeak(values, [0, 1, 2, 3, 4])!;
    expect(p).toMatchObject({ index: 2, value: 9, refined: false });
  });

  it('returns null when the window has no data', () => {
    expect(findPeak([null, null], [0, 1])).toBeNull();
    expect(findPeak([1, 2], [0, 1], { fromSec: 5 })).toBeNull();
  });
});
