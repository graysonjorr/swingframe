import { describe, expect, it } from 'vitest';
import { fullSwingSpec, pulse, syntheticSwing } from '../metrics/synthetic';
import { findSwing } from './window';

describe('findSwing', () => {
  for (const h of ['R', 'L'] as const) {
    it(`finds the swing and guesses a ${h === 'R' ? 'right' : 'left'}-handed hitter`, () => {
      const s = syntheticSwing(fullSwingSpec({ handedness: h }));
      const g = findSwing({
        filled: s.frames,
        realTimes: s.realTimes,
        videoWidth: s.videoWidth,
        videoHeight: s.videoHeight,
      })!;
      expect(g.handedness).toBe(h);
      // Stride starts at ~0.36 s: the window opens 0.5 s earlier (clamped to 0)
      // and closes at follow-through (contact 0.78 + 0.3, clamped to the clip end).
      expect(g.fromIndex).toBe(0);
      expect(s.realTimes[g.toIndex]).toBeCloseTo(1.08, 1);
    });
  }

  it('isn’t fooled by a fast turn back after the swing', () => {
    // A right-handed swing, then the hips snap 150° back at 3,000 deg/s: read
    // as a left-handed hitter, that turn-back is a faster "swing" than the
    // real one, but the hands are still by then.
    const base = fullSwingSpec();
    const s = syntheticSwing(
      fullSwingSpec({ pelvisDeg: (t) => base.pelvisDeg(t) + pulse(-150, 0.95, 0.02)(t) }),
    );
    const g = findSwing({
      filled: s.frames,
      realTimes: s.realTimes,
      videoWidth: s.videoWidth,
      videoHeight: s.videoHeight,
    })!;
    expect(g.handedness).toBe('R');
    expect(g.detection.swing!.pelvisPeakSec).toBeCloseTo(0.7, 2);
  });

  it('returns null when there is no swing', () => {
    const s = syntheticSwing(fullSwingSpec({ pelvisDeg: () => 0 }));
    expect(
      findSwing({
        filled: s.frames,
        realTimes: s.realTimes,
        videoWidth: s.videoWidth,
        videoHeight: s.videoHeight,
      }),
    ).toBeNull();
  });
});
