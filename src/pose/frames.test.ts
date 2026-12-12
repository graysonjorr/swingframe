import { describe, expect, it } from 'vitest';
import { frameIndexAtTime, sampleTimes, timeOfFrame } from './frames';

describe('sampleTimes', () => {
  it('samples the midpoint of each frame interval', () => {
    expect(sampleTimes(0.1, 30)).toEqual([0.5 / 30, 1.5 / 30, 2.5 / 30]);
  });

  it('produces duration × fps samples for slo-mo rates', () => {
    expect(sampleTimes(2, 240)).toHaveLength(480);
    expect(sampleTimes(1.5, 120)).toHaveLength(180);
  });

  it('never samples past the end of the video', () => {
    const times = sampleTimes(1.234, 60);
    expect(times.at(-1)!).toBeLessThan(1.234);
  });

  it('handles empty or unknown durations', () => {
    expect(sampleTimes(0, 30)).toEqual([]);
    expect(sampleTimes(Number.NaN, 30)).toEqual([]);
    expect(sampleTimes(Infinity, 30)).toEqual([]);
  });

  it('rejects a non-positive fps', () => {
    expect(() => sampleTimes(1, 0)).toThrow(RangeError);
  });
});

describe('frameIndexAtTime', () => {
  it('round-trips with timeOfFrame', () => {
    for (const fps of [30, 60, 120, 240]) {
      for (const i of [0, 1, 17, 99]) {
        expect(frameIndexAtTime(timeOfFrame(i, fps), fps, 100)).toBe(i);
      }
    }
  });

  it('maps exact frame boundaries to the frame that starts there', () => {
    expect(frameIndexAtTime(1 / 30, 30, 10)).toBe(1);
    expect(frameIndexAtTime(3 / 240, 240, 10)).toBe(3);
  });

  it('clamps to the valid range', () => {
    expect(frameIndexAtTime(-1, 30, 10)).toBe(0);
    expect(frameIndexAtTime(99, 30, 10)).toBe(9);
    expect(frameIndexAtTime(0, 30, 0)).toBe(-1);
  });
});
