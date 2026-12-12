import { describe, expect, it } from 'vitest';
import { findGaps, frameInterval, interpolateGaps } from './gaps';

const timesAt = (fps: number, n: number) => Array.from({ length: n }, (_, i) => (i + 0.5) / fps);
/** `present` pattern from a string: '#' = data, '.' = missing. */
const pattern = (s: string) => [...s].map((c) => c === '#');

describe('findGaps', () => {
  it('fills up to 3 missing frames at 30 fps (100 ms) but not 4', () => {
    const gaps = findGaps(pattern('##...##....##'), timesAt(30, 13), 0.1);
    expect(gaps.map((g) => [g.start, g.end, g.filled])).toEqual([
      [2, 4, true],
      [7, 10, false],
    ]);
    expect(gaps[0]!.durationSec).toBeCloseTo(0.1);
  });

  it('fills up to 24 missing frames at 240 fps but not 25', () => {
    const p = (k: number) => pattern('#' + '.'.repeat(k) + '#');
    expect(findGaps(p(24), timesAt(240, 26), 0.1)[0]!.filled).toBe(true);
    expect(findGaps(p(25), timesAt(240, 27), 0.1)[0]!.filled).toBe(false);
  });

  it('never fills gaps at the start or end of the clip', () => {
    const gaps = findGaps(pattern('..##.'), timesAt(30, 5), 0.1);
    expect(gaps).toMatchObject([
      { start: 0, end: 1, atEdge: true, filled: false },
      { start: 4, end: 4, atEdge: true, filled: false },
    ]);
  });

  it('reports no gaps for complete data', () => {
    expect(findGaps(pattern('#####'), timesAt(30, 5), 0.1)).toEqual([]);
  });
});

describe('interpolateGaps', () => {
  it('interpolates linearly in time across filled gaps only', () => {
    const times = timesAt(30, 9);
    const values = [0, 1, null, null, 4, null, null, null, null];
    const gaps = findGaps(
      values.map((v) => v !== null),
      times,
      0.1,
    );
    const out = interpolateGaps(values, times, gaps);
    expect(out.slice(0, 5)).toEqual([0, 1, expect.closeTo(2), expect.closeTo(3), 4]);
    expect(out.slice(5)).toEqual([null, null, null, null]);
  });
});

describe('frameInterval', () => {
  it('uses the median spacing', () => {
    expect(frameInterval([0, 0.1, 0.2, 0.5, 0.6])).toBeCloseTo(0.1);
  });
});
