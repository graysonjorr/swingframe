import { describe, expect, it } from 'vitest';
import { realFps, timeScaleFor, toRealTimes } from './time';

describe('time scale', () => {
  it('computes the scale of a 240 fps capture exported at 30 fps', () => {
    expect(timeScaleFor(240, 30)).toBe(0.125);
    expect(timeScaleFor(120, 120)).toBe(1);
  });

  it('converts video time to real time', () => {
    expect(toRealTimes([0, 1, 2], 0.125)).toEqual([0, 0.125, 0.25]);
  });

  it('gives the real frame rate of the sampled frames', () => {
    expect(realFps(30, 0.125)).toBe(240);
    expect(realFps(60, 1)).toBe(60);
  });

  it('rejects scales outside (0, 1]', () => {
    expect(() => timeScaleFor(30, 240)).toThrow(RangeError);
    expect(() => toRealTimes([0], 0)).toThrow(RangeError);
    expect(() => realFps(30, Number.NaN)).toThrow(RangeError);
  });
});
