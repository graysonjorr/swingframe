import { describe, expect, it } from 'vitest';
import { UNSURE_HAND_ALPHA, opacityFor } from './overlay';

describe('opacityFor', () => {
  it('draws unsure hands much fainter than the rest of the body', () => {
    expect(opacityFor(0.45, true)).toBe(UNSURE_HAND_ALPHA);
    expect(opacityFor(0.45, false)).toBeCloseTo(0.56);
    expect(opacityFor(0.45, true)).toBeLessThan(opacityFor(0.45, false) / 2);
  });

  it('draws confident hands like any other joint', () => {
    expect(opacityFor(0.9, true)).toBe(opacityFor(0.9, false));
  });
});
