import { describe, expect, it } from 'vitest';
import { fullSwingSpec, syntheticSwing } from '../metrics/synthetic';
import { analyzeSwing, applyCorrections, frameAtMs, reviewReasons } from './swing';

const track = (h: 'R' | 'L' = 'R') => {
  const s = syntheticSwing(fullSwingSpec({ handedness: h }));
  return {
    filled: s.frames,
    smoothed: s.frames,
    realTimes: s.realTimes,
    videoWidth: s.videoWidth,
    videoHeight: s.videoHeight,
  };
};

describe('analyzeSwing', () => {
  it('detects phases and measures the swing', () => {
    const a = analyzeSwing(track(), 'R');
    expect(a.phases.needsReview).toBe(false);
    expect(a.mechanics.mechanics.angularVelocity.pelvisPeakDegPerSec.confidence).toBe('ok');
  });

  it('applies a correction as a user event, timed from its frame', () => {
    const t = track();
    const a = analyzeSwing(t, 'R', { contact: 190 });
    expect(a.phases.events.contact).toEqual({ timeMs: t.realTimes[190]! * 1000, source: 'user' });
    expect(a.detection.phases.events.contact!.source).toBe('auto');
  });

  it('flags review when a correction breaks the order, and clears it when fixed', () => {
    const t = track();
    const a = analyzeSwing(t, 'R');
    // Contact moved before launch.
    const bad = applyCorrections(a.detection.phases, { contact: 10 }, t.realTimes);
    expect(bad.needsReview).toBe(true);
    expect(reviewReasons(bad.events)).toEqual(['Out of order: Contact.']);
    // A missing core phase supplied by hand clears review.
    const noPlant = {
      ...a.detection.phases,
      events: { ...a.detection.phases.events, footPlant: null },
      needsReview: true,
    };
    expect(reviewReasons(noPlant.events)).toEqual(['Not found: Foot plant.']);
    expect(applyCorrections(noPlant, { footPlant: 141 }, t.realTimes).needsReview).toBe(false);
  });

  it('finds the frame nearest a time', () => {
    expect(frameAtMs([0, 0.1, 0.2], 140)).toBe(1);
    expect(frameAtMs([0, 0.1, 0.2], 999)).toBe(2);
  });
});
