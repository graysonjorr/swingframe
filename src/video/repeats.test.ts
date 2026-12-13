import { describe, expect, it } from 'vitest';
import { REPEAT_CHANGE, meanAbsDiff, repeatedFraction, toGrey } from './repeats';

describe('repeated frames', () => {
  it('measures picture change as mean grey-level difference', () => {
    expect(meanAbsDiff(new Uint8Array([10, 20, 30]), new Uint8Array([10, 23, 27]))).toBe(2);
    expect(meanAbsDiff(new Uint8Array([1]), new Uint8Array([1, 2]))).toBe(Infinity);
  });

  it('converts RGBA to grey', () => {
    const g = toGrey(new Uint8ClampedArray([255, 255, 255, 255, 255, 0, 0, 255]));
    expect([...g]).toEqual([255, 76]);
  });

  it('counts frames that barely changed, ignoring unknowns', () => {
    const r = REPEAT_CHANGE;
    expect(repeatedFraction([null, 0, r / 2, 3, 2])).toBe(0.5);
    expect(repeatedFraction([null, undefined])).toBeNull();
  });
});
