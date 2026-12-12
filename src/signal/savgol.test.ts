import { describe, expect, it } from 'vitest';
import { smoothRun, smoothSeries, windowFrames } from './savgol';

/** Deterministic pseudo-random normal noise (mulberry32 + Box–Muller). */
function noise(seed: number, n: number, sd: number): number[] {
  let a = seed;
  const rand = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Array.from(
    { length: n },
    () => sd * Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand()),
  );
}

const ones = (n: number) => new Array<number>(n).fill(1);
const rms = (a: number[], b: number[]) =>
  Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]!) ** 2, 0) / a.length);
const argmax = (a: number[]) => a.indexOf(Math.max(...a));

describe('windowFrames', () => {
  it('converts the window to the nearest odd frame count', () => {
    expect(windowFrames(0.08, 1 / 240, 2)).toBe(19);
    expect(windowFrames(0.08, 1 / 120, 2)).toBe(11);
  });

  it('never goes below order + 1 (rounded up to odd)', () => {
    expect(windowFrames(0.08, 1 / 30, 2)).toBe(3);
    expect(windowFrames(0.01, 1 / 30, 3)).toBe(5);
  });
});

describe('smoothRun', () => {
  it('matches the classic Savitzky–Golay 5-point quadratic coefficients', () => {
    // Smoothing an impulse returns the filter kernel: [-3, 12, 17, 12, -3] / 35.
    const impulse = [0, 0, 0, 0, 1, 0, 0, 0, 0];
    const { value } = smoothRun(impulse, ones(9), 1, { windowSec: 5, order: 2 });
    [-3, 12, 17, 12, -3].forEach((c, k) => expect(value[2 + k]).toBeCloseTo(c / 35, 10));
  });

  it('reproduces a quadratic exactly, including at the edges, with exact slope', () => {
    const dt = 1 / 240;
    const t = Array.from({ length: 50 }, (_, i) => i * dt);
    const f = t.map((x) => 3 * x * x - 2 * x + 1);
    const r = smoothRun(f, ones(50), dt, { windowSec: 0.08, order: 2 });
    r.value.forEach((v, i) => expect(v).toBeCloseTo(f[i]!, 9));
    r.d1.forEach((v, i) => expect(v).toBeCloseTo(6 * t[i]! - 2, 6));
  });

  it('removes noise while keeping a swing-like peak’s height and timing', () => {
    // A 150 ms rotational-velocity-like pulse sampled at 240 fps, plus noise.
    const fs = 240;
    const n = 240;
    const t = Array.from({ length: n }, (_, i) => i / fs);
    const clean = t.map((x) => 800 * Math.exp(-(((x - 0.5) / 0.05) ** 2)));
    const eps = noise(7, n, 40);
    const noisy = clean.map((v, i) => v + eps[i]!);
    const { value } = smoothRun(noisy, ones(n), 1 / fs, { windowSec: 0.08, order: 2 });

    expect(rms(value, clean)).toBeLessThan(rms(noisy, clean) * 0.5);
    expect(Math.max(...value)).toBeGreaterThan(800 * 0.95);
    expect(Math.abs(argmax(value) - argmax(clean))).toBeLessThanOrEqual(1);
  });

  it('down-weights a low-confidence outlier', () => {
    const v = [0, 0, 0, 0, 10, 0, 0, 0, 0];
    const opts = { windowSec: 5, order: 2 };
    const trusted = smoothRun(v, ones(9), 1, opts).value[4]!;
    const w = ones(9);
    w[4] = 0.05;
    const doubted = smoothRun(v, w, 1, opts).value[4]!;
    expect(doubted).toBeLessThan(trusted * 0.2);
  });

  it('leaves data unchanged when the window is as small as the order allows', () => {
    const v = [1, 5, 2, 8, 3];
    expect(smoothRun(v, ones(5), 1 / 30, { windowSec: 0.08, order: 2 }).value).toEqual(
      v.map((x) => expect.closeTo(x, 9)),
    );
  });

  it('handles runs shorter than the window', () => {
    expect(smoothRun([4], ones(1), 1, { windowSec: 1, order: 2 }).value).toEqual([4]);
    const two = smoothRun([1, 3], ones(2), 0.5, { windowSec: 1, order: 2 });
    expect(two.value).toEqual([1, 3]);
    expect(two.d1).toEqual([4, 4]);
  });
});

describe('smoothSeries', () => {
  it('smooths each run separately and never across a gap', () => {
    const times = Array.from({ length: 11 }, (_, i) => i);
    const values = [0, 0, 0, 0, 0, null, 100, 100, 100, 100, 100];
    const { value, d1 } = smoothSeries(values, times, { windowSec: 5, order: 2 });
    expect(value.slice(0, 5)).toEqual([0, 0, 0, 0, 0].map((x) => expect.closeTo(x, 9)));
    expect(value[5]).toBeNull();
    expect(d1[5]).toBeNull();
    expect(value.slice(6)).toEqual([100, 100, 100, 100, 100].map((x) => expect.closeTo(x, 9)));
  });
});
